import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { Desktop, Observation } from '../../src/main/agent/desktop';
import { Orchestrator, type Hooks, type RunOptions } from '../../src/main/agent/orchestrator';
import { buildSegment, segmentMessages } from '../../src/main/agent/video';
import { Helper } from '../../src/main/helper';
import { createAdapter, type Adapter, type ChatRequest } from '../../src/main/providers';
import { DEFAULT_STT_ROOT, SpidyStt, sttPython, type SttPartial } from '../../src/main/spidy/voice';
import { VoiceSession } from '../../src/main/voice/session';
import type { ModelConfig, UiElement, WindowInfo } from '../../src/shared/types';
import { requireIdle } from './idle';

// Stop, end to end, through the REAL orchestrator, ledger and native helper, against our own fixture window (real mouse and
// keyboard). Measured for every state SPIDY can be in when Stop arrives:
//   trigger → last input event the running action injected   (helper clock, as in stop-latency.test.ts)
//   trigger → every ledger record final and dispatch closed  (synchronous part of agent.stop())
//   trigger → agent.stop() resolved (helper cancel acknowledged, overlay cleared)
//   and after it: no helper call, no injected event, no change in the fixture for 1.5 s; a new early start is refused.
// Planners: a scripted stand-in where the state needs exact timing (actions queued, keyboard pending, mouse running), and the
// REAL local Qwen3.5-2B (Ollama, qwen3.5:2b-q4_K_M) for "Qwen thinking" and "video frames being processed"
// (SPIDY_E2E_QWEN=1; take gpu.lock). "STT listening" runs the owner's real Parakeet sidecar on a file replay at real-time pace
// at the same time (SPIDY_E2E_STT=1; take heavy.lock). The spoken word "stop" is NOT recognised in this suite: the voice path
// is fed the transcript event the sidecar sends, and only the code after the transcript is timed.
// Results: test-results/stop-e2e.json. Leave the computer alone while it runs.
const QWEN = process.env.SPIDY_E2E_QWEN === '1', STT = process.env.SPIDY_E2E_STT === '1', RUNS = Number(process.env.SPIDY_E2E_RUNS ?? 5);
const bin = (n: string) => resolve('resources/bin', n), dir = mkdtempSync(join(tmpdir(), 'spidy-stop-e2e-')), file = join(dir, 'state.json');
const h = new Helper(bin('spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' }); let fx: ChildProcess, win: WindowInfo;
const state = () => JSON.parse(readFileSync(file, 'utf8'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.max(0, Math.ceil(p * s.length) - 1)]; };
const summary = (xs: number[]) => (xs.length ? { n: xs.length, p50: +pct(xs, 0.5).toFixed(2), p95: +pct(xs, 0.95).toFixed(2), max: +Math.max(...xs).toFixed(2) } : null);
const results: Record<string, unknown> = { at: new Date().toISOString(), qwen: QWEN, stt: STT };
const MODEL: ModelConfig = { id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', baseUrl: 'http://127.0.0.1:11434', hasKey: false, coords: 'norm1000' };

/** The real helper behind the Desktop interface, bound to the fixture window. Every call that reaches the helper is logged. */
class HelperDesk implements Desktop {
  calls: { at: number; kind: string }[] = [];
  get epoch() { return h.epoch; }
  async observe(): Promise<Observation> {
    const windows = await h.call<WindowInfo[]>('windows'), elements = (await h.call<{ elements: UiElement[] }>('elements', { hwnd: win.hwnd })).elements;
    return { frame: { at: Date.now(), jpeg: null, width: win.rect[2], height: win.rect[3], region: win.rect, signature: [], marked: [] }, windows, active: windows.find((w) => w.hwnd === win.hwnd) ?? null, elements, truncated: false };
  }
  async settle() { await sleep(30); return { changed: 0.1, signature: [] }; }
  act<T>(kind: string, epoch: number, p: Record<string, unknown> = {}): Promise<T> { if (kind === 'rect') return h.call<T>('elementRect', p); this.calls.push({ at: performance.now(), kind }); return h.act<T>(kind, epoch, p); }
  async open() { return { ok: false, detail: 'opening apps is not part of this test' }; }
  windows() { return h.call<WindowInfo[]>('windows'); }
  focused() { return h.call('focused'); }
  cancel(reason: string) { return h.cancel(reason); }
  overlay() {}
}

let els: UiElement[] = [], apply = -1, nameField = -1;
/** A planner that replays fixed plans, one per turn, and answers the done-check with YES. `gapMs` spaces the lines out. */
function scripted(turns: string[][], gapMs = 0): Adapter {
  return {
    config: { ...MODEL, coords: 'norm1000' },
    async *stream(req: ChatRequest) {
      if (req.system.startsWith('You check whether a computer task is finished')) { yield { type: 'text', text: 'YES' }; return; }
      for (const l of turns.shift() ?? ['done "ok"']) { if (gapMs) await sleep(gapMs); if (req.signal?.aborted) return; yield { type: 'text', text: `${l}\n` }; }
    },
    listModels: async () => [], capabilities: async () => ({}) as never,
  };
}
/** Wraps a planner so the moment its stream really ends (generator closed) is known. */
function timed(a: Adapter, ends: number[]): Adapter { return { config: a.config, listModels: () => a.listModels(), capabilities: () => a.capabilities(), async *stream(req) { try { yield* a.stream(req); } finally { ends.push(performance.now()); } } }; }

function make(desk: HelperDesk, planner: Adapter, o: Partial<RunOptions> = {}, extra: Partial<Hooks> = {}) {
  const states: { at: number; s: string }[] = [];
  const agent = new Orchestrator(desk, {
    planner: async () => planner,
    options: async () => ({ cursorSpeed: 1, pauseMs: 0, sendScreenshots: false, custom: '', appHwnd: win.hwnd, resumeAfterMs: 400, autoResume: true, maxTurns: 6, ...o }),
    state: (s) => states.push({ at: performance.now(), s }), answer: () => {}, saved: () => {}, confirm: async () => false, ...extra,
  });
  return { agent, states };
}
const until = (f: () => boolean, ms = 20_000) => vi.waitFor(() => { if (!f()) throw new Error('not yet'); }, { timeout: ms, interval: 5 });
/** Empties the Name and Notes fields and resets the counters' baseline. */
const personInputs: { at: number; kind: string }[] = [], cleanRetries: unknown[] = [];
async function clean(retry = true): Promise<void> {
  try {
    await h.cancel('clean'); await h.act('focusWindow', h.epoch, { hwnd: win.hwnd });
    // Element ids stay valid for the last 8 snapshots only, so the field is looked up again before it is emptied.
    const now = (await h.call<{ elements: UiElement[] }>('elements', { hwnd: win.hwnd })).elements, f = now.find((e) => e.role === 'Edit' && !e.password && e.name !== 'Notes')!;
    await h.act('setValue', h.epoch, { element: f.id, text: '' }); await vi.waitFor(() => expect(state().name ?? '').toBe(''), { timeout: 2000, interval: 30 });
  } catch (e) {
    // A person-input event landing during this SETUP step (not the measured run) cancels it as a takeover. It is recorded
    // with the inputs the hook saw, and the setup is done once more after input has been quiet; a second failure fails.
    if (!retry || (e as { code?: string }).code !== 'cancelled') throw e;
    cleanRetries.push({ at: Math.round(performance.now()), why: String((e as Error).message), recentInputs: personInputs.slice(-4) });
    await sleep(1200); return clean(false);
  }
}

/**
 * Starts `task` with `planner`, waits for `ready`, fires `trigger`, and measures. Returns the per-run numbers and asserts the
 * Stop guarantees: the ledger is all final and closed at once; nothing reaches the helper and nothing is injected afterwards;
 * the fixture does not change afterwards; a new early start is refused.
 */
async function stopRun(o: { planner: Adapter; task?: string; ready: (a: Orchestrator, d: HelperDesk, s: { at: number; s: string }[]) => boolean; trigger: (a: Orchestrator) => Promise<unknown>; opts?: Partial<RunOptions>; afterReadyMs?: number; wire?: (a: Orchestrator) => () => void }) {
  await clean(); const desk = new HelperDesk(), { agent, states } = make(desk, o.planner, o.opts); const unwire = o.wire?.(agent) ?? (() => {});
  try {
    const { offset } = await h.clockOffset(5);
    const task = agent.instruct(o.task ?? 'Fill in the form', { via: 'text' });
    await until(() => o.ready(agent, desk, states), 240_000); if (o.afterReadyMs) await sleep(o.afterReadyMs);
    // The moment the ledger cancels everything and closes dispatch (inside agent.stop()).
    let ledgerAt = 0; const cancelAll = agent.ledger.cancelAll.bind(agent.ledger); agent.ledger.cancelAll = (why?: string) => { ledgerAt = performance.now(); return cancelAll(why); };
    const t0 = await h.timing(), at = performance.now();
    await o.trigger(agent); const resolvedAt = performance.now();
    const open = agent.ledger.records.filter((r) => !['done', 'failed', 'cancelled', 'obsolete', 'unknown'].includes(r.state)).length, closed = agent.ledger.closed;
    await until(() => agent.state === 'stopped' || !agent.active, 5000); await task.catch(() => {});
    // Input injected before the stop took effect may still be in the app's queue: let it land (as stop-latency.test.ts does).
    await sleep(150); const t1 = await h.timing(); const calls = desk.calls.length, s1 = JSON.stringify(state());
    await sleep(1500);
    const t2 = await h.timing(), s2 = JSON.stringify(state());
    const early = await agent.early({ id: 'late', normalized: 'open notepad', at: Date.now() - 10_000 }, { kind: 'open', app: 'notepad' });
    const r = {
      lastInject: Math.max(0, t1.lastInjectAt - (at + offset)), lastInjectBeforeSettle: t1.lastInjectAt, injectedInRun: t1.lastInjectAt > t0.now - 5000,
      ledgerSync: ledgerAt ? ledgerAt - at : NaN, ledgerOpenAfter: open, ledgerClosed: closed, stopResolved: resolvedAt - at,
      helperCallsAfter: desk.calls.filter((c) => c.at > resolvedAt).length, callsBetween: desk.calls.filter((c) => c.at > at).map((c) => c.kind),
      injectedAfter: t2.injected - t1.injected, fixtureChangedAfter: s1 !== s2, fixtureDiff: s1 !== s2 ? [s1, s2] : null, earlyAfterStop: early.ok, state: agent.state,
      records: agent.ledger.records.map((x) => `${x.id} ${x.kind} ${x.state}`), helperCallsTotal: calls,
    };
    if (r.ledgerOpenAfter || r.fixtureChangedAfter) console.log('DEBUG', JSON.stringify(r)); expect(r.ledgerOpenAfter).toBe(0); expect(r.ledgerClosed).toBe(true); expect(r.helperCallsAfter).toBe(0); expect(r.injectedAfter).toBe(0);
    expect(r.fixtureChangedAfter).toBe(false); expect(r.earlyAfterStop).toBe(false);
    return r;
  } finally { unwire(); }
}
function record(name: string, runs: Awaited<ReturnType<typeof stopRun>>[], extra: Record<string, unknown> = {}) {
  const out = { runs: runs.length, triggerToLastInjectMs: summary(runs.map((r) => r.lastInject)), triggerToLedgerFinalMs: summary(runs.map((r) => r.ledgerSync)), triggerToStopResolvedMs: summary(runs.map((r) => r.stopResolved)), helperCallsAfterStop: runs.reduce((n, r) => n + r.helperCallsAfter, 0), injectedAfterStop: runs.reduce((n, r) => n + r.injectedAfter, 0), example: runs[0]?.records, ...extra };
  results[name] = out; console.log(name, JSON.stringify(out)); return out;
}

beforeAll(async () => {
  requireIdle();
  expect((await h.start()).hooks).toBe(true); fx = spawn(bin('spidy-fixture.exe'), [file, 'SPIDY test window']);
  win = await vi.waitFor(async () => { const w = (await h.call<WindowInfo[]>('windows')).find((x) => x.title === 'SPIDY test window'); if (!w) throw new Error('not yet'); return w; }, { timeout: 8000 });
  await vi.waitFor(() => state(), { timeout: 5000 }); await h.act('focusWindow', h.epoch, { hwnd: win.hwnd });
  // The fixture's controls can take a moment to be exposed (first start, a busy machine): read until Apply is there.
  await vi.waitFor(async () => {
    els = (await h.call<{ elements: UiElement[] }>('elements', { hwnd: win.hwnd })).elements;
    apply = els.findIndex((e) => e.name === 'Apply' && e.role === 'Button'); nameField = els.findIndex((e) => e.role === 'Edit' && !e.password && e.name !== 'Notes');
    if (apply < 0 || nameField < 0) throw new Error(`fixture controls not exposed yet (${els.length} elements)`);
  }, { timeout: 15_000, interval: 500 });
  // Every input the hook attributes to a person, with its time: a takeover nobody asked for is then visible in the record.
  h.on('user_input', (e: { kind?: string }) => personInputs.push({ at: Math.round(performance.now()), kind: String(e?.kind ?? '') }));
  expect(apply).toBeGreaterThanOrEqual(0); expect(nameField).toBeGreaterThanOrEqual(0);
}, 80_000);
afterAll(() => {
  fx?.kill(); h.stop(); rmSync(dir, { recursive: true, force: true }); results.harness = { personInputs: personInputs.slice(-60), cleanRetries };
  mkdirSync('test-results', { recursive: true }); const f = 'test-results/stop-e2e.json';
  const prev = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}; writeFileSync(f, JSON.stringify({ ...prev, ...results }, null, 2));
});

