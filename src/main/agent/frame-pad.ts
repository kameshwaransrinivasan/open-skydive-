import { deflateSync, inflateSync } from 'node:zlib';
import type { ImagePart } from '../providers/types';

/**
 * SCR-02 edge-safe framing (docs/FINAL_SCR02_REPORT.md). A window flush with the screen edge has no visible left/top border in
 * the frame: its edge IS the picture's edge. Qwen3.5-2B then often put the box's top 240+ grid units too low (offline replay of
 * saved frames: 17 of 64 locates grossly wrong on raw frames, 0 of 64 on frames with a neutral border; corner frames included).
 * So before locating, a frame gets a neutral grey margin on every side, and the box Qwen gives on the padded picture is mapped
 * back to the frame's own 0-1000 grid. Nothing about any position is special-cased; the same margin is used for every frame.
 *
 * Self-contained (no image dependency, same code in Electron and in plain Node tests): a baseline JPEG decoder (the encoders
 * that make SPIDY's frames: Chromium and System.Drawing write baseline Huffman JPEG) and an uncompressed-filter PNG encoder.
 * A JPEG this decoder does not handle (progressive, arithmetic, CMYK) throws; the caller then locates on the frame unpadded.
 */

const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
interface Huff { maxcode: Int32Array; mincode: Int32Array; valptr: Int32Array; vals: Uint8Array }
interface Comp { id: number; h: number; v: number; tq: number; td: number; ta: number; bw: number; bh: number; plane: Uint8Array; pw: number; pred: number }
export interface Rgb { width: number; height: number; data: Uint8Array }

function huff(counts: Uint8Array, vals: Uint8Array): Huff {
  const maxcode = new Int32Array(18).fill(-1), mincode = new Int32Array(17), valptr = new Int32Array(17);
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) { valptr[l] = k; mincode[l] = code; code += counts[l - 1]; k += counts[l - 1]; maxcode[l] = counts[l - 1] ? code - 1 : -1; code <<= 1; }
  return { maxcode, mincode, valptr, vals };
}

// 1-D IDCT basis: C[u*8+x] = c(u)/2 * cos((2x+1)uπ/16)
const C = new Float64Array(64);
for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++) C[u * 8 + x] = (u === 0 ? Math.SQRT1_2 : 1) / 2 * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
const tmp = new Float64Array(64);
function idct(F: Float64Array, out: Uint8Array, off: number, stride: number) {
  for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += C[u * 8 + x] * F[v * 8 + u]; tmp[v * 8 + x] = s; }
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) { let s = 0; for (let v = 0; v < 8; v++) s += C[v * 8 + y] * tmp[v * 8 + x]; const p = Math.round(s + 128); out[off + y * stride + x] = p < 0 ? 0 : p > 255 ? 255 : p; }
}

