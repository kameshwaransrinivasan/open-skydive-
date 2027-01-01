import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { SpidyStt, type SttEvent, type SttFinal } from '../../src/main/spidy/voice';
import { afterWake, startsWithWake, SPIDY_NAMES, wakeDecision } from '../../src/main/spidy/language';
import { ASR, asrBuilt, DATASET } from './helpers/asr';
import { provenance, writeResult } from './helpers/provenance';

/**
 * Wake accuracy, offline, on the owner's real recordings (test use only, read in place, nothing copied or written).
 * Every recording goes through the REAL sidecar in wake mode (same VAD and live path as the microphone) and the app's REAL
 * spotter (language.ts startsWithWake/afterWake) and wake session (voice/session.ts VoiceSession, mode 'wake').
 *
 * GROUND TRUTH. There is no human reference for these recordings: dataset/transcripts/benchmark_master.csv is all
 * PENDING_AUDIO / DRAFT_NOT_AUDIO_VERIFIED, and the .txt file next to each live recording is the OUTPUT of the owner's
 * earlier live STT script (spidy_live_stt.py, the same Parakeet engine), not a human label. Presence of a wake phrase was
 * therefore decided by reading those .txt files by hand, with these classes:
 *   wake     the .txt begins with an approved form (Hey / ஏய் / nothing) + a Spidy-like token (spidey, spide, spadi, spy...)
 *   inferred the .txt begins with "Hey, <other word>" inside the owner's wake-phrase test series (21:10-21:17 on 10 Dec,
 *            every neighbour is "Hey, Spidey") or the "Hey Spidey Open Chrome" read-out series: the owner almost certainly
 *            said "Hey Spidy" and the engine misheard it. NOT CONFIRMED by a human.
 *   dey      the .txt begins with டேய் (Dey) + Spidy-like token: not an approved wake phrase by design; reported apart.
 *   none     no Spidy-like token at the start (the name may be mentioned mid-sentence: "நான் spy-ன்னு ஒரு personal AI")
 *            or a different wake word ("ஏய், ஜார்விஸ்" = Hey Jarvis).
 *   empty    the .txt is empty (the earlier run heard no speech): counted as a negative.
 * Recordings with no .txt (noise_comparison, G:\...\mic_tests) are 'unlabelled': only what the spotter did is reported.
 */
const root = join(DATASET, '..');
const LIVE = join(root, 'dataset', 'audio', 'live_tests');
const G_MIC = 'G:\\My Drive\\SPIDY-STT\\dataset\\audio\\mic_tests';
type Truth = 'wake' | 'inferred' | 'dey' | 'none' | 'empty' | 'unlabelled';
const T: Record<string, Truth> = {};
const set = (k: Truth, ids: string) => { for (const id of ids.split(/\s+/).filter(Boolean)) T[id] = k; };
set('wake', '20261210_195858 20261210_195937 20261210_200117 20261210_200154 20261210_202722 20261210_202835 20261210_203037 20261210_211148 20261210_211159 20261210_211231 20261210_211412 20261210_211419 20261210_211655 20261210_211718 20261211_163800 20261211_163819 20261211_163912 20261211_163929 20261211_163949 20261211_164007 20261211_175441 20261211_175519 20261211_175733 20261211_180555 20261211_181746 20261211_181843 20261211_182804');
set('inferred', '20261210_211049 20261210_211055 20261210_211104 20261210_211640 20261210_211651 20261211_163854 20261211_175638');
set('dey', '20261210_201719 20261211_163837');
set('none', '20261210_200039 20261210_202905 20261210_205230 20261210_205527 20261210_205750 20261210_205934 20261210_210031 20261210_210143 20261210_211113 20261211_182446 20261211_182604 20261211_182736 20261211_183104 20261211_183327');
set('empty', '20261210_200005 20261210_200042 20261210_205859 20261211_175652 20261211_181805 20261211_182352 20261211_182512');