const LONG = 'queued keyboard work '.repeat(15);
const typing = (a: Orchestrator) => a.ledger.records.some((r) => r.kind === 'type' && r.state === 'running');
const moving = (a: Orchestrator) => a.ledger.records.some((r) => r.kind === 'move' && r.state === 'running');

test('keyboard operations pending: Stop during a long type with a shortcut and a click queued behind it', async () => {
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const before = state();
    runs.push(await stopRun({ planner: scripted([[`type #${nameField} "${LONG}"`, 'press ctrl+shift+k', `click #${apply}`, 'done "ok"']]), ready: typing, afterReadyMs: 400, trigger: (a) => a.stop('Stopped') }));
    const after = state(); expect(after.applied).toBe(before.applied); expect(String(after.name).length).toBeLessThan(LONG.length);
  }
  const out = record('keyboardPending', runs); expect(out.triggerToLastInjectMs!.p95).toBeLessThan(100);
}, 300_000);

test('mouse automation running, several actions queued: Stop during a slow move', async () => {
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const before = state();
    runs.push(await stopRun({ planner: scripted([['move 950 950', `click #${apply}`, `click #${apply}`, `type #${nameField} "never"`, 'press ctrl+shift+k']]), opts: { cursorSpeed: 0.2 }, ready: moving, afterReadyMs: 200, trigger: (a) => a.stop('Stopped') }));
    const after = state(); expect(after.applied).toBe(before.applied); expect(after.name).not.toContain('never');
  }
  const out = record('mouseRunningQueued', runs); expect(out.triggerToLastInjectMs!.p95).toBeLessThan(100);
}, 300_000);

