import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { isStop } from '../../src/main/agent/decide';
import { earlyOpen } from '../../src/main/spidy/early';
import { SpidyStt, SpidyWakeWord, type Partial, type Transcript } from '../../src/main/spidy/voice';

// The real engines from C:\SPIDY-STT and C:\SPIDY-WakeWord, driven through the app's own adapters, on real microphone
// recordings the owner made earlier with SPIDY-STT (dataset/audio/live_tests, test use only). The microphone device
// itself is not opened here; a live microphone test needs the person (see TEST_REPORT.md).
const paths = { sttRoot: 'C:\\SPIDY-STT', wakeRoot: 'C:\\SPIDY-WakeWord', sidecars: resolve('sidecars') };
const LIVE = join(paths.sttRoot, 'dataset', 'audio', 'live_tests'), rec = (n: string) => join(LIVE, n);
const stt = new SpidyStt(paths), wake = new SpidyWakeWord(paths); wake.idle();
afterAll(async () => { await stt.close(); await wake.stop(); });

test('the Parakeet weights are real files, not Git LFS pointers', () => {
  const enc = join(paths.sttRoot, 'models', 'parakeet_kili', 'onnx', 'encoder_int8.onnx.data');
  expect(statSync(enc).size).toBeGreaterThan(800_000_000); expect(readFileSync(enc).subarray(0, 40).toString('latin1')).not.toMatch(/version https:\/\/git-lfs/);
  for (const v of ['spidy_v1', 'spidy_v2']) expect(statSync(join(paths.wakeRoot, 'models', v, 'spidy.onnx')).size).toBeGreaterThan(100_000);
});

test('Parakeet + normalizer give the same raw text SPIDY-STT saved for the same recording, with the normalized text kept apart', async () => {
  await stt.load(); console.log('speech engine', stt.info);
  for (const n of ['SPIDY_LIVE_20261210_195937', 'SPIDY_LIVE_20261215_210123']) {
    const t = await stt.file(rec(`${n}.wav`)); const saved = readFileSync(rec(`${n}.txt`), 'utf8').trim();
    console.log(n, { audioS: t.audioS, inferMs: t.inferMs, raw: t.raw.slice(0, 90), normalized: t.normalized.slice(0, 90) });
    expect(t.raw).toBe(saved); expect(t.words!.length).toBeGreaterThan(5); expect(t.inferMs).toBeLessThan(t.audioS * 1000); // faster than real time
    expect((t.normalization as any).raw_text).toBe(t.raw);
  }
}, 240_000);

test('noise cancellation on (DeepFilterNet3) still transcribes, and off means raw audio', async () => {
  const on = await stt.file(rec('SPIDY_LIVE_20261215_210123.wav'), true), off = await stt.file(rec('SPIDY_LIVE_20261215_210123.wav'), false);
  console.log({ noiseMs: on.noiseMs, on: on.raw, off: off.raw }); expect(on.noise).toBe(true); expect(off.noise).toBe(false); expect(on.noiseMs).toBeGreaterThan(0); expect(on.raw.split(' ').length).toBeGreaterThan(8);
}, 240_000);

test('live path: partial transcripts while speaking, a stable prefix, then one final for the utterance', async () => {
  const partials: Partial[] = [], finals: Transcript[] = [], speaking: number[] = []; const t0 = Date.now();
  const p = (x: Partial) => partials.push(x), f = (x: Transcript) => finals.push(x), s = () => speaking.push(Date.now() - t0);
  stt.on('partial', p); stt.on('final', f); stt.on('speaking', s);
  await stt.replay(rec('SPIDY_LIVE_20261211_163854.wav')); stt.off('partial', p); stt.off('final', f); stt.off('speaking', s);
  const real = finals.filter((x) => x.raw); console.log({ speaking, partials: partials.map((x) => [x.audioS, x.inferMs, x.stable.slice(0, 40), x.raw.slice(0, 60)]), finals: real.map((x) => x.raw) });
  expect(speaking.length).toBeGreaterThan(0); expect(partials.length).toBeGreaterThan(2); expect(partials.some((x) => x.stable.length > 0)).toBe(true); expect(real.length).toBeGreaterThan(0);
  expect(Math.max(...partials.map((x) => x.inferMs))).toBeLessThan(1500);
}, 120_000);

test('wake word: real recordings that say "Spidy" fire; recordings without speech do not', async () => {
  const files = readdirSync(LIVE).filter((f) => /^SPIDY_LIVE_.*\.wav$/.test(f)), rows: { f: string; peak: number; n: number; says: boolean; text: string }[] = [];
  for (const f of files) { const r = await wake.score(rec(f)), txt = existsSync(rec(f.replace(/\.wav$/, '.txt'))) ? readFileSync(rec(f.replace(/\.wav$/, '.txt')), 'utf8') : ''; rows.push({ f, peak: r.peak, n: r.detections.length, says: /sp[iy]d|spider|ஸ்பை/i.test(txt), text: txt.trim() }); }
  const says = rows.filter((r) => r.says), silent = rows.filter((r) => !r.text || r.text.length < 4);
  console.log({ files: rows.length, saySpidy: says.length, detected: says.filter((r) => r.n).length, silentOrEmpty: silent.length, silentFired: silent.filter((r) => r.n).map((r) => r.f), otherFired: rows.filter((r) => !r.says && r.n && r.text.length >= 4).length });
  expect(says.every((r) => r.n > 0)).toBe(true); expect(silent.filter((r) => r.n > 0)).toEqual([]);
}, 600_000);

test('"stop" and early-open decisions work on what Parakeet actually writes', () => {
  expect(isStop('நிறுத்து')).toBe(true); expect(earlyOpen('Excel open பண்ணி')).toBe('Excel');
});