interface Rec { path: string; id: string; set: 'live' | 'noise_reduced' | 'noise_comparison' | 'mic_tests'; truth: Truth }
const recs: Rec[] = [];
const idOf = (p: string) => basename(p, '.wav').replace(/^SPIDY_LIVE_/, '');
if (existsSync(LIVE)) {
  for (const f of readdirSync(LIVE).filter((f) => f.endsWith('.wav')).sort()) recs.push({ path: join(LIVE, f), id: idOf(f), set: 'live', truth: T[idOf(f)] ?? 'unlabelled' });
  const nr = join(LIVE, 'noise_reduced'); if (existsSync(nr)) for (const d of readdirSync(nr).sort()) for (const f of readdirSync(join(nr, d)).filter((f) => f.endsWith('.wav'))) recs.push({ path: join(nr, d, f), id: idOf(f), set: 'noise_reduced', truth: T[idOf(f)] ?? 'unlabelled' });
  const nc = join(LIVE, 'noise_comparison'); if (existsSync(nc)) for (const f of readdirSync(nc).filter((f) => f.endsWith('.wav'))) recs.push({ path: join(nc, f), id: basename(f, '.wav'), set: 'noise_comparison', truth: 'unlabelled' });
}
if (existsSync(G_MIC) && !process.env.SPIDY_WAKE_NO_G) for (const f of readdirSync(G_MIC).filter((f) => f.endsWith('.wav')).sort()) recs.push({ path: join(G_MIC, f), id: basename(f, '.wav'), set: 'mic_tests', truth: 'unlabelled' });

const ready = asrBuilt() && recs.length > 0;
const stt = new SpidyStt({ engine: ASR });
afterAll(async () => { await stt.close(); });

/**
 * CANDIDATE spotters (not shipped; language.ts is owned by A3), measured side by side with the app's so the lead can decide
 * with numbers. Built like language.ts WAKE_OPEN. NOTE: the extra spellings were read off THESE recordings, so their miss
 * numbers are optimistic (no held-out set exists); their false-wake numbers on these negatives are real but small-sample.
 *   B  bare "Spidy" (no "Hey") wakes only when a pause follows it (comma, full stop, end): "Spidey should understand Tamil"
 *      read aloud mid-paragraph no longer wakes; "Hey Spidy Chrome open pannu" still does; "Spidy Chrome open pannu" without
 *      a pause would NOT (trade-off).
 *   C  B + spellings of Spidy the engine wrote for the wake phrase here that are not English words (spiddy, spadyy, spidyy).
 *   D  C + English words the engine wrote for "Spidy" right after "Hey" (spider, speedy, spray) and "Hey, it's <name>",
 *      accepted ONLY after "Hey" (never bare), and never "spider-man".
 */
const LEAD_FILLER = '(?:(?:(?:ம்)+|(?:ஹ்ம்)+|hm+|um+|uh+|ah+|aa+)[\\s,.!?…]+)*';
const HEY = '(?:hey|hay|ஹே|ஹேய்|ஏய்)';
const END = '(?![\\p{L}\\p{N}\\p{M}])';
function spotter(o: { names: string[]; heyOnly?: string[]; barePause?: boolean; its?: boolean }) {
  const names = o.names.join('|'), hey = [...o.names, ...(o.heyOnly ?? [])].join('|');
  const lead = `^[\\s,.!?…"'“”-]*${LEAD_FILLER}`;
  const withHey = new RegExp(`${lead}${HEY}[,.!\\s]*${o.its ? "(?:it'?s\\s+)?" : ''}(?:${hey})(?!-)${END}`, 'iu');
  const bare = new RegExp(`${lead}(?:${names})${END}${o.barePause ? '\\s*(?:[,.!?…]|$)' : ''}`, 'iu');
  return (t: string) => { const n = t.normalize('NFC'); return withHey.test(n) || bare.test(n); };
}
const TIER1 = ['spiddy', 'spadyy', 'spidyy'], TIER2 = ['spider', 'speedy', 'spray'];
const VARIANTS: Record<string, (t: string) => boolean> = {
  A: startsWithWake,
  B: spotter({ names: SPIDY_NAMES, barePause: true }),
  C: spotter({ names: [...SPIDY_NAMES, ...TIER1], barePause: true }),
  D: spotter({ names: [...SPIDY_NAMES, ...TIER1], heyOnly: TIER2, barePause: true, its: true }),
};