test('Esc pressed twice by the person (simulated at the hook) during typing: the same Stop path as main.ts', async () => {
  // main.ts: helper.on('esc_esc', () => { if (agent.active) void stopAll('Stopped with Esc Esc') }). The FIRST Esc is already
  // person input, so the helper cancels the running action as a takeover; the second Esc stops the whole task.
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    let esc = 0;
    runs.push(await stopRun({
      planner: scripted([[`type #${nameField} "${LONG}"`, 'press ctrl+shift+k', `click #${apply}`]]), ready: typing, afterReadyMs: 300,
      wire: (a) => { const f = () => { esc = performance.now(); if (a.active) void a.stop('Stopped with Esc Esc'); }; h.on('esc_esc', f); return () => h.off('esc_esc', f); },
      trigger: async (a) => { await h.call('test.person', { kind: 'keys', keys: 'esc' }); await sleep(120); await h.call('test.person', { kind: 'keys', keys: 'esc' }); await until(() => esc > 0 && a.ledger.closed, 2000); },
    }));
  }
  record('escEsc', runs, { note: 'trigger = the first Esc; it cancels the running action as a takeover, the second Esc stops the task' });
}, 300_000);

test('voice stop path: a "stop" transcript event → VoiceSession → stopAll → agent.stop, during typing', async () => {
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    let voice: VoiceSession | null = null;
    runs.push(await stopRun({
      planner: scripted([[`type #${nameField} "${LONG}"`, 'press ctrl+shift+k', `click #${apply}`]]), ready: typing, afterReadyMs: 400,
      wire: (a) => { voice = new VoiceSession(a, { heard: () => {}, status: () => {}, stopAll: (why) => a.stop(why), options: () => ({ earlyStart: false, private: true }) }); return () => {}; },
      trigger: () => { const e: SttPartial = { type: 'partial', utt: 900 + i, seq: 1, committed: 'stop', tentative: '', normalized: 'stop', at: 0, t: 0, source: 'replay' }; return voice!.handle(e); },
    }));
  }
  const out = record('voiceStopTranscript', runs, { note: 'from the transcript event; recognising the spoken word is not part of this measurement' }); expect(out.triggerToLastInjectMs!.p95).toBeLessThan(100);
}, 300_000);