/** Baseline (SOF0/SOF1) Huffman JPEG, 1 or 3 components (YCbCr), any sampling factors, restart intervals. */
/** Largest frame decoded: 8K (7680 x 4320). Screens are far smaller; a larger header is a corrupt or hostile file. */
const MAX_PIXELS = 7680 * 4320;
export function decodeJpeg(buf: Uint8Array): Rgb {
  const qt: Int32Array[] = [], dc: Huff[] = [], ac: Huff[] = [];
  let comps: Comp[] = [], width = 0, height = 0, hmax = 1, vmax = 1, ri = 0, p = 2, scanned = false;
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG');
  const u16 = (i: number) => (buf[i] << 8) | buf[i + 1];
  while (p < buf.length) {
    if (buf[p] !== 0xff) { p++; continue; }
    const m = buf[p + 1]; p += 2;
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01 || m === 0xff) { if (m === 0xff) p--; continue; }
    if (m === 0xd9) break;
    if (p + 2 > buf.length) throw new Error('truncated JPEG');
    const len = u16(p), end = p + len; let q = p + 2;
    // A segment length counts its own two bytes: below 2 the parser would never move on (Deep Audit #10).
    if (len < 2 || end > buf.length) throw new Error('corrupt JPEG segment length');
    if (m === 0xdb) {
      while (q < end) { const pq = buf[q] >> 4, tq = buf[q] & 15; q++; const t = new Int32Array(64); for (let k = 0; k < 64; k++) { t[k] = pq ? u16(q + k * 2) : buf[q + k]; } q += pq ? 128 : 64; qt[tq] = t; }
    } else if (m === 0xc4) {
      while (q < end) { const tc = buf[q] >> 4, th = buf[q] & 15; q++; const counts = buf.subarray(q, q + 16); q += 16; let n = 0; for (const c of counts) n += c; const vals = buf.slice(q, q + n); q += n; (tc ? ac : dc)[th] = huff(counts, vals); }
    } else if (m === 0xc0 || m === 0xc1) {
      if (buf[q] !== 8) throw new Error('JPEG precision is not 8 bits'); height = u16(q + 1); width = u16(q + 3); if (!width || !height || width * height > MAX_PIXELS) throw new Error('JPEG size out of range'); const n = buf[q + 5]; q += 6;
      comps = []; for (let k = 0; k < n; k++, q += 3) comps.push({ id: buf[q], h: buf[q + 1] >> 4, v: buf[q + 1] & 15, tq: buf[q + 2], td: 0, ta: 0, bw: 0, bh: 0, plane: new Uint8Array(0), pw: 0, pred: 0 });
      if (n !== 1 && n !== 3) throw new Error(`JPEG with ${n} components`);
      hmax = Math.max(...comps.map((c) => c.h)); vmax = Math.max(...comps.map((c) => c.v));
      const mx = Math.ceil(width / (8 * hmax)), my = Math.ceil(height / (8 * vmax));
      for (const c of comps) { c.bw = mx * c.h; c.bh = my * c.v; c.pw = c.bw * 8; c.plane = new Uint8Array(c.pw * c.bh * 8); }
    } else if (m >= 0xc2 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      throw new Error('progressive or arithmetic JPEG');
    } else if (m === 0xdd) {
      ri = u16(q);
    } else if (m === 0xda) {
      const ns = buf[q]; q++; const sc: Comp[] = [];
      for (let k = 0; k < ns; k++, q += 2) { const c = comps.find((x) => x.id === buf[q]); if (!c) throw new Error('scan names an unknown component'); c.td = buf[q + 1] >> 4; c.ta = buf[q + 1] & 15; sc.push(c); }
      p = decodeScan(buf, end, sc, comps.length, width, height, hmax, vmax, qt, dc, ac, ri); scanned = true; continue;
    }
    p = end;
  }
  if (!scanned || !width) throw new Error('JPEG without image data');
  const out = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const s = (c: Comp) => c.plane[Math.floor((y * c.v) / vmax) * c.pw + Math.floor((x * c.h) / hmax)], o = (y * width + x) * 3;
    if (comps.length === 1) { const g = s(comps[0]); out[o] = out[o + 1] = out[o + 2] = g; continue; }
    const Y = s(comps[0]), cb = s(comps[1]) - 128, cr = s(comps[2]) - 128, cl = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
    out[o] = cl(Y + 1.402 * cr); out[o + 1] = cl(Y - 0.344136 * cb - 0.714136 * cr); out[o + 2] = cl(Y + 1.772 * cb);
  }
  return { width, height, data: out };
}