const plainWords = (s: string) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);

interface Row { set: string; id: string; truth: Truth; utts: number; speechUtts: number; detected: boolean; detectedBy: string; firstUttDetected: boolean; variants: Record<string, boolean>; sessionOpened: boolean; withdrawn: boolean; falseStop: boolean; postWake: number | null; postWakeWords: number; postWakeBasis: string; firstFinal: string; wakeFinal: string }
const rows: Row[] = [];

/** Which event of the utterance first satisfies the spotter (same text candidates as VoiceSession.admit). */
/** The app's own decision on one utterance (language.ts wakeDecision, as voice/session.ts applies it to each event). */
function spotApp(of: SttEvent[]): { by: string; nameOnly: boolean } | null {
  let cr = '', cn = '';
  for (const e of of) {
    let ts: string[] = [];
    if (e.type === 'partial') ts = [`${e.committed} ${e.tentative}`.trim(), e.normalized];
    else if (e.type === 'commit') { cr = `${cr} ${e.raw}`.trim(); cn = `${cn} ${e.normalized}`.trim(); ts = [cn, cr]; }
    else if (e.type === 'final') ts = [e.normalized, e.raw];
    else continue;
    const ds = ts.map((x) => wakeDecision(x, e.type === 'final'));
    const o = ds.some((d) => d.decision === 'mention') ? undefined : ds.find((d) => d.decision === 'open');
    if (o && o.decision === 'open') return { by: e.type === 'partial' ? `partial@${e.at}` : e.type === 'commit' ? 'commit' : `final@${e.audioMs}`, nameOnly: o.nameOnly };
  }
  return null;
}
/** `held`: a form that may open the session only from the final. Used for the variant spotters. */
function spot(of: SttEvent[], f: (t: string) => boolean, held: (t: string) => boolean = () => false): string | null {
  let cr = '', cn = '';
  const early = (...ts: string[]) => ts.some((x) => f(x) && !held(x));
  for (const e of of) {
    if (e.type === 'partial' && early(`${e.committed} ${e.tentative}`.trim(), e.normalized)) return `partial@${e.at}`;
    if (e.type === 'commit') { cr = `${cr} ${e.raw}`.trim(); cn = `${cn} ${e.normalized}`.trim(); if (early(cr, cn)) return 'commit'; }
    if (e.type === 'final' && (f(e.raw) || f(e.normalized))) return `final@${e.audioMs}`;
  }
  return null;
}