test('the person takes over with the mouse, then with the keyboard: SPIDY pauses and resumes by itself after the quiet time', async () => {
  for (const kind of ['move', 'keys'] as const) {
    await clean(); const desk = new HelperDesk(), before = state(); let personAt = 0;
    const { agent, states } = make(desk, scripted([[`type #${nameField} "${LONG}"`], [`click #${apply}`], ['done "ok"']]), { resumeAfterMs: 600 });
    h.on('user_input', () => agent.personInput());
    const task = agent.instruct('Fill in the form', { via: 'text' });
    await until(() => typing(agent)); await sleep(300);
    personAt = performance.now(); await h.call('test.person', kind === 'move' ? { kind: 'move' } : { kind: 'keys', keys: 'shift' });
    await task; h.removeAllListeners('user_input');
    const click = desk.calls.find((c) => c.kind === 'click' && c.at > personAt);
    const typeRec = agent.ledger.records.find((r) => r.kind === 'type');
    console.log('takeover', kind, JSON.stringify({ calls: desk.calls.map((c) => `${c.kind}@${(c.at - personAt).toFixed(0)}`), records: agent.ledger.records.map((r) => `${r.id} ${r.kind} ${r.state} ${r.detail ?? ''}`), states: states.map((x) => `${x.s}@${(x.at - personAt).toFixed(0)}`), applied: state().applied, before: before.applied }));
    expect(typeRec?.state).toBe('unknown'); // interrupted after it was sent: the next look decides what happened
    expect(click).toBeTruthy(); expect(click!.at - personAt).toBeGreaterThanOrEqual(600); // never before the quiet time
    expect(state().applied ?? 0).toBe((before.applied ?? 0) + 1); expect(agent.state).toBe('done');
    results[`takeover_${kind}_autoResume`] = { resumedAfterMs: +(click!.at - personAt).toFixed(0), quietMs: 600, typeRecord: typeRec?.state, states: states.map((s) => s.s).join('>') };
  }
  // Automatic resume off: after the takeover it waits; it does not act by itself.
  await clean(); const desk = new HelperDesk(), before = state();
  const { agent } = make(desk, scripted([[`type #${nameField} "${LONG}"`], [`click #${apply}`], ['done "ok"']]), { resumeAfterMs: 300, autoResume: false });
  h.on('user_input', () => agent.personInput());
  const task = agent.instruct('Fill in the form', { via: 'text' }); await until(() => typing(agent)); await sleep(300);
  const personAt = performance.now(); await h.call('test.person', { kind: 'move' }); await sleep(2500);
  expect(state().applied ?? 0).toBe(before.applied ?? 0); expect(desk.calls.filter((c) => c.at > personAt)).toHaveLength(0); expect(agent.state).toBe('paused');
  await agent.stop('done waiting'); await task; h.removeAllListeners('user_input');
  results.takeover_manualResume = { actedWithin2500ms: false };
}, 120_000);

