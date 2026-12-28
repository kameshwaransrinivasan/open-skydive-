import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { DEFAULT_STT_ROOT, SpidyStt, sttPython, type SttCommit, type SttEvent, type SttFinal, type SttPartial, type SttTiming } from '../../src/main/spidy/voice';

// Run against either engine workspace: SPIDY_STT_ROOT='G:\\My Drive\\SPIDY-STT' npx vitest run tests/integration/stt-replay.test.ts

// The REAL sidecar with the owner's Parakeet Kili engine (read-only), on real recordings the owner made with SPIDY-STT
// (dataset/audio/live_tests, test use only), fed through the same live path as the microphone at real-time pace.
// The microphone device is not opened. Nothing is written.
const root = process.env.SPIDY_STT_ROOT ?? DEFAULT_STT_ROOT;
const LIVE = join(root, 'dataset', 'audio', 'live_tests');
const RECS = [
  ['SPIDY_LIVE_20261211_163854', 'Tanglish'],
  ['SPIDY_LIVE_20261211_163912', 'Tanglish'],
  ['SPIDY_LIVE_20261211_164007', 'Tanglish, long'],
  ['SPIDY_LIVE_20261210_211159', 'English, wake phrase'],
  ['SPIDY_LIVE_20261210_202905', 'Tamil'],
] as const;
const ready = existsSync(sttPython(root)) && existsSync(LIVE);
const stt = new SpidyStt({ root, sidecars: resolve('sidecars') });
afterAll(async () => { await stt.close(); });

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
function cer(ref: string, hyp: string) {
  const a = [...plain(ref).replace(/ /g, '')], b = [...plain(hyp).replace(/ /g, '')]; let d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const n = [i]; for (let j = 1; j <= b.length; j++) n[j] = Math.min(d[j] + 1, n[j - 1] + 1, d[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); d = n; }
  return d[b.length] / Math.max(1, a.length);
}
const rows: Record<string, unknown>[] = [];
afterAll(() => { if (rows.length) console.table(rows); });

test.runIf(ready)('engine loads (chunked rolling window, not streaming)', async () => {
  const r = await stt.load(); console.log('speech engine', { loadMs: r.loadMs, rssMb: r.rssMb, threads: r.threads, config: r.config });
  expect(r.mode).toBe('chunked-rolling-window'); expect(r.threads).toBeLessThanOrEqual(4);
  expect(r.features).toMatchObject({ pause: true, health: true, cancel: true, modes: ['command', 'wake'], confidence: 'greedy-token-softmax' });
  const h = await stt.health(); console.log('health after load', h);
  expect(h).toMatchObject({ loaded: true, listening: false, busy: null, droppedBlocks: 0 });
}, 240_000);

test.runIf(ready && existsSync(join(LIVE, `${RECS[1][0]}.wav`)))('decode: token confidence from the decoder and a script estimate (not language ID)', async () => {
  const d = await stt.decode(join(LIVE, `${RECS[1][0]}.wav`)); console.log('decode', d);
  expect(d.confidence).toMatchObject({ kind: 'greedy-token-softmax' }); expect(d.confidence!.tokens).toBeGreaterThan(3);
  expect(d.confidence!.mean).toBeGreaterThan(0); expect(d.confidence!.mean).toBeLessThanOrEqual(1); expect(d.confidence!.min).toBeLessThanOrEqual(d.confidence!.mean);
  expect(d.script!.basis).toBe('word-script-estimate'); expect(d.script!.label).toBe('mixed'); // Tamil-script and Latin words in one Tanglish request
});