test.runIf(ready)(`wake accuracy on ${recs.length} owner recordings (real engine, wake mode, real spotter and session)`, async () => {
  expect(recs.filter((r) => r.set === 'live' && r.truth === 'unlabelled')).toEqual([]); // every live recording has a class
  const { VoiceSession } = await import('../../src/main/voice/session');
  const { Ledger } = await import('../../src/main/agent/execution');
  const dumped: unknown[] = []; // transcript events only (text and timing, no audio), for offline analysis of the wake rule
  const t0 = Date.now(); let audioMs = 0;
  for (const r of recs) {
    const ev = await stt.file(r.path, { realtime: false, mode: 'wake', timeoutMs: 600_000 });
    if (process.env.SPIDY_WAKE_EVENTS) dumped.push({ set: r.set, id: r.id, truth: r.truth, ev: ev.filter((e) => ['partial', 'commit', 'final'].includes(e.type)) });
    const finals = ev.filter((e): e is SttFinal => e.type === 'final');
    const utts = [...new Set(finals.map((f) => f.utt))];
    audioMs += finals.reduce((s, f) => s + f.audioMs, 0);
    const speech = finals.filter((f) => f.raw.trim());
    let detectedBy = '', firstUttDetected = false, wakeFinal = ''; const variants: Record<string, boolean> = {};
    for (const u of utts) {
      const of = ev.filter((e) => (e as { utt?: number }).utt === u);
      const by = spotApp(of)?.by ?? null; if (by && !detectedBy) { detectedBy = `utt${utts.indexOf(u) + 1}:${by}`; wakeFinal = finals.find((f) => f.utt === u)?.raw.slice(0, 60) ?? ''; if (speech[0]?.utt === u) firstUttDetected = true; }
      for (const [k, f] of Object.entries(VARIANTS)) if (spot(of, f)) variants[k] = true;
    }
    for (const k of Object.keys(VARIANTS)) variants[k] ??= false;
    // The real wake session with a stand-in orchestrator: what reaches the task, in order.
    const calls: { utt: number; text: string }[] = []; let cur = 0, opened = false, stopped = false, withdrawn = false;
    const agent = { active: false, context: null, ledger: new Ledger(), ticket: () => 0,
      instruct: async (t: string) => { calls.push({ utt: cur, text: t }); agent.active = true; },
      update: async (s: { normalized: string }) => { calls.push({ utt: cur, text: s.normalized }); },
      early: async () => ({ ok: true, detail: '' }), stop: async () => { agent.active = false; } };
    const v = new VoiceSession(agent as never, { heard: () => {}, status: () => {}, stopAll: async () => { stopped = true; }, options: () => ({ earlyStart: false, private: false }), session: (x) => { if (x.open) opened = true; if (!x.open && x.reason === 'mention') withdrawn = true; } }, { mode: 'wake', quietMs: 15_000 });
    let openUtt: number | null = null;
    for (const e of ev) { const u = (e as { utt?: number }).utt; if (typeof u === 'number') cur = u; const was = v.sessionOpen; await v.handle(e as never); if (!was && v.sessionOpen && openUtt === null) openUtt = cur; }
    v.setMode('push');
    // Post-wake preservation: the words after the wake phrase in the waking utterance's final, found in what was dispatched for it.
    // When the final itself no longer begins with an approved wake form (the partial did, e.g. partial "hey spadi", final
    // "hi spadi"), the words after its first two words are used instead (basis 'final-minus-2').
    let postWake: number | null = null, postWakeWords = 0, postWakeBasis = '';
    if (openUtt !== null) {
      const fin = finals.find((f) => f.utt === openUtt);
      let after = fin ? (afterWake(fin.normalized) ?? afterWake(fin.raw)) : null; postWakeBasis = after === null ? 'final-minus-2' : 'afterWake';
      if (after === null && fin) after = plainWords(fin.normalized).slice(2).join(' ');
      if (after !== null && startsWithWake(after)) { after = null; postWakeBasis = 'only-wake-repeated'; } // "Hey Spidey! Hey Spidey!": nothing to keep
      if (after !== null) {
        const want = plainWords(after); postWakeWords = want.length;
        const got = plainWords(calls.filter((c) => c.utt === openUtt).map((c) => c.text).join(' '));
        const bag = new Map<string, number>(); for (const w of got) bag.set(w, (bag.get(w) ?? 0) + 1);
        let hit = 0; for (const w of want) { const n = bag.get(w) ?? 0; if (n > 0) { hit++; bag.set(w, n - 1); } }
        postWake = want.length ? hit / want.length : null;
      }
    }
    rows.push({ set: r.set, id: r.id, truth: r.truth, utts: utts.length, speechUtts: speech.length, detected: !!detectedBy, detectedBy, firstUttDetected, variants, sessionOpened: opened, withdrawn, falseStop: stopped, postWake, postWakeWords, postWakeBasis, firstFinal: (speech[0]?.raw ?? '').slice(0, 48), wakeFinal });
  }
  const wallMs = Date.now() - t0;

  const summary: Record<string, unknown> = { recordings: rows.length, utteranceAudioMin: +(audioMs / 60000).toFixed(1), wallMin: +(wallMs / 60000).toFixed(1) };
  for (const s of ['live', 'noise_reduced'] as const) {
    const of = rows.filter((r) => r.set === s), pos = of.filter((r) => r.truth === 'wake'), inf = of.filter((r) => r.truth === 'inferred'), neg = of.filter((r) => r.truth === 'none' || r.truth === 'empty');
    const rate = (n: number, d: number) => (d ? `${n}/${d} (${((100 * n) / d).toFixed(1)}%)` : 'n/a');
    const pw = pos.filter((r) => r.postWake !== null);
    summary[s] = {
      missConfirmed: rate(pos.filter((r) => !r.detected).length, pos.length),
      missWithInferred: rate([...pos, ...inf].filter((r) => !r.detected).length, pos.length + inf.length),
      falseWake: rate(neg.filter((r) => r.detected).length, neg.length),
      falseWakeKept: rate(neg.filter((r) => r.detected && !r.withdrawn).length, neg.length), // opened and not withdrawn by the next utterance
      positivesWithdrawn: rate([...pos, ...inf].filter((r) => r.withdrawn).length, pos.length + inf.length),
      falseWakeUtterances: rate(neg.filter((r) => r.detected).length, neg.reduce((n, r) => n + r.speechUtts, 0)),
      deyDetected: rate(of.filter((r) => r.truth === 'dey' && r.detected).length, of.filter((r) => r.truth === 'dey').length),
      sessionAgreesWithSpotter: of.every((r) => r.sessionOpened === r.detected),
      falseStops: of.filter((r) => r.falseStop).length,
      variants: Object.fromEntries(Object.keys(VARIANTS).map((k) => [k, { missConfirmed: rate(pos.filter((r) => !r.variants[k]).length, pos.length), missWithInferred: rate([...pos, ...inf].filter((r) => !r.variants[k]).length, pos.length + inf.length), falseWake: rate(neg.filter((r) => r.variants[k]).length, neg.length), dey: rate(of.filter((r) => r.truth === 'dey' && r.variants[k]).length, of.filter((r) => r.truth === 'dey').length) }])),
      postWakeAllKept: rate(pw.filter((r) => r.postWake === 1).length, pw.length),
      postWakeWordsKept: pw.length ? +(pw.reduce((n, r) => n + r.postWake! * r.postWakeWords, 0) / Math.max(1, pw.reduce((n, r) => n + r.postWakeWords, 0))).toFixed(3) : null,
      detectedAtPartial: rate(pos.filter((r) => r.detectedBy.includes('partial')).length, pos.filter((r) => r.detected).length),
    };
  }
  summary.unlabelled = rows.filter((r) => r.truth === 'unlabelled').map((r) => ({ set: r.set, id: r.id, detected: r.detected, variants: r.variants, speechUtts: r.speechUtts }));
  console.table(rows.map((r) => ({ ...r, postWake: r.postWake === null ? null : +r.postWake.toFixed(2) })));
  console.log(JSON.stringify(summary, null, 2));
  if (process.env.SPIDY_WAKE_EVENTS) writeFileSync(process.env.SPIDY_WAKE_EVENTS, JSON.stringify(dumped));
  // Every run writes its result with provenance (run id, commit, engine and model checksums, recording manifest), so a
  // report can never quote an older run by mistake. SPIDY_WAKE_OUT only chooses the path.
  const saved = writeResult(provenance('wake-accuracy', await stt.load(), recs.map((r) => r.path)), { summary, rows }, process.env.SPIDY_WAKE_OUT || undefined);
  console.log('wake-accuracy result', saved.path, 'sha256', saved.sha256);

  // Regression bounds (measured 28 Dec 2026, see docs/archive/WAKEWORD_INTEGRATION_REPORT.md): wake mode must never open a session on
  // a clear negative more often than measured, and the session must follow the spotter exactly.
  const live = rows.filter((r) => r.set === 'live');
  expect(live.every((r) => r.sessionOpened === r.detected)).toBe(true);
  // Measured 28 Dec 2026 with the app's spotter (A): 5 of 21 negatives woke, all on a read-aloud sentence that begins with
  // "Spidey ..." after a pause (by the approved rule a bare "Spidy" at the start of an utterance wakes). Variant B removes them.
  expect(live.filter((r) => (r.truth === 'none' || r.truth === 'empty') && r.detected).length).toBeLessThanOrEqual(Number(process.env.SPIDY_WAKE_MAX_FALSE ?? 5));
  expect(live.filter((r) => r.truth === 'wake' && r.detected).length).toBeGreaterThan(0);
}, 3_600_000);
