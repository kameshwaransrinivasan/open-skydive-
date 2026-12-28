import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { DEFAULT_STT_ROOT, SpidyStt, sttPython, type SttCommit, type SttEvent, type SttFinal, type SttHealth, type SttPartial, type SttRevision } from '../../src/main/spidy/voice';

/**
 * Continuous capture robustness and live controls, with the REAL engine and NO microphone: the owner's recordings (test use
 * only, read in place) are joined in memory and pushed at real-time pace into the same bounded queue and worker thread the
 * WASAPI callback feeds (sidecar op "replay"), so queue depth, dropped blocks, pause, mute and mode switches behave as live.
 *
 *   SPIDY_LONGRUN_N      how many live_tests recordings to join (default 12; 57 = all, about 20 min of audio)
 *   SPIDY_LONGRUN_SPEED  pace (default 1 = real time; 2 = twice as fast, a stress test)
 *   SPIDY_LONGRUN_MODE   wake (default) or command
 */
const root = process.env.SPIDY_STT_ROOT ?? DEFAULT_STT_ROOT;
const LIVE = join(root, 'dataset', 'audio', 'live_tests');
const all = existsSync(LIVE) ? readdirSync(LIVE).filter((f) => f.endsWith('.wav')).sort().map((f) => join(LIVE, f)) : [];
const ready = existsSync(sttPython(root)) && all.length > 0;
const stt = new SpidyStt({ root, sidecars: resolve('sidecars') });
afterAll(async () => { await stt.close(); });

const plain = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const byUtt = (ev: SttEvent[]) => { const m = new Map<number, SttEvent[]>(); for (const e of ev) { const u = (e as { utt?: number }).utt; if (typeof u === 'number') { if (!m.has(u)) m.set(u, []); m.get(u)!.push(e); } } return m; };

/** Every invariant of one utterance's event stream. Returns the reconciliation kind for the summary. */
function checkUtterance(u: number, of: SttEvent[]): 'clean' | 'revised' | 'no-commits' | 'empty' {
  const types = of.map((e) => e.type);
  expect(types[0], `utt ${u} begins with speaking`).toBe('speaking');
  expect(types.filter((t) => t === 'final').length, `utt ${u}: exactly one final`).toBe(1);
  expect(types.at(-1) === 'final' || types.slice(types.indexOf('final')).every((t) => t === 'final' || t === 'timing'), `utt ${u}: nothing after the final`).toBe(true);
  const fin = of.find((e): e is SttFinal => e.type === 'final')!;
  const partials = of.filter((e): e is SttPartial => e.type === 'partial'), commits = of.filter((e): e is SttCommit => e.type === 'commit');
  for (let i = 1; i < partials.length; i++) { expect(partials[i].seq).toBeGreaterThan(partials[i - 1].seq); expect(partials[i].committed.startsWith(partials[i - 1].committed), `utt ${u}: committed text only grows`).toBe(true); }
  // Duplicate elimination across the overlapping windows: every committed word once, in time order.
  const words = commits.flatMap((c) => c.words);
  for (let i = 1; i < words.length; i++) expect(words[i].start, `utt ${u}: committed words in time order`).toBeGreaterThanOrEqual(words[i - 1].start);
  expect(new Set(words.map((w) => `${w.start}:${w.w}`)).size, `utt ${u}: no committed word emitted twice`).toBe(words.length);
  if (!fin.raw.trim()) return 'empty';
  if (!words.length) return 'no-commits';
  // Reconciliation: the final's words over the committed span either equal the committed words, or a revision says what changed.
  const cut = words.at(-1)!.end, finalSpan = fin.words.filter((w) => (w.start + w.end) / 2 < cut).map((w) => w.w).join(' ');
  const rev = of.find((e): e is SttRevision => e.type === 'revision');
  const committed = words.map((w) => w.w).join(' ');
  if (fin.mode !== 'full') { expect(rev).toBeUndefined(); return 'clean'; } // rolling finals continue the committed decode
  if (!rev) { expect(plain(finalSpan), `utt ${u}: final agrees with the committed words`).toBe(plain(committed)); return 'clean'; }
  expect(plain(rev.before)).toBe(plain(committed)); expect(plain(rev.after)).toBe(plain(finalSpan));
  return 'revised';
}

