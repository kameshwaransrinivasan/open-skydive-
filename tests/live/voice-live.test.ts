import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { isStop } from '../../src/main/agent/decide';
import { earlyOpen } from '../../src/main/spidy/early';
import { SpidyStt, SpidyWakeWord, type Partial, type Transcript, type WakeEvent } from '../../src/main/spidy/voice';

/**
 * A GUIDED LIVE SESSION with the owner's own voice on the real Realtek microphone, through the real SPIDY-WakeWord and
 * Parakeet Tamil Kili INT8 + Tanglish Normalizer engines, exactly as SPIDY COMPUTER runs them. Nothing here is synthetic.
 * Audio is never saved. Prompts appear in this console; say the line shown while its window is open.
 *
 *   PowerShell:  $env:SPIDY_LIVE_VOICE='1'; npx vitest run tests/live/voice-live.test.ts --reporter=verbose; Remove-Item Env:SPIDY_LIVE_VOICE
 *
 * Results: test-results/voice-live-results.json and test-results/wakeword-results.json (transcripts of the scripted
 * lines and counts; no audio). About 12 minutes. Each block can also be run alone with -t "<block name>".
 */
const LIVE = process.env.SPIDY_LIVE_VOICE === '1';
const paths = { sttRoot: 'C:\\SPIDY-STT', wakeRoot: 'C:\\SPIDY-WakeWord', sidecars: resolve('sidecars') };
const stt = new SpidyStt(paths), wake = new SpidyWakeWord(paths);
const out = resolve('test-results'); mkdirSync(out, { recursive: true });
const voice: Record<string, unknown> = { started: new Date().toISOString(), microphone: null, blocks: {} }, wakeR: Record<string, unknown> = { started: voice.started, phrases: [], blocks: {} };
const save = () => { writeFileSync(`${out}/voice-live-results.json`, JSON.stringify(voice, null, 2)); writeFileSync(`${out}/wakeword-results.json`, JSON.stringify(wakeR, null, 2)); };
const say = (s: string) => process.stderr.write(`\n>>> ${s}\n`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const countdown = async (s: number) => { for (let i = s; i > 0; i--) { process.stderr.write(`${i} `); await sleep(1000); } process.stderr.write('\n'); };
afterAll(async () => { save(); await stt.close().catch(() => {}); await wake.stop().catch(() => {}); });

// Word and character error rates (Levenshtein), on lower-cased text without punctuation.
const clean = (s: string) => s.toLowerCase().normalize('NFC').replace(/[.,!?;:"“”'’()\-]/g, ' ').replace(/\s+/g, ' ').trim();
const lev = <T,>(a: T[], b: T[]) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
export const wer = (ref: string, hyp: string) => { const r = clean(ref).split(' ').filter(Boolean); return r.length ? lev(r, clean(hyp).split(' ').filter(Boolean)) / r.length : 0; };
export const cer = (ref: string, hyp: string) => { const r = [...clean(ref).replace(/ /g, '')]; return r.length ? lev(r, [...clean(hyp).replace(/ /g, '')]) / r.length : 0; };

/** One utterance: waits for speech, collects partials, returns the final with timings. */
async function utter(prompt: string, windowMs = 12_000) {
  const parts: Partial[] = []; let spokeAt = 0, firstPartialAt = 0; const t0 = Date.now();
  const onSpeak = () => { spokeAt ||= Date.now(); }, onPart = (p: Partial) => { firstPartialAt ||= Date.now(); parts.push(p); };
  stt.on('speaking', onSpeak); stt.on('partial', onPart); say(`SAY: ${prompt}`);
  const final = await new Promise<Transcript | null>((ok) => { const t = setTimeout(() => { stt.off('final', f); ok(null); }, windowMs); const f = (x: Transcript) => { clearTimeout(t); stt.off('final', f); ok(x); }; stt.on('final', f); });
  stt.off('speaking', onSpeak); stt.off('partial', onPart); const end = Date.now();
  return { final, parts, spokeMs: spokeAt ? spokeAt - t0 : null, firstPartialAfterSpeechMs: spokeAt && firstPartialAt ? firstPartialAt - spokeAt : null, finalAfterSpeechMs: spokeAt && final ? end - spokeAt : null };
}

test.runIf(LIVE)('0 · microphone discovery and capture', async () => {
  const devices = await stt.devices(); voice.devices = devices; expect(devices.length).toBeGreaterThan(0);
  const levels: number[] = []; const l = (v: number) => levels.push(v); stt.on('level', l);
  const dev = await stt.start('', false); stt.off('level', l); voice.microphone = stt.info.device ?? dev ?? null;
  say('Stay QUIET for 4 seconds (silence handling).'); levels.length = 0; stt.on('level', l); await sleep(4000); stt.off('level', l);
  const quiet = [...levels]; let finals = 0; const f = () => finals++; stt.on('final', f); await sleep(800); stt.off('final', f);
  (voice.blocks as any).capture = { device: voice.microphone, levelEventsIn4s: quiet.length, meanLevel: quiet.reduce((a, b) => a + b, 0) / (quiet.length || 1), finalsDuringSilence: finals };
  save(); expect(quiet.length).toBeGreaterThan(10);
}, 60_000);

const STT_LINES: [category: string, line: string, reference: string][] = [
  ['tamil', 'நோட்பேட் திற', 'நோட்பேட் திற'],
  ['tamil', 'இன்னைக்கு வானிலை எப்படி இருக்கு', 'இன்னைக்கு வானிலை எப்படி இருக்கு'],
  ['tanglish', 'Notepad open pannu', 'notepad open pannu'],
  ['tanglish', 'Chrome la YouTube open pannu', 'chrome la youtube open pannu'],
  ['code-switch', 'Excel open panni oru expense sheet create pannu', 'excel open panni oru expense sheet create pannu'],
  ['english', 'Open Notepad and type hello world', 'open notepad and type hello world'],
  ['command', 'Press control S', 'press control s'],
  ['command', 'Scroll down a little', 'scroll down a little'],
  ['fast', '(say it FAST) Open Chrome and go to google dot com', 'open chrome and go to google dot com'],
  ['slow', '(say it SLOWLY) Open Chrome and go to google dot com', 'open chrome and go to google dot com'],
  ['follow-up', 'Also make the title bold', 'also make the title bold'],
];
test.runIf(LIVE)('1 · Parakeet + normalizer on scripted lines (WER / CER, raw and normalized kept apart)', async () => {
  if (!stt.listening) await stt.start('', false);
  const rows = [];
  for (const [category, line, reference] of STT_LINES) {
    await sleep(1200); const u = await utter(line);
    rows.push({ category, reference, raw: u.final?.raw ?? null, normalized: u.final?.normalized ?? null, requiresConfirmation: u.final?.requiresConfirmation ?? null, partials: u.parts.length,
      werRaw: u.final ? wer(reference, u.final.raw) : null, cerRaw: u.final ? cer(reference, u.final.raw) : null, werNormalized: u.final ? wer(reference, u.final.normalized) : null, cerNormalized: u.final ? cer(reference, u.final.normalized) : null,
      firstPartialAfterSpeechMs: u.firstPartialAfterSpeechMs, finalAfterSpeechMs: u.finalAfterSpeechMs, earlyOpen: u.final ? earlyOpen(u.final.normalized) : null });
    process.stderr.write(`    heard raw: ${u.final?.raw ?? '(nothing)'}\n    normalized: ${u.final?.normalized ?? ''}\n`);
    (voice.blocks as any).stt = rows; save();
  }
  say('Now play some ordinary background noise (a video, a fan, music) and keep it going for the next two lines.'); await countdown(5);
  for (const noise of [false, true]) {
    await stt.stop(); await stt.start('', noise); await sleep(1000); const u = await utter(`Open Calculator   (noise cancellation ${noise ? 'ON' : 'OFF'})`);
    rows.push({ category: `noisy, DeepFilterNet3 ${noise ? 'on' : 'off'}`, reference: 'open calculator', raw: u.final?.raw ?? null, normalized: u.final?.normalized ?? null, werRaw: u.final ? wer('open calculator', u.final.raw) : null, cerRaw: u.final ? cer('open calculator', u.final.raw) : null, werNormalized: u.final ? wer('open calculator', u.final.normalized) : null, cerNormalized: u.final ? cer('open calculator', u.final.normalized) : null, finalAfterSpeechMs: u.finalAfterSpeechMs });
    process.stderr.write(`    heard raw: ${u.final?.raw ?? '(nothing)'}\n`); (voice.blocks as any).stt = rows; save();
  }
  say('You can stop the background noise.'); await stt.stop(); await stt.start('', false);
  const got = rows.filter((r) => r.raw); expect(got.length).toBeGreaterThan(0);
}, 600_000);

test.runIf(LIVE)('2 · voice interruption: stop phrases are recognised from the live partial or final', async () => {
  if (!stt.listening) await stt.start('', false);
  const rows = [];
  for (const line of ['Stop Spidy', 'Hey Spidy, stop', 'நிறுத்து', 'niruthu', 'podhum, stop pannu']) {
    await sleep(1200); let stopAt = 0, spoke = 0; const s = () => { spoke ||= Date.now(); }, p = (x: Partial) => { if (!stopAt && (isStop(x.normalized) || isStop(x.raw))) stopAt = Date.now(); };
    stt.on('speaking', s); stt.on('partial', p); const u = await utter(line, 8000); stt.off('speaking', s); stt.off('partial', p);
    const onFinal = !!u.final && (isStop(u.final.normalized) || isStop(u.final.raw));
    rows.push({ line, raw: u.final?.raw ?? null, normalized: u.final?.normalized ?? null, stopOnPartial: !!stopAt, stopOnFinal: onFinal, stopAfterSpeechMs: stopAt && spoke ? stopAt - spoke : null });
    process.stderr.write(`    ${stopAt || onFinal ? 'STOP recognised' : 'NOT recognised'} · raw: ${u.final?.raw ?? '(nothing)'}\n`); (voice.blocks as any).interruption = rows; save();
  }
  expect(rows.length).toBe(5);
}, 180_000);

const wakeTrial = async (line: string, n: number, windowMs = 6000) => {
  const rows = [];
  for (let i = 1; i <= n; i++) {
    await sleep(1500); const got: WakeEvent[] = []; let firstAt = 0; const w = (e: WakeEvent) => { firstAt ||= Date.now(); got.push(e); }; wake.on('wake', w); say(`(${i}/${n}) SAY: ${line}`); const t0 = Date.now(); await sleep(windowMs); wake.off('wake', w);
    rows.push({ trial: i, detected: got.length > 0, detections: got.length, firstAfterPromptMs: firstAt ? firstAt - t0 : null /* includes reaction time: an upper bound on detection latency */, scores: got.map((g) => +g.score.toFixed(3)) });
    process.stderr.write(`    ${got.length ? `woke (${got.length})` : 'no wake'}\n`);
  }
  return rows;
};
test.runIf(LIVE)('3 · wake word: positive trials, false positives, mute, repeat and cooldown', async () => {
  await stt.stop().catch(() => {}); wake.start(); await new Promise<void>((ok, no) => { const t = setTimeout(() => no(new Error(`wake word did not start: ${wake.log}`)), 40_000); const f = (s: string) => { if (s === 'LISTENING') { clearTimeout(t); wake.off('state', f); ok(); } }; wake.on('state', f); });
  wakeR.phrases = wake.phrases; const B = wakeR.blocks as any;
  B.spidy = await wakeTrial('Spidy', 10); save();
  B.heySpidy = await wakeTrial('Hey Spidy', 10); save();
  say('Step back about 2 metres from the laptop.'); await countdown(5); B.far = await wakeTrial('Hey Spidy (from ~2 m away)', 5); save();
  say('Come back. Now say it QUIETLY.'); await countdown(3); B.quiet = await wakeTrial('Hey Spidy (quietly)', 5); save();
  say('NEGATIVE TEST: talk normally for 2 minutes WITHOUT saying Spidy — read something aloud, chat, or play a video with speech.'); await countdown(3);
  const fp: WakeEvent[] = []; const w = (e: WakeEvent) => fp.push(e); wake.on('wake', w); await sleep(120_000); wake.off('wake', w); B.falsePositives = { seconds: 120, wakes: fp.length, scores: fp.map((e) => +e.score.toFixed(3)) }; save();
  say('Stop talking now.');
  say('REPEAT / COOLDOWN: say "Hey Spidy" three times quickly, back to back.'); await countdown(2); const rep: WakeEvent[] = []; const r = (e: WakeEvent) => rep.push(e); wake.on('wake', r); await sleep(7000); wake.off('wake', r); B.repeat = { said: 3, wakes: rep.length, gapsMs: rep.slice(1).map((e, i) => Math.round((e.timestamp - rep[i].timestamp) * 1000)) }; save();
  say('MUTE: the microphone is now MUTED.'); wake.pause(); await sleep(1500); B.muted = await wakeTrial('Hey Spidy (while muted — it should NOT wake)', 3); save();
  say('UNMUTED.'); wake.resume(); await sleep(3000); B.unmuted = await wakeTrial('Hey Spidy (after unmute — it should wake)', 3); save();
  const pos = [...B.spidy, ...B.heySpidy]; B.summary = { positiveTrials: pos.length, detected: pos.filter((x: any) => x.detected).length, falseNegatives: pos.filter((x: any) => !x.detected).length, falsePositivesPer2Min: B.falsePositives.wakes, mutedWakes: B.muted.filter((x: any) => x.detected).length, unmutedDetected: B.unmuted.filter((x: any) => x.detected).length };
  save(); process.stderr.write(`\nWAKE SUMMARY ${JSON.stringify(B.summary)}\n`);
  expect(B.summary.mutedWakes).toBe(0);
}, 900_000);