function decodeScan(buf: Uint8Array, start: number, sc: Comp[], ncomp: number, width: number, height: number, hmax: number, vmax: number, qt: Int32Array[], dc: Huff[], ac: Huff[], ri: number): number {
  let p = start, bits = 0, nbits = 0, hitMarker = false;
  const bit = () => {
    if (nbits === 0) {
      if (hitMarker) return 0;
      let b = buf[p];
      if (b === 0xff) { const n = buf[p + 1]; if (n === 0) p += 2; else { hitMarker = true; return 0; } } else p++;
      bits = b; nbits = 8;
    }
    nbits--; return (bits >> nbits) & 1;
  };
  const get = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | bit(); return v; };
  const ext = (v: number, s: number) => (v < 1 << (s - 1) ? v - (1 << s) + 1 : v);
  const dec = (h: Huff) => { let code = bit(), l = 1; while (l <= 16 && code > h.maxcode[l]) { code = (code << 1) | bit(); l++; } if (l > 16) throw new Error('bad Huffman code'); return h.vals[h.valptr[l] + code - h.mincode[l]]; };
  const F = new Float64Array(64);
  const block = (c: Comp, bx: number, by: number) => {
    F.fill(0); const q = qt[c.tq]; if (!q) throw new Error('missing quantization table');
    const t = dec(dc[c.td]); c.pred += t ? ext(get(t), t) : 0; F[0] = c.pred * q[0];
    for (let k = 1; k < 64;) { const rs = dec(ac[c.ta]), r = rs >> 4, s = rs & 15; if (!s) { if (r === 15) { k += 16; continue; } break; } k += r; if (k > 63) break; F[ZZ[k]] = ext(get(s), s) * q[k]; k++; }
    if (bx < c.bw && by < c.bh) idct(F, c.plane, by * 8 * c.pw + bx * 8, c.pw);
  };
  const single = sc.length === 1;
  const mx = Math.ceil(width / (8 * hmax)), my = Math.ceil(height / (8 * vmax));
  const total = single ? Math.ceil(Math.ceil((width * sc[0].h) / hmax) / 8) * Math.ceil(Math.ceil((height * sc[0].v) / vmax) / 8) : mx * my;
  const perRow = single ? Math.ceil(Math.ceil((width * sc[0].h) / hmax) / 8) : mx;
  for (const c of sc) c.pred = 0;
  for (let n = 0; n < total; n++) {
    if (ri && n > 0 && n % ri === 0) {
      // Restart: drop the partial byte, step over the RSTn marker, reset DC predictions.
      nbits = 0; hitMarker = false; while (p < buf.length && !(buf[p] === 0xff && buf[p + 1] >= 0xd0 && buf[p + 1] <= 0xd7)) p++; p += 2; for (const c of sc) c.pred = 0;
    }
    const col = n % perRow, row = Math.floor(n / perRow);
    if (single) block(sc[0], col, row);
    else for (const c of sc) for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) block(c, col * c.h + h, row * c.v + v);
  }
  void ncomp;
  // Find the next marker that is not stuffing or a restart.
  while (p < buf.length - 1 && !(buf[p] === 0xff && buf[p + 1] !== 0 && !(buf[p + 1] >= 0xd0 && buf[p + 1] <= 0xd7))) p++;
  return p;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
export function encodePng(img: Rgb): Buffer {
  const raw = Buffer.alloc((img.width * 3 + 1) * img.height);
  for (let y = 0; y < img.height; y++) { raw[y * (img.width * 3 + 1)] = 0; raw.set(img.data.subarray(y * img.width * 3, (y + 1) * img.width * 3), y * (img.width * 3 + 1) + 1); }
  const chunk = (type: string, data: Uint8Array) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'ascii'); b.set(data, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(img.width, 0); ihdr.writeUInt32BE(img.height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 3 })), chunk('IEND', new Uint8Array(0))]);
}

export interface Padded { image: ImagePart; pad: number; width: number; height: number; outWidth: number; outHeight: number }
export const PAD_GREY = 128;
/** The frame with a neutral grey margin of `fraction` × its width on every side, as PNG (lossless: no second JPEG pass). */
export function padFrame(img: ImagePart, fraction: number): Padded {
  if (img.mediaType !== 'image/jpeg') throw new Error('only JPEG frames are padded');
  const src = decodeJpeg(Buffer.from(img.base64, 'base64')), P = Math.max(1, Math.round(src.width * fraction)), W = src.width + 2 * P, H = src.height + 2 * P;
  const data = new Uint8Array(W * H * 3).fill(PAD_GREY);
  for (let y = 0; y < src.height; y++) data.set(src.data.subarray(y * src.width * 3, (y + 1) * src.width * 3), ((y + P) * W + P) * 3);
  return { image: { mediaType: 'image/png', base64: encodePng({ width: W, height: H, data }).toString('base64'), width: W, height: H }, pad: P, width: src.width, height: src.height, outWidth: W, outHeight: H };
}
/** A 0-1000 box on the padded picture → the same box on the frame's own 0-1000 grid (clamped to the frame). */
export function unpadBox(b: [number, number, number, number], p: Pick<Padded, 'pad' | 'width' | 'height' | 'outWidth' | 'outHeight'>): [number, number, number, number] {
  const m = (v: number, out: number, img: number) => { const r = Math.round((((v / 1000) * out - p.pad) / img) * 1000); return r <= 0 ? 0 : r > 1000 ? 1000 : r; };
  return [m(b[0], p.outWidth, p.width), m(b[1], p.outHeight, p.height), m(b[2], p.outWidth, p.width), m(b[3], p.outHeight, p.height)];
}

