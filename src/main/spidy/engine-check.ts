/**
 * Health of the owner's Parakeet Tamil Kili engine workspace (C:\SPIDY-STT), read-only. Nothing in the workspace is
 * written or changed: the files are only stat'ed and, on demand, hashed.
 *
 * Voice has ONE engine. When this check fails, voice is reported unavailable with the reason, and the rest of SPIDY keeps
 * working. No other speech or wake-word engine is started in its place.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { sttPython } from './voice';

export const PARAKEET_MODEL_DIR = (root: string) => join(root, 'models', 'parakeet_kili', 'onnx');

/**
 * The INT8 ONNX model files the sidecar loads (models/parakeet_kili/onnx). Sizes and SHA-256 were measured on this
 * computer on 28 December 2026 from the owner's workspace (STT repository commit 2f615c9). A different size usually means a
 * Git LFS pointer or an interrupted copy; a different hash means the file is not the model this app was tested with.
 */
export const PARAKEET_FILES: readonly { name: string; size: number; sha256: string }[] = [
  { name: 'encoder_int8.onnx', size: 3_495_327, sha256: '64291590f6a32f409edabbe1ec8de78f330d43641d23f94e15595d773dc30f61' },
  { name: 'encoder_int8.onnx.data', size: 879_004_160, sha256: 'b6a716f223959f99bec11a914282e77e3224f9e456cba9821195a7146cc36c21' },
  { name: 'dec.npz', size: 80_345_974, sha256: 'f3aa8dc72903f00c67855b2aeed0f986b8e17a499a6ee1fc63db4b3250bf3c7c' },
  { name: 'frontend.npz', size: 133_686, sha256: 'dfca967e1a8b860686c59d00f8e02692f3ea47f7ad0f766cbd99a8b1452a9dd2' },
  { name: 'meta.json', size: 117_776, sha256: '56c214994459a2fec824a3940b974068fabf20a125708da53d78fe312f2a9ad2' },
];

export interface EngineCheck { ok: boolean; reason: string; checked: 'quick' | 'full' }
const fail = (reason: string, checked: EngineCheck['checked'] = 'quick'): EngineCheck => ({ ok: false, reason, checked });

/** File-system probe, injectable for tests. */
export interface Fs { exists(p: string): boolean; size(p: string): number | null }
const realFs: Fs = { exists: existsSync, size: (p) => { try { return statSync(p).size; } catch { return null; } } };

/**
 * Fast check (milliseconds): the Python environment, the sidecar script, the Kili inference code, the SPIDY Tanglish
 * Normalizer, and every model file at its exact size. Run before the microphone opens.
 */
export function quickCheck(root: string, sidecars: string, fs: Fs = realFs): EngineCheck {
  if (!fs.exists(root)) return fail(`the speech engine folder ${root} was not found`);
  if (!fs.exists(sttPython(root))) return fail(`the speech engine's Python environment is missing (${sttPython(root)})`);
  if (!fs.exists(join(sidecars, 'spidy_stt_service.py'))) return fail(`SPIDY's speech service script is missing (${join(sidecars, 'spidy_stt_service.py')})`);
  if (!fs.exists(join(root, 'third_party', 'parakeet-tamil-kili', 'kili'))) return fail(`the Parakeet Kili inference code is missing (${join(root, 'third_party', 'parakeet-tamil-kili', 'kili')})`);
  if (!fs.exists(join(root, 'scripts', 'spidy_normalizer'))) return fail(`the SPIDY Tanglish Normalizer is missing (${join(root, 'scripts', 'spidy_normalizer')})`);
  for (const f of PARAKEET_FILES) {
    const p = join(PARAKEET_MODEL_DIR(root), f.name), size = fs.size(p);
    if (size === null) return fail(`the Parakeet model file ${f.name} is missing (${p})`);
    if (size !== f.size) return fail(`the Parakeet model file ${f.name} is not the expected file (${size} bytes, expected ${f.size}${size < 1024 ? '; it looks like a Git LFS pointer' : ''})`);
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
/**
 * Full check: the quick check plus the SHA-256 of every model file (about 4 s on this laptop for 0.96 GB, measured).
 * Runs alongside the model load the first time voice starts; a mismatch turns voice off with the reason.
 */
export async function fullCheck(root: string, sidecars: string, signal?: AbortSignal, hash: (p: string, s?: AbortSignal) => Promise<string> = sha256File, fs: Fs = realFs): Promise<EngineCheck> {
  const q = quickCheck(root, sidecars, fs); if (!q.ok) return q;
  for (const f of PARAKEET_FILES) {
    const p = join(PARAKEET_MODEL_DIR(root), f.name), k = hash === sha256File && fs === realFs ? key(p) : null; // the cache holds real hashes only
    const got = (k && hashed.get(k)) || await hash(p, signal); if (k) hashed.set(k, got);
    if (got !== f.sha256) return fail(`the Parakeet model file ${f.name} does not match the tested model (SHA-256 ${got.slice(0, 12)}…, expected ${f.sha256.slice(0, 12)}…)`, 'full');
  }
  return { ok: true, reason: '', checked: 'full' };
}