describe.runIf(QWEN)('with the real Qwen3.5-2B', () => {
  test('Qwen thinking: Stop while the real model is streaming its plan', async () => {
    const runs = [], ends: number[] = [], after: number[] = [];
    const real = createAdapter(MODEL);
    for await (const _ of real.stream({ system: 'Reply OK.', messages: [{ role: 'user', text: 'Say OK' }], maxTokens: 4 })) { /* load the model first */ }
    for (let i = 0; i < Math.min(RUNS, 3); i++) {
      ends.length = 0; let at = 0;
      const r = await stopRun({
        planner: timed(real, ends), task: 'Type a long friendly paragraph about the weather into the Name field, then press Apply.',
        ready: (_a, _d, s) => s.some((x) => x.s === 'thinking'), afterReadyMs: 700,
        trigger: (a) => { at = performance.now(); return a.stop('Stopped'); },
      });
      runs.push(r); const end = ends.find((e) => e >= at); after.push(end !== undefined ? end - at : NaN);
    }
    // The GPU is free again: a tiny request right after Stop is not queued behind the abandoned plan.
    const t = performance.now(); let first = 0;
    for await (const c of real.stream({ system: 'Reply OK.', messages: [{ role: 'user', text: 'Say OK' }], maxTokens: 4 })) { if (c.type === 'text' && !first) first = performance.now() - t; }
    record('qwenThinking', runs, { triggerToModelStreamClosedMs: summary(after.filter(Number.isFinite)), nextRequestFirstTokenMs: +first.toFixed(0) });
  }, 600_000);

  test('video frames being processed: Stop during a real multi-frame Qwen request', async () => {
    // Three real still frames of the fixture window (captured by GDI from the screen region of OUR window only), built into a
    // segment by agent/video.ts exactly as the app does, sent to Qwen3.5-2B, and aborted mid-request with a helper cancel.
    const shot = (n: number) => { const p = join(dir, `f${n}.jpg`), [x, y, w, hh] = win.rect; execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $b=New-Object Drawing.Bitmap ${w},${hh}; $g=[Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(${x},${y},0,0,$b.Size); $b.Save('${p}',[Drawing.Imaging.ImageFormat]::Jpeg)`]); const j = readFileSync(p).toString('base64'); rmSync(p); return j; };
    const frames = [];
    for (let n = 0; n < 3; n++) { const f = (await h.call<{ elements: UiElement[] }>('elements', { hwnd: win.hwnd })).elements[nameField]; await h.act('setValue', h.epoch, { element: f.id, text: `frame ${n} ${'x'.repeat(n * 20)}` }); await sleep(250); frames.push({ seq: n, at: Date.now() - (3 - n) * 1500, jpeg: shot(n), width: win.rect[2], height: win.rect[3], signature: Uint8Array.from({ length: 64 }, (_, k) => (k * (n + 3)) % 255), title: 'SPIDY test window' }); }
    const seg = await buildSegment(frames, { now: Date.now(), maxFrames: 3, minChange: 0 }); expect(seg?.frames.length).toBe(3);
    const real = createAdapter(MODEL), samples: { abortToClosed: number; stopToHelperAck: number; gotText: boolean }[] = [];
    for (let i = 0; i < Math.min(RUNS, 3); i++) {
      const ctl = new AbortController(); let closed = 0, text = '';
      const run = (async () => { try { for await (const c of real.stream({ system: 'Describe what changed between the frames.', messages: segmentMessages(seg!, 'What changed on the screen, step by step?'), maxTokens: 300, signal: ctl.signal })) if (c.type === 'text') text += c.text; } catch { /* aborted */ } finally { closed = performance.now(); } })();
      await sleep(1500); // inside image encoding / prompt processing or early generation
      const at = performance.now(); ctl.abort(); const ack = h.cancel('Stopped'); await run; const helperAck = (await ack, performance.now());
      samples.push({ abortToClosed: closed - at, stopToHelperAck: helperAck - at, gotText: text.length > 0 });
    }
    const t = performance.now(); let first = 0;
    for await (const c of real.stream({ system: 'Reply OK.', messages: [{ role: 'user', text: 'Say OK' }], maxTokens: 4 })) { if (c.type === 'text' && !first) first = performance.now() - t; }
    results.videoFrames = { frames: 3, transport: 'three still JPEG images in one Ollama chat request (not video)', abortToRequestClosedMs: summary(samples.map((s) => s.abortToClosed)), stopToHelperAckMs: summary(samples.map((s) => s.stopToHelperAck)), samples, nextRequestFirstTokenMs: +first.toFixed(0) };
    console.log('videoFrames', JSON.stringify(results.videoFrames));
    expect(Math.max(...samples.map((s) => s.abortToClosed))).toBeLessThan(500);
  }, 600_000);
});

describe.runIf(STT)('with the real STT sidecar listening (file replay at real-time pace)', () => {
  const root = process.env.SPIDY_STT_ROOT ?? DEFAULT_STT_ROOT, wav = join(root, 'dataset', 'audio', 'live_tests', 'SPIDY_LIVE_20261210_202835.wav');
  test.runIf(existsSync(sttPython(root)) && existsSync(wav))('STT listening: Stop during typing while the speech engine works', async () => {
    const stt = new SpidyStt({ root, sidecars: resolve('sidecars') });
    try {
      await stt.load(); const replay = stt.file(wav, { realtime: true }).catch(() => null); await sleep(3000);
      const runs = [];
      for (let i = 0; i < RUNS; i++) runs.push(await stopRun({ planner: scripted([[`type #${nameField} "${LONG}"`, 'press ctrl+shift+k', `click #${apply}`]]), ready: typing, afterReadyMs: 400, trigger: (a) => a.stop('Stopped') }));
      const health = await stt.health(); await stt.cancel().catch(() => null); await replay;
      const out = record('sttListening', runs, { sttBusyDuringRuns: health?.busy ?? null, sttRssMb: health?.rssMb ?? null }); expect(out.triggerToLastInjectMs!.p95).toBeLessThan(100);
    } finally { await stt.close(); }
  }, 600_000);
});
