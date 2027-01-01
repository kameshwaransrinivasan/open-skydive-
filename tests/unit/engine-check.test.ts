import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { fullCheck, quickCheck, readManifest, sha256File, type Fs } from '../../src/main/spidy/engine-check';
import { engineAt } from '../../src/main/spidy/voice';

const ENG = engineAt('C:\\app\\resources');
/** The manifest that ships in the repository (resources/models/tinyasr/manifest.json). */
const SHIPPED = JSON.parse(readFileSync(resolve('resources/models/tinyasr/manifest.json'), 'utf8'));
/** A fake file system holding a complete engine; `drop` and `sizes` break it on purpose. */
const fakeFs = (drop: string[] = [], sizes: Record<string, number> = {}, manifest: string = JSON.stringify(SHIPPED)): Fs => {
  const files = new Map<string, number>([[ENG.exe, 1], [join(ENG.models, 'manifest.json'), manifest.length],
    ...Object.entries(SHIPPED.files as Record<string, { bytes: number }>).map(([n, f]) => [join(ENG.models, n), f.bytes] as [string, number])]);
  for (const d of drop) for (const k of [...files.keys()]) if (k.endsWith(d)) files.delete(k);
  for (const [n, s] of Object.entries(sizes)) files.set(join(ENG.models, n), s);
  return { exists: (p) => files.has(p), size: (p) => files.get(p) ?? null, read: () => manifest };
};

test('the shipped manifest names the Tamil pack, offers Tamil only, and pins complete SHA-256 values', () => {
  expect(SHIPPED).toMatchObject({ engine: 'tinyasr', asr: 'ta-te-kn-ml.tzf.gz', vad: 'silero_vad.onnx.gz', lang: 'ta', supported: ['ta'] });
  expect(SHIPPED.files['ta-te-kn-ml.tzf.gz']).toMatchObject({ bytes: 38_749_394, sha256: '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853' });
  expect(SHIPPED.files['silero_vad.onnx.gz']).toMatchObject({ bytes: 1_936_861, sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13' });
});
test('quick check passes for a complete engine', () => {
  expect(quickCheck(ENG, fakeFs())).toEqual({ ok: true, reason: '', checked: 'quick' });
});
test('quick check names the missing part: sidecar, manifest, each model file', () => {
  expect(quickCheck(ENG, fakeFs(['spidy-asr.exe'])).reason).toMatch(/speech engine is missing/);
  expect(quickCheck(ENG, fakeFs(['manifest.json'])).reason).toMatch(/manifest is missing/);
  expect(quickCheck(ENG, fakeFs(['ta-te-kn-ml.tzf.gz'])).reason).toContain('model file ta-te-kn-ml.tzf.gz is missing');
  expect(quickCheck(ENG, fakeFs(['silero_vad.onnx.gz'])).reason).toContain('model file silero_vad.onnx.gz is missing');
  expect(quickCheck(ENG, fakeFs([], {}, '{not json')).reason).toMatch(/manifest cannot be read/);
  expect(quickCheck(ENG, fakeFs([], {}, JSON.stringify({ asr: 'a', vad: 'v', lang: 'ta', files: {} }))).reason).toMatch(/manifest is incomplete/);
});
test('a Git LFS pointer or a truncated copy is caught by size before the model is loaded', () => {
  expect(quickCheck(ENG, fakeFs([], { 'ta-te-kn-ml.tzf.gz': 133 })).reason).toMatch(/not the expected file \(133 bytes, expected 38749394; it looks like a Git LFS pointer\)/);
});
test('sha256File hashes a file and can be cancelled', async () => {
  const d = mkdtempSync(join(tmpdir(), 'eng-')), p = join(d, 'x.bin'); writeFileSync(p, 'abc');
  expect(await sha256File(p)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const ac = new AbortController(); ac.abort(); await expect(sha256File(p, ac.signal)).rejects.toThrow('cancelled');
});
test('full check refuses a model whose hash differs from the manifest, and passes the right one', async () => {
  const good = async (p: string) => SHIPPED.files[p.split(/[\\/]/).pop()!].sha256 as string;
  expect(await fullCheck(ENG, undefined, good, fakeFs())).toEqual({ ok: true, reason: '', checked: 'full' });
  const bad = async (p: string) => (p.endsWith('silero_vad.onnx.gz') ? '0'.repeat(64) : good(p));
  const r = await fullCheck(ENG, undefined, bad, fakeFs());
  expect(r.ok).toBe(false); expect(r.reason).toMatch(/silero_vad\.onnx\.gz failed its checksum/);
});
test('the real model files in the repository match their manifest (SHA-256)', async () => {
  const real = engineAt(resolve('resources'));
  const m = readManifest(real.models); if (typeof m === 'string') throw new Error(m);
  for (const name of [m.asr, m.vad]) expect(await sha256File(join(real.models, name)), name).toBe(m.files[name].sha256);
});