for (const [name, kind] of RECS) {
  test.runIf(ready && existsSync(join(LIVE, `${name}.wav`)))(`replay ${name} (${kind}): partials before final, committed text only grows, final = full decode`, async () => {
    const path = join(LIVE, `${name}.wav`);
    const ev = await stt.file(path, { realtime: true });
    const full = await stt.decode(path);
    const utts = [...new Set(ev.filter((e): e is SttFinal => e.type === 'final').map((e) => e.utt))];
    expect(utts.length).toBeGreaterThan(0);
    for (const u of utts) {
      const of = ev.filter((e) => (e as any).utt === u);
      const speaking = of.find((e) => e.type === 'speaking')!, finalIdx = of.findIndex((e) => e.type === 'final');
      const partials = of.filter((e): e is SttPartial => e.type === 'partial'), commits = of.filter((e): e is SttCommit => e.type === 'commit'), timings = of.filter((e): e is SttTiming => e.type === 'timing');
      const fin = of[finalIdx] as SttFinal;
      if (fin.audioMs < 1500) continue; // a short noise burst: nothing to stream over
      expect(fin.mode, `utt ${u}: the final is a full decode of the utterance's audio`).toBe('full');
      expect(partials.length, `utt ${u} partials`).toBeGreaterThan(0);
      expect(of.findIndex((e) => e.type === 'partial')).toBeLessThan(finalIdx); // partials arrive before the final
      expect(timings.length).toBeGreaterThan(0);
      // committed text only grows, seq increases, and no committed word is emitted twice (frame times strictly ordered)
      for (let i = 1; i < partials.length; i++) { expect(partials[i].committed.startsWith(partials[i - 1].committed)).toBe(true); expect(partials[i].seq).toBeGreaterThan(partials[i - 1].seq); }
      const words = commits.flatMap((c) => c.words); for (let i = 1; i < words.length; i++) expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].start);
      expect(new Set(words.map((w) => `${w.start}:${w.w}`)).size).toBe(words.length);
      const committedText = words.map((w) => w.w).join(' ');
      if (partials.length) expect(plain(partials.at(-1)!.committed).startsWith(plain(committedText).split(' ').slice(0, -1).join(' '))).toBe(true);
      rows.push({
        rec: name.slice(-6), kind, utt: u, audioMs: fin.audioMs, partials: partials.length, commits: commits.length,
        firstPartialMs: Math.round(partials[0].t - speaking.t), firstCommitMs: commits.length ? Math.round(commits[0].t - speaking.t) : null,
        stepMeanMs: Math.round(timings.reduce((s, x) => s + x.stepMs, 0) / timings.length), stepMaxMs: Math.max(...timings.map((x) => x.stepMs)),
        lagMeanMs: Math.round(timings.reduce((s, x) => s + x.lagMs, 0) / timings.length), finalDecodeMs: fin.decodeMs,
        revision: of.some((e) => e.type === 'revision'), final: fin.raw.slice(0, 60), normalized: fin.normalized.slice(0, 60),
      });
    }
    const finals = ev.filter((e): e is SttFinal => e.type === 'final' && !!e.raw).map((e) => e.raw).join(' ');
    const c = cer(full.raw, finals); console.log(name, { full: full.raw, finals, cer: +c.toFixed(3) });
    // Not an accuracy score: the whole-file decode is the same engine on UNTRIMMED audio, and there is no human reference for
    // these recordings. Measured 28 Dec 2026: the VAD-trimmed finals differ from it by 0.0–0.54 CER, mostly in script choice
    // ("spidey" vs "ஸ்பைடி") and once in a whole Tamil phrase. The bound only catches a broken pipeline (empty or garbage text).
    rows.push({ rec: name.slice(-6), kind, utt: 'all', vsUntrimmedFileCer: +c.toFixed(3) });
    expect(c).toBeLessThan(0.7);
    expect(ev.every((e: SttEvent) => typeof e.t === 'number')).toBe(true);
  }, 300_000);
}

// Wake mode: transcript-based wake spotting. The final keeps the words after the wake phrase in the same utterance;
// partials run only for the first WAKE_STEP_S (3 s) of an utterance, so CPU is spent mostly on finals.
for (const [name, after] of [['SPIDY_LIVE_20261211_163912', /check|update|mail/i], ['SPIDY_LIVE_20261210_211159', null]] as const) {
  test.runIf(ready && existsSync(join(LIVE, `${name}.wav`)))(`wake mode replay ${name}: wake phrase in the transcript, later words kept, partials only early`, async () => {
    const ev = await stt.file(join(LIVE, `${name}.wav`), { realtime: false, mode: 'wake' });
    const finals = ev.filter((e): e is SttFinal => e.type === 'final' && !!e.raw), partials = ev.filter((e): e is SttPartial => e.type === 'partial');
    const text = finals.map((f) => f.raw).join(' '); console.log('wake', name, { text, partialAts: partials.map((p) => p.at) });
    expect(ev.filter((e) => ['speaking', 'partial', 'commit', 'final'].includes(e.type)).every((e) => e.listen === 'wake')).toBe(true);
    expect(text).toMatch(/sp[iy]d|spadi|ஸ்பை/i);
    if (after) expect(text).toMatch(after);
    for (const p of partials) expect(p.at).toBeLessThanOrEqual(3000 + 1000 + 400); // WAKE_STEP_S + one step + pre-roll
    expect(finals.every((f) => f.confidence === null || f.confidence?.kind === 'greedy-token-softmax')).toBe(true);
  }, 300_000);
}

