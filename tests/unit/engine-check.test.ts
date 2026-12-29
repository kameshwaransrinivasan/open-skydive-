import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { fullCheck, PARAKEET_FILES, PARAKEET_MODEL_DIR, quickCheck, sha256File, type Fs } from '../../src/main/spidy/engine-check';
import { sttPython } from '../../src/main/spidy/voice';

const ROOT = 'C:\\SPIDY-STT', SIDE = 'C:\\app\\sidecars';
/** A fake file system holding a complete, correct engine workspace; `drop` and `sizes` break it on purpose. */
const fakeFs = (drop: string[] = [], sizes: Record<string, number> = {}): Fs => {
  const files = new Map<string, number>([[ROOT, 0], [sttPython(ROOT), 1], [join(SIDE, 'spidy_stt_service.py'), 1],
    [join(ROOT, 'third_party', 'parakeet-tamil-kili', 'kili'), 0], [join(ROOT, 'scripts', 'spidy_normalizer'), 0],
    ...PARAKEET_FILES.map((f) => [join(PARAKEET_MODEL_DIR(ROOT), f.name), f.size] as [string, number])]);
  for (const d of drop) for (const k of [...files.keys()]) if (k.endsWith(d)) files.delete(k);
  for (const [n, s] of Object.entries(sizes)) files.set(join(PARAKEET_MODEL_DIR(ROOT), n), s);
  return { exists: (p) => files.has(p), size: (p) => files.get(p) ?? null };
};

test('quick check passes for a complete workspace', () => {
  expect(quickCheck(ROOT, SIDE, fakeFs())).toEqual({ ok: true, reason: '', checked: 'quick' });
});
test('quick check names the missing part: folder, Python, sidecar, Kili, normalizer, each model file', () => {
  expect(quickCheck('D:\\nowhere', SIDE, fakeFs()).reason).toMatch(/speech engine folder D:\\nowhere was not found/);
  expect(quickCheck(ROOT, SIDE, fakeFs(['python.exe'])).reason).toMatch(/Python environment is missing/);
  expect(quickCheck(ROOT, SIDE, fakeFs(['spidy_stt_service.py'])).reason).toMatch(/speech service script is missing/);
  expect(quickCheck(ROOT, SIDE, fakeFs(['kili'])).reason).toMatch(/Kili inference code is missing/);
  expect(quickCheck(ROOT, SIDE, fakeFs(['spidy_normalizer'])).reason).toMatch(/Tanglish Normalizer is missing/);
  for (const f of PARAKEET_FILES) expect(quickCheck(ROOT, SIDE, fakeFs([f.name])).reason, f.name).toContain(`model file ${f.name} is missing`);
});
test('a Git LFS pointer or a truncated copy is caught by size before the model is loaded', () => {
  expect(quickCheck(ROOT, SIDE, fakeFs([], { 'encoder_int8.onnx.data': 133 })).reason).toMatch(/not the expected file \(133 bytes, expected 879004160; it looks like a Git LFS pointer\)/);
  expect(quickCheck(ROOT, SIDE, fakeFs([], { 'dec.npz': 5_000_000 })).reason).toMatch(/dec\.npz is not the expected file \(5000000 bytes/);
});
test('the reference hashes are complete SHA-256 values for all five model files', () => {
  expect(PARAKEET_FILES.map((f) => f.name).sort()).toEqual(['dec.npz', 'encoder_int8.onnx', 'encoder_int8.onnx.data', 'frontend.npz', 'meta.json']);
  for (const f of PARAKEET_FILES) expect(f.sha256, f.name).toMatch(/^[0-9a-f]{64}$/);
});
test('sha256File hashes a file and can be cancelled', async () => {
  const d = mkdtempSync(join(tmpdir(), 'eng-')), p = join(d, 'x.bin'); writeFileSync(p, 'abc');
  expect(await sha256File(p)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const ac = new AbortController(); ac.abort(); await expect(sha256File(p, ac.signal)).rejects.toThrow('cancelled');
});
test('full check: matching hashes pass; one wrong hash makes voice unavailable with that file named; quick failures come first', async () => {
  const byName: Record<string, string> = Object.fromEntries(PARAKEET_FILES.map((f) => [f.name, f.sha256]));
  const name = (p: string) => p.split(/[\\/]/).pop()!;
  const hashed: string[] = [];
  const good = async (p: string) => { hashed.push(name(p)); return byName[name(p)]; };
  expect(await fullCheck(ROOT, SIDE, undefined, good, fakeFs())).toEqual({ ok: true, reason: '', checked: 'full' });
  expect(hashed.sort()).toEqual(Object.keys(byName).sort());
  const bad = async (p: string) => (name(p) === 'dec.npz' ? '0'.repeat(64) : byName[name(p)]);
  const r = await fullCheck(ROOT, SIDE, undefined, bad, fakeFs());
  expect(r.ok).toBe(false); expect(r.checked).toBe('full'); expect(r.reason).toMatch(/dec\.npz does not match the tested model \(SHA-256 000000000000…, expected f3aa8dc72903…\)/);
  let called = false; const never = async () => { called = true; return ''; };
  expect((await fullCheck(ROOT, SIDE, undefined, never, fakeFs(['python.exe']))).reason).toMatch(/Python environment/); expect(called).toBe(false);
});
// The owner's real workspace (read-only): run with SPIDY_STT_HASH=1 (hashes 0.96 GB, about 4 s).
test.runIf(process.env.SPIDY_STT_HASH === '1')('the owner\'s C:\\SPIDY-STT passes the quick and the full check', async () => {
  const side = join(__dirname, '..', '..', 'sidecars');
  expect(quickCheck('C:\\SPIDY-STT', side)).toMatchObject({ ok: true });
  const t = Date.now(), r = await fullCheck('C:\\SPIDY-STT', side); console.log('full check ms', Date.now() - t);
  expect(r).toEqual({ ok: true, reason: '', checked: 'full' });
}, 60_000);