/**
 * Screen-change reading (agent/changes.ts): the part of a frame where the change is (the window now in front, a dialog, an
 * open menu), cut out and enlarged so that its text spans more of the model's image patches. In a 1024-px frame of a
 * 1920-px screen, 9-pt text is about 6 px tall; enlarged 2-3x (bilinear) it becomes legible to a 2B vision model. Nothing is
 * added that the frame does not hold (masked password fields stay black). `box` is [x, y, w, h] as fractions of the frame.
 */
export function cropFrame(img: ImagePart, box: [number, number, number, number], o: { maxEdge?: number; maxScale?: number; margin?: number } = {}): ImagePart {
  const src = decodeFrame(img), maxEdge = o.maxEdge ?? 1024, maxScale = o.maxScale ?? 3, m = o.margin ?? 0.01;
  const x0 = Math.max(0, Math.floor((box[0] - m) * src.width)), y0 = Math.max(0, Math.floor((box[1] - m) * src.height));
  const x1 = Math.min(src.width, Math.ceil((box[0] + box[2] + m) * src.width)), y1 = Math.min(src.height, Math.ceil((box[1] + box[3] + m) * src.height));
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 8 || ch < 8) throw new Error('the region to read is too small or off the frame');
  const k = Math.max(1, Math.min(maxScale, maxEdge / Math.max(cw, ch))), W = Math.round(cw * k), H = Math.round(ch * k), data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    const sy = Math.min(ch - 1, Math.max(0, (y + 0.5) / k - 0.5)), ya = Math.floor(sy), yb = Math.min(ch - 1, ya + 1), fy = sy - ya;
    for (let x = 0; x < W; x++) {
      const sx = Math.min(cw - 1, Math.max(0, (x + 0.5) / k - 0.5)), xa = Math.floor(sx), xb = Math.min(cw - 1, xa + 1), fx = sx - xa;
      const p = (xx: number, yy: number, c: number) => src.data[((y0 + yy) * src.width + x0 + xx) * 3 + c];
      for (let c = 0; c < 3; c++) data[(y * W + x) * 3 + c] = Math.round((p(xa, ya, c) * (1 - fx) + p(xb, ya, c) * fx) * (1 - fy) + (p(xa, yb, c) * (1 - fx) + p(xb, yb, c) * fx) * fy);
    }
  }
  return { mediaType: 'image/png', base64: encodePng({ width: W, height: H, data }).toString('base64'), width: W, height: H };
}

/** Decodes a frame: baseline JPEG, or an 8-bit RGB PNG as encodePng writes it (filter 0 rows). Anything else throws. */
export function decodeFrame(img: ImagePart): Rgb {
  const buf = Buffer.from(img.base64, 'base64');
  if (img.mediaType === 'image/jpeg') return decodeJpeg(buf);
  if (img.mediaType !== 'image/png' || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a JPEG or PNG frame');
  let o = 8, width = 0, height = 0; const idat: Buffer[] = [];
  while (o + 8 <= buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString('ascii', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + len);
    if (o + 12 + len > buf.length) throw new Error('truncated PNG chunk');
    if (type === 'IHDR') { width = d.readUInt32BE(0); height = d.readUInt32BE(4); if (d[8] !== 8 || d[9] !== 2 || d[12] !== 0) throw new Error('only 8-bit RGB, non-interlaced PNG'); if (!width || !height || width * height > MAX_PIXELS) throw new Error('PNG size out of range'); }
    else if (type === 'IDAT') idat.push(d); else if (type === 'IEND') break;
    o += 12 + len;
  }
  // The inflated size is known from the header; anything larger is refused rather than held in memory (Deep Audit #10).
  const stride = width * 3, raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * height }), data = new Uint8Array(stride * height);
  if (raw.length !== (stride + 1) * height) throw new Error('PNG image data does not match its size');
  for (let y = 0; y < height; y++) { if (raw[y * (stride + 1)] !== 0) throw new Error('only unfiltered PNG rows'); data.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride); }
  return { width, height, data };
}
/** The frame inside a padded picture (padFrame's inverse, for saved padded frames). */
export function unpadImage(img: Rgb, pad: number): Rgb {
  const w = img.width - 2 * pad, h = img.height - 2 * pad, data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) data.set(img.data.subarray(((y + pad) * img.width + pad) * 3, ((y + pad) * img.width + pad + w) * 3), y * w * 3);
  return { width: w, height: h, data };
}