test.runIf(ready)('long-run replay through the microphone queue: no drops, bounded queue and RSS, every utterance consistent', async () => {
  const n = Math.min(all.length, Number(process.env.SPIDY_LONGRUN_N ?? 12)), speed = Number(process.env.SPIDY_LONGRUN_SPEED ?? 1);
  const mode = (process.env.SPIDY_LONGRUN_MODE === 'command' ? 'command' : 'wake') as 'wake' | 'command';
  const paths = all.slice(0, n);
  await stt.load();
  const base = (await stt.health())!; const samples: (SttHealth & { at: number })[] = []; const t0 = Date.now();
  let polling = true;
  const poll = (async () => { while (polling) { await new Promise((r) => setTimeout(r, 5000)); if (!polling) break; const h = await stt.health().catch(() => null); if (h) samples.push({ ...h, at: Date.now() - t0 }); } })();
  const r = await stt.replay(paths, { speed, gapMs: 1500, mode, timeoutMs: 4 * 3_600_000 });
  polling = false; await poll;
  const end = (await stt.health())!; const wallS = (Date.now() - t0) / 1000;
  const ev = r.events.filter((e) => e.type !== 'replay_done');
  // ordering: the sidecar clock never goes backwards
  for (let i = 1; i < ev.length; i++) expect(ev[i].t).toBeGreaterThanOrEqual(ev[i - 1].t);
  expect(ev.filter((e) => ['speaking', 'partial', 'commit', 'final'].includes(e.type)).every((e) => e.source === 'replay' && e.listen === mode)).toBe(true);
  const utts = byUtt(ev); const kinds: Record<string, number> = {};
  for (const [u, of] of utts) { const k = checkUtterance(u, of); kinds[k] = (kinds[k] ?? 0) + 1; }
  if (mode === 'wake') for (const p of ev.filter((e): e is SttPartial => e.type === 'partial')) expect(p.at).toBeLessThanOrEqual(3000 + 1000 + 400);
  const rss = samples.map((s) => s.rssMb), cpu = samples.length > 1 ? (samples.at(-1)!.cpuS! - samples[0].cpuS!) / ((samples.at(-1)!.at - samples[0].at) / 1000) : null;
  const firstRss = rss.slice(0, 3).sort((a, b) => a - b)[1] ?? rss[0], lateMax = Math.max(...rss.slice(Math.floor(rss.length / 2)));
  const summary = {
    recordings: n, speed, mode, audioS: Math.round(r.done.blocks * 0.05), wallS: Math.round(wallS), utterances: utts.size, reconciliation: kinds,
    blocks: r.done.blocks, dropped: r.done.dropped, queueMax: r.done.queueMax, queueDepthMax: Math.max(0, ...samples.map((s) => s.queueDepth)),
    levelEvents: r.levels, rssLoadedMb: base.rssMb, rssFirstMb: firstRss, rssMaxMb: Math.max(...rss), rssLateMaxMb: lateMax, rssEndMb: end.rssMb,
    cpuCoresBusy: cpu === null ? null : +cpu.toFixed(2), revisions: ev.filter((e) => e.type === 'revision').length,
    finalsFull: ev.filter((e) => e.type === 'final' && (e as SttFinal).mode === 'full').length, finalsRolling: ev.filter((e) => e.type === 'final' && (e as SttFinal).mode === 'rolling').length,
  };
  console.log('long run', JSON.stringify(summary)); console.log('rss over time', samples.map((s) => `${Math.round(s.at / 1000)}s:${s.rssMb}MB q${s.queueDepth}`).join(' '));
  expect(r.done.dropped, 'no 50 ms block dropped').toBe(0);
  expect(summary.queueDepthMax).toBeLessThan(r.done.queueMax);
  expect(lateMax - firstRss, 'RSS does not keep growing').toBeLessThan(150);
  expect(end).toMatchObject({ busy: null, utterance: null, droppedBlocks: 0 });
}, 4 * 3_600_000);