test.runIf(ready && existsSync(join(LIVE, `${RECS[2][0]}.wav`)))('wake → command handoff mid-utterance: same utterance, partials resume, tagged command', async () => {
  const path = join(LIVE, `${RECS[2][0]}.wav`); let switched = false;
  const onPartial = (e: SttPartial) => { if (!switched && e.listen === 'wake') { switched = true; void stt.setListenMode('command'); } };
  stt.on('partial', onPartial);
  try {
    const ev = await stt.file(path, { realtime: true, mode: 'wake' });
    const utts = new Set(ev.filter((e) => e.type === 'final' && (e as SttFinal).audioMs > 1500).map((e) => (e as SttFinal).utt));
    const partials = ev.filter((e): e is SttPartial => e.type === 'partial');
    console.log('handoff', partials.map((p) => `${p.listen}@${p.at}`).join(' '));
    expect(switched).toBe(true); expect(utts.size).toBe(1);
    expect(partials.some((p) => p.listen === 'command' && p.at > 4000)).toBe(true); // past the wake-mode partial window
    expect(ev.find((e) => e.type === 'final' && (e as SttFinal).audioMs > 1500)!.listen).toBe('command');
  } finally { stt.off('partial', onPartial); }
}, 300_000);

test.runIf(ready && existsSync(join(LIVE, `${RECS[2][0]}.wav`)))('cancel stops a real-time replay within a second; the engine is free again', async () => {
  const path = join(LIVE, `${RECS[2][0]}.wav`);
  const run = stt.file(path, { realtime: true }); const rejected = run.then(() => 'done', (e: Error) => e.message);
  await new Promise<void>((ok) => { const f = (e: SttEvent) => { if (e.type === 'speaking') { stt.off('event', f); ok(); } }; stt.on('event', f); });
  await new Promise((r) => setTimeout(r, 1500));
  const t0 = Date.now(); expect(await stt.cancel()).toBe('file'); const ms = Date.now() - t0;
  expect(await rejected).toBe('cancelled'); console.log('cancel took', ms, 'ms');
  expect(ms).toBeLessThan(1500);
  expect(await stt.health()).toMatchObject({ busy: null, utterance: null });
  expect(await stt.cancel()).toBeNull();
}, 120_000);

// End to end without the desktop: real STT events (replayed at real-time pace) → VoiceSession → a stand-in orchestrator.
// Each recording is one spoken request, so it must become exactly one task: no stop, no duplicate, nothing done twice.
test.runIf(ready && existsSync(join(LIVE, `${RECS[0][0]}.wav`)))('real STT events become one task through the voice session (no duplicates, no false stop)', async () => {
  const { VoiceSession } = await import('../../src/main/voice/session');
  const { Ledger } = await import('../../src/main/agent/execution');
  for (const [name] of RECS.slice(0, 3)) {
    const calls: string[] = []; const agent = { active: false, context: null, ledger: new Ledger(), ticket: () => 0,
      instruct: async (t: string) => { calls.push(`instruct ${t}`); agent.active = true; },
      update: async (s: { normalized: string }, mode: string) => { calls.push(`${mode} ${s.normalized}`); },
      early: async () => ({ ok: true, detail: '' }), stop: async () => { calls.push('stop'); agent.active = false; } };
    const v = new VoiceSession(agent as never, { heard: () => {}, status: () => {}, stopAll: async (w) => { calls.push(`stopAll ${w}`); }, options: () => ({ earlyStart: false, private: false }) });
    const ev = await stt.file(join(LIVE, `${name}.wav`), { realtime: false });
    for (const e of ev) await v.handle(e as never);
    rows.push({ rec: name.slice(-6), session: calls.join(' | ').slice(0, 120) });
    expect(calls.filter((c) => c.startsWith('instruct')), name).toHaveLength(1);
    expect(calls.some((c) => c.startsWith('stop')), name).toBe(false);
    expect(new Set(calls).size, name).toBe(calls.length);
  }
}, 300_000);
