/**
 * GB-40 (round 11): Chromium's MediaRecorder writes WebM without a Duration, so players show no length and seek poorly.
 * After a recording ends, SPIDY writes the length into the file's Segment Info. This is SPIDY's own small EBML reader:
 * only the head of the file is parsed; the clusters after it are copied unchanged.
 *
 * EBML in brief: every element is ID (1-4 bytes, length marker kept) + size (1-8 bytes, marker removed; all ones means
 * "unknown") + data. A WebM file is the EBML header, then one Segment (size usually unknown when recorded live) whose first
 * children include Info (0x1549A966). Info may hold TimecodeScale (0x2AD7B1, default 1,000,000 ns) and Duration (0x4489,
 * a float in TimecodeScale units).
 */
import { closeSync, createReadStream, createWriteStream, openSync, readSync, renameSync, rmSync, statSync } from 'node:fs';

const SEGMENT = 0x18538067, INFO = 0x1549a966, DURATION = 0x4489, SCALE = 0x2ad7b1, EBML = 0x1a45dfa3;

function readId(b: Buffer, at: number): { id: number; len: number } | null {
  const first = b[at]; if (first === undefined || first === 0) return null;
  const len = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0; if (!len || at + len > b.length) return null;
  let id = 0; for (let i = 0; i < len; i++) id = id * 256 + b[at + i]; return { id, len };
}
function readSize(b: Buffer, at: number): { size: number | null; len: number } | null {
  const first = b[at]; if (first === undefined || first === 0) return null;
  let len = 1; while (len <= 8 && !(first & (0x80 >> (len - 1)))) len++; if (len > 8 || at + len > b.length) return null;
  let v = first & (0xff >> len), allOnes = v === (0xff >> len);
  for (let i = 1; i < len; i++) { v = v * 256 + b[at + i]; if (b[at + i] !== 0xff) allOnes = false; }
  return { size: allOnes ? null : v, len };
}
/** A size as an EBML vint of exactly `len` bytes (1-8). */
export function encodeSize(v: number, len: number): Buffer {
  if (v >= 2 ** (7 * len) - 1) throw new Error('size does not fit');
  const out = Buffer.alloc(len); let x = v; for (let i = len - 1; i >= 0; i--) { out[i] = x % 256; x = Math.floor(x / 256); } out[0] |= 0x80 >> (len - 1); return out;
}
const minLen = (v: number) => { let l = 1; while (v >= 2 ** (7 * l) - 1) l++; return l; };

/**
 * The file head with the duration set, and how many bytes of the old head it replaces; null when the head is not a WebM
 * this can read (then the file is left alone). `ms` is the recording's length in milliseconds.
 */
export function withDuration(head: Buffer, ms: number): { head: Buffer; replaced: number } | null {
  let at = 0; const e = readId(head, 0); if (!e || e.id !== EBML) return null;
  const es = readSize(head, e.len); if (!es || es.size === null) return null; at = e.len + es.len + es.size;
  const seg = readId(head, at); if (!seg || seg.id !== SEGMENT) return null; const ss = readSize(head, at + seg.len); if (!ss) return null;
  let p = at + seg.len + ss.len;
  for (let guard = 0; guard < 32 && p < head.length; guard++) {
    const c = readId(head, p); if (!c) return null; const cs = readSize(head, p + c.len); if (!cs || cs.size === null) return null;
    const dataAt = p + c.len + cs.len, end = dataAt + cs.size;
    if (c.id !== INFO) { p = end; continue; }
    if (end > head.length) return null;
    // Read Info's children: keep everything, replace an existing Duration.
    let scale = 1_000_000, q = dataAt; const kept: Buffer[] = [];
    while (q < end) {
      const k = readId(head, q); if (!k) return null; const ks = readSize(head, q + k.len); if (!ks || ks.size === null) return null;
      const kEnd = q + k.len + ks.len + ks.size; if (kEnd > end) return null;
      if (k.id === SCALE) { let v = 0; for (let i = q + k.len + ks.len; i < kEnd; i++) v = v * 256 + head[i]; if (v > 0) scale = v; }
      if (k.id !== DURATION) kept.push(head.subarray(q, kEnd));
      q = kEnd;
    }
    const value = Buffer.alloc(8); value.writeDoubleBE((ms * 1_000_000) / scale);
    const body = Buffer.concat([...kept, Buffer.from([0x44, 0x89, 0x88]), value]);
    const info = Buffer.concat([head.subarray(p, p + c.len), encodeSize(body.length, Math.max(cs.len, minLen(body.length))), body]);
    // A Segment of known size must grow with its Info; Chromium writes "unknown" here, which needs no change.
    if (ss.size !== null) {
      const newSeg = ss.size + info.length - (end - p);
      const segHead = Buffer.concat([head.subarray(at, at + seg.len), encodeSize(newSeg, Math.max(ss.len, minLen(newSeg)))]);
      return { head: Buffer.concat([head.subarray(0, at), segHead, head.subarray(at + seg.len + ss.len, p), info]), replaced: end };
    }
    return { head: Buffer.concat([head.subarray(0, p), info]), replaced: end };
  }
  return null;
}

/** Writes the duration into a finished recording; returns false when the file was left unchanged. */
export async function setWebmDuration(file: string, ms: number): Promise<boolean> {
  const size = statSync(file).size, n = Math.min(size, 256 * 1024), head = Buffer.alloc(n);
  const fd = openSync(file, 'r'); try { readSync(fd, head, 0, n, 0); } finally { closeSync(fd); }
  const r = withDuration(head, ms); if (!r) return false;
  const tmp = `${file}.duration.tmp`;
  try {
    await new Promise<void>((ok, no) => {
      const out = createWriteStream(tmp); out.on('error', no); out.write(r.head);
      const rest = createReadStream(file, { start: r.replaced }); rest.on('error', no); rest.pipe(out); out.on('finish', () => ok());
    });
    renameSync(tmp, file); return true;
  } catch { rmSync(tmp, { force: true }); return false; }
}
