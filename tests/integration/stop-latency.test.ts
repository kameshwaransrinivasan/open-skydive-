import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Helper } from '../../src/main/helper';
import { requireIdle } from './idle';
import type { Rect, UiElement, WindowInfo } from '../../src/shared/types';

// REAL keyboard and mouse, against our own fixture window only. Leave the computer alone while this runs (about a minute).
//
// What is measured, end to end, on the helper's own clock:
//   trigger (the moment the test asks to stop, mapped from performance.now() onto the helper clock)
//   → the last input event the running action injected (Timing.lastInjectAt in native/Helper.cs).
// If the last event went out before the trigger, the latency is 0: nothing was injected after it.
// Releases of held keys or buttons made while stopping are timed separately and are not counted as action input.
const RUNS = 20, P95_LIMIT_MS = 100, TEXT = 'stop latency probe '.repeat(40);
const bin = (n: string) => resolve('resources/bin', n), file = join(mkdtempSync(join(tmpdir(), 'spidy-stop-')), 'state.json');
const h = new Helper(bin('spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' }); let fx: ChildProcess, win: WindowInfo, notes: UiElement;
const state = () => JSON.parse(readFileSync(file, 'utf8'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mid = (r: Rect) => ({ x: Math.round(r[0] + r[2] / 2), y: Math.round(r[1] + r[3] / 2) });
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.max(0, Math.ceil(p * s.length) - 1)]; };
const summary = (xs: number[]) => ({ n: xs.length, p50: +pct(xs, 0.5).toFixed(2), p95: +pct(xs, 0.95).toFixed(2), max: +Math.max(...xs).toFixed(2) });
const results: Record<string, unknown> = {};

beforeAll(async () => {
  requireIdle();
  expect((await h.start()).hooks).toBe(true); fx = spawn(bin('spidy-fixture.exe'), [file, 'SPIDY test window']);
  win = await vi.waitFor(async () => { const w = (await h.call<WindowInfo[]>('windows')).find((x) => x.title === 'SPIDY test window'); if (!w) throw new Error('not yet'); return w; }, { timeout: 8000 });
  await vi.waitFor(() => state(), { timeout: 5000 });
  await h.act('focusWindow', h.epoch, { hwnd: win.hwnd });
  const els = (await h.call<{ elements: UiElement[] }>('elements', { hwnd: win.hwnd })).elements;
  notes = els.find((e) => e.name === 'Notes' && (e.role === 'Edit' || e.role === 'Document'))!; expect(notes).toBeTruthy();
}, 80_000);
afterAll(() => {
  fx?.kill(); h.stop();
  if (Object.keys(results).length) { mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/stop-latency.json', JSON.stringify({ at: new Date().toISOString(), runs: RUNS, limitP95Ms: P95_LIMIT_MS, ...results }, null, 2)); }
});

/** Starts a long `type` into the Notes box, lets it run ~300 ms, stops it with `trigger`, and returns the timings of that run. */
async function oneRun(trigger: () => Promise<unknown>) {
  await h.act('focusWindow', h.epoch, { hwnd: win.hwnd });
  // The Notes box is multi-line and has no value pattern, so it is emptied with the keyboard.
  await h.act('click', h.epoch, { ...mid(notes.rect), bound: win.hwnd, speed: 4 });
  await h.act('press', h.epoch, { keys: 'ctrl+a', bound: win.hwnd }); await h.act('press', h.epoch, { keys: 'delete', bound: win.hwnd });
  const { offset, rtt } = await h.clockOffset(5);
  const started = performance.now() + offset;
  const run = h.act('type', h.epoch, { text: TEXT, bound: win.hwnd, delayMs: 14 }).then(() => 'finished', (e) => e.code as string);
  await sleep(300);
  const at = performance.now(); await trigger(); const acked = performance.now();
  const code = await run; const t = await h.timing();
  const triggerAt = at + offset;
  // Nothing may land after the stop: the field must not grow once the action has ended.
  await sleep(150); const len = String(state().notes ?? '').length; await sleep(350); const later = String(state().notes ?? '').length;
  return { code, typedSomething: t.lastInjectAt > started, latency: Math.max(0, t.lastInjectAt - triggerAt), cancelEffect: t.cancelAt - triggerAt, ack: acked - at, rtt, grewAfter: later - len, typed: len };
}

/**
 * A long mouse move (the glide is capped at 650 ms; speed 0.2 makes every move that long) across the fixture window, stopped
 * 200 ms in. Nothing may move the pointer after the stop: its position is read again 150 ms and 500 ms later.
 */
async function oneMove(trigger: () => Promise<unknown>) {
  const [x, y, w, hgt] = win.rect, a = { x: x + 40, y: y + 60 }, b = { x: x + w - 40, y: y + hgt - 40 };
  await h.act('move', h.epoch, { ...a, speed: 4 });
  const { offset, rtt } = await h.clockOffset(5);
  const started = performance.now() + offset;
  const run = h.act('move', h.epoch, { ...b, speed: 0.2 }).then(() => 'finished', (e) => e.code as string);
  await sleep(200);
  const at = performance.now(); await trigger(); const acked = performance.now();
  const code = await run; const t = await h.timing();
  await sleep(150); const p1 = await h.call<[number, number]>('cursor'); await sleep(350); const p2 = await h.call<[number, number]>('cursor');
  return { code, typedSomething: t.lastInjectAt > started, latency: Math.max(0, t.lastInjectAt - (at + offset)), cancelEffect: t.cancelAt - (at + offset), ack: acked - at, rtt, grewAfter: Math.abs(p2[0] - p1[0]) + Math.abs(p2[1] - p1[1]), typed: p2[0] === b.x && p2[1] === b.y ? TEXT.length : 0 };
}

async function series(name: string, trigger: () => Promise<unknown>, one: (t: () => Promise<unknown>) => ReturnType<typeof oneRun> = oneRun) {
  const lat: number[] = [], effect: number[] = [], ack: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const r = await one(trigger);
    expect(r.code).toBe('cancelled'); expect(r.typedSomething).toBe(true); expect(r.typed).toBeLessThan(TEXT.length); expect(r.grewAfter).toBe(0);
    lat.push(r.latency); effect.push(r.cancelEffect); ack.push(r.ack);
  }
  const out = { triggerToLastInjectMs: summary(lat), triggerToCancelEffectMs: summary(effect), stopCallRoundTripMs: summary(ack) };
  results[name] = out; console.log(`${name}: ${JSON.stringify(out)}`);
  return out;
}

test('Stop: trigger → last injected input, p95 under 100 ms', async () => {
  const out = await series('stop', () => h.cancel('latency probe'));
  expect(out.triggerToLastInjectMs.p95).toBeLessThan(P95_LIMIT_MS);
}, 180_000);

test('the person pressing a key: trigger → last injected input, p95 under 100 ms', async () => {
  // The person's key is simulated at the hook (as in desktop.test.ts): it is real input that SPIDY did not tag.
  const out = await series('personKey', () => h.call('test.person', { kind: 'keys', keys: 'esc' }));
  expect(out.triggerToLastInjectMs.p95).toBeLessThan(P95_LIMIT_MS);
}, 180_000);

test('Stop during a long mouse move: trigger → last injected move, p95 under 100 ms, pointer never moves after', async () => {
  const out = await series('stopDuringMove', () => h.cancel('latency probe'), oneMove);
  expect(out.triggerToLastInjectMs.p95).toBeLessThan(P95_LIMIT_MS);
}, 180_000);
