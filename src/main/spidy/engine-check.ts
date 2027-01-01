/**
 * Health of the speech engine that ships with the app: spidy-asr.exe and its TinyASR model folder.
 *
 * Voice has ONE engine. When this check fails, voice is reported unavailable with the reason, and the rest of SPIDY keeps
 * working. No other speech or wake-word engine is started in its place, and nothing outside the installed app is run
 * (Deep Audit F3: the old Python engine imported code from C:\SPIDY-STT and a synced drive).
 *
 * The sidecar itself refuses a model file whose SHA-256 differs from manifest.json; this check lets Settings and the
 * microphone button say why before the sidecar starts.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SttEngine } from './voice';

export interface EngineCheck { ok: boolean; reason: string; checked: 'quick' | 'full' }
export interface ModelManifest { name: string; asr: string; vad: string; lang: string; supported: string[]; files: Record<string, { sha256: string; bytes: number }> }
const fail = (reason: string, checked: EngineCheck['checked'] = 'quick'): EngineCheck => ({ ok: false, reason, checked });
/** File-system probe, injectable for tests. */
export interface Fs { exists(p: string): boolean; size(p: string): number | null; read(p: string): string }
const realFs: Fs = { exists: existsSync, size: (p) => { try { return statSync(p).size; } catch { return null; } }, read: (p) => readFileSync(p, 'utf8') };

export function readManifest(models: string, fs: Fs = realFs): ModelManifest | string {
  const f = join(models, 'manifest.json');
  if (!fs.exists(f)) return `the speech model manifest is missing (${f})`;
  try {
    const m = JSON.parse(fs.read(f)) as ModelManifest;
    if (!m.asr || !m.vad || !m.lang || !m.files?.[m.asr]?.sha256 || !m.files?.[m.vad]?.sha256) return 'the speech model manifest is incomplete';
    return m;
  } catch (e) { return `the speech model manifest cannot be read (${(e as Error).message})`; }
}

/** Fast check (milliseconds): the sidecar, the manifest, and each model file at its exact size. */
export function quickCheck(engine: SttEngine, fs: Fs = realFs): EngineCheck {
  if (!fs.exists(engine.exe)) return fail(`the speech engine is missing (${engine.exe})`);
  const m = readManifest(engine.models, fs); if (typeof m === 'string') return fail(m);
  for (const name of [m.asr, m.vad]) {
    const p = join(engine.models, name), size = fs.size(p), want = m.files[name].bytes;
    if (size === null) return fail(`the speech model file ${name} is missing (${p})`);
    if (size !== want) return fail(`the speech model file ${name} is not the expected file (${size} bytes, expected ${want}${size < 1024 ? '; it looks like a Git LFS pointer' : ''})`);
  }
  return { ok: true, reason: '', checked: 'quick' };
}

/** Results of full hashes, by path + size + mtime, so a file is hashed once per app session unless it changes. */
const hashed = new Map<string, string>();
const key = (p: string) => { try { const s = statSync(p); return `${p}|${s.size}|${s.mtimeMs}`; } catch { return null; } };
export function sha256File(path: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256'), s = createReadStream(path, { highWaterMark: 1 << 20 });
    const abort = () => { s.destroy(); reject(new Error('cancelled')); };
    if (signal?.aborted) return abort(); signal?.addEventListener('abort', abort, { once: true });
    s.on('data', (b) => h.update(b)); s.on('error', reject);
    s.on('end', () => { signal?.removeEventListener('abort', abort); resolve(h.digest('hex')); });
  });
}
/** Full check: the quick check plus the SHA-256 of every model file against manifest.json (about 0.2 s for 40 MB). */
export async function fullCheck(engine: SttEngine, signal?: AbortSignal, hash: (p: string, s?: AbortSignal) => Promise<string> = sha256File, fs: Fs = realFs): Promise<EngineCheck> {
  const q = quickCheck(engine, fs); if (!q.ok) return q;
  const m = readManifest(engine.models, fs) as ModelManifest;
  for (const name of [m.asr, m.vad]) {
    const p = join(engine.models, name), k = hash === sha256File && fs === realFs ? key(p) : null;
    const got = (k && hashed.get(k)) || await hash(p, signal); if (k) hashed.set(k, got);
    const want = m.files[name].sha256.toLowerCase();
    if (got !== want) return fail(`the speech model file ${name} failed its checksum (SHA-256 ${got.slice(0, 12)}…, expected ${want.slice(0, 12)}…)`, 'full');
  }
  return { ok: true, reason: '', checked: 'full' };
}