// ------------------------------------------------------------------------------------------------ live controls mid-utterance
const LONG = join(LIVE, 'SPIDY_LIVE_20261211_164007.wav'); // one 8.7 s Tanglish utterance
const waitFor = (pred: (e: SttEvent) => boolean, ms = 20_000) => new Promise<SttEvent>((ok, no) => { const f = (e: SttEvent) => { if (pred(e)) { clearTimeout(t); stt.off('event', f); ok(e); } }; const t = setTimeout(() => { stt.off('event', f); no(new Error('timeout')); }, ms); stt.on('event', f); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (const discard of [false, true]) {
  test.runIf(ready && existsSync(LONG))(`pause${discard ? ' with discard' : ''} during an utterance: ${discard ? 'it is dropped' : 'it is finalized at once'}, nothing is heard while paused, resume hears again`, async () => {
    await stt.load();
    const run = stt.replay([LONG], { speed: 1, gapMs: 500, mode: 'command' });
    const first = await waitFor((e) => e.type === 'partial') as SttPartial; const t0 = Date.now();
    await stt.pause({ discard }); const pausedMs = Date.now() - t0;
    await sleep(2500);
    const h = (await stt.health())!; expect(h.paused).toBe(true);
    await stt.resume();
    const { events } = await run; stt.paused = false;
    const ackIdx = events.findIndex((e) => e.type === 'paused' && (e as { on: boolean }).on), resIdx = events.findIndex((e) => e.type === 'paused' && !(e as { on: boolean }).on);
    const during = events.slice(ackIdx + 1, resIdx);
    const of1 = events.filter((e) => (e as { utt?: number }).utt === first.utt);
    const fin1 = of1.find((e): e is SttFinal => e.type === 'final'), disc = events.find((e) => e.type === 'discarded');
    console.log(`pause discard=${discard}`, { pauseAckMs: pausedMs, firstPartialAt: first.at, final1: fin1 ? { audioMs: fin1.audioMs, raw: fin1.raw } : null, discarded: disc ?? null, during: during.map((e) => e.type), after: events.slice(resIdx + 1).filter((e) => e.type === 'speaking' || e.type === 'final').map((e) => `${e.type}#${(e as { utt: number }).utt}`) });
    // A rolling step already running when the pause arrived may still report utt 1; nothing NEW may be heard while paused.
    expect(during.some((e) => e.type === 'speaking' || ((e.type === 'partial' || e.type === 'commit') && e.utt !== first.utt)), 'nothing new is heard while paused').toBe(false);
    if (discard) { expect(disc).toMatchObject({ utt: first.utt }); expect(fin1).toBeUndefined(); }
    else { expect(fin1, 'the utterance in progress gets its final').toBeDefined(); expect(fin1!.audioMs).toBeLessThan(4000); expect(events.indexOf(fin1!)).toBeLessThan(resIdx); }
    // after resume the rest of the recording's speech is heard as a new utterance
    expect(events.slice(resIdx + 1).some((e) => e.type === 'speaking' && (e as { utt: number }).utt > first.utt)).toBe(true);
  }, 120_000);
}

test.runIf(ready && existsSync(LONG))('mute during an utterance: it ends with a final, silence while muted, unmute hears again', async () => {
  await stt.load();
  const run = stt.replay([LONG], { speed: 1, gapMs: 500, mode: 'command' });
  const first = await waitFor((e) => e.type === 'partial') as SttPartial;
  const ack = waitFor((e) => e.type === 'muted' && (e as { on: boolean }).on === true); stt.mute(true); await ack;
  const fin = await waitFor((e) => e.type === 'final' && (e as SttFinal).utt === first.utt, 10_000) as SttFinal;
  await sleep(2000);
  const unack = waitFor((e) => e.type === 'muted' && (e as { on: boolean }).on === false); stt.mute(false); await unack;
  const { events } = await run;
  const mi = events.findIndex((e) => e.type === 'muted' && (e as { on: boolean }).on), ui = events.findIndex((e) => e.type === 'muted' && !(e as { on: boolean }).on);
  const finIdx = events.findIndex((e) => e === fin || (e.type === 'final' && (e as SttFinal).utt === first.utt));
  console.log('mute', { firstPartialAt: first.at, finalAudioMs: fin.audioMs, finalRaw: fin.raw, during: events.slice(finIdx + 1, ui).map((e) => e.type), after: events.slice(ui + 1).filter((e) => e.type === 'speaking' || e.type === 'final').map((e) => `${e.type}#${(e as { utt: number }).utt}`) });
  expect(finIdx).toBeGreaterThan(mi); expect(finIdx).toBeLessThan(ui);
  expect(events.slice(finIdx + 1, ui).some((e) => e.type === 'speaking'), 'no new utterance while muted').toBe(false);
  expect(events.slice(ui + 1).some((e) => e.type === 'speaking' && (e as { utt: number }).utt > first.utt), 'unmuted: heard again').toBe(true);
}, 120_000);

test.runIf(ready && existsSync(LONG))('cancel stops a replay; the queue is drained and the engine is free', async () => {
  await stt.load();
  const run = stt.replay([LONG, LONG], { speed: 1 }); const res = run.then(() => 'done', (e: Error) => e.message);
  await waitFor((e) => e.type === 'speaking'); await sleep(1000);
  const t0 = Date.now(); expect(await stt.cancel()).toBe('replay'); const ms = Date.now() - t0;
  expect(await res).toBe('cancelled'); console.log('replay cancel took', ms, 'ms'); expect(ms).toBeLessThan(1500);
  expect(await stt.health()).toMatchObject({ busy: null, utterance: null, listen: 'command' });
}, 120_000);
