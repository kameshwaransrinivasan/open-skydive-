import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Helper } from '../../src/main/helper';
import type { UiElement, WindowInfo } from '../../src/shared/types';

// No mouse or keyboard input: slow and hung accessibility calls are simulated by test-only helper methods
// (test.slow and act.testSlow go through the same Bounded wrapper as every real UI Automation call; test.hang blocks
// its lane worker directly). Checks that none of them delays Stop, and that a hung read lane is restarted.
const bin = (n: string) => resolve('resources/bin', n), file = join(mkdtempSync(join(tmpdir(), 'spidy-uia-')), 'state.json');
const h = new Helper(bin('spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1', SPIDY_TEST_LANE_LIMIT_MS: '1500' }); let fx: ChildProcess | null = null;
const results: Record<string, unknown> = {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  await h.start();
  // The first calls into a fresh helper pay for JIT and serializer warm-up; recorded apart, then the probes run warm.
  const t0 = performance.now(); await h.cancel('cold'); results.coldCancelMs = +(performance.now() - t0).toFixed(2);
  const t1 = performance.now(); await h.timing(); results.coldTimingMs = +(performance.now() - t1).toFixed(2);
  for (let i = 0; i < 5; i++) { await h.timing(); await h.call('ping'); }
}, 20_000);
afterAll(() => {
  fx?.kill(); h.stop();
  mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/uia-watchdog.json', JSON.stringify({ at: new Date().toISOString(), ...results }, null, 2));
});

test('Stop is answered at once while a 5 s accessibility read is stuck on the read lane', async () => {
  const slow = h.call('test.slow', { ms: 5000, timeoutMs: 8000 }).catch((e) => e.code);
  await sleep(150);
  const t0 = performance.now(); await h.cancel('watchdog probe'); const cancelMs = performance.now() - t0;
  const t1 = performance.now(); await h.timing(); const timingMs = performance.now() - t1;
  results.cancelDuringSlowReadMs = +cancelMs.toFixed(2); results.timingDuringSlowReadMs = +timingMs.toFixed(2);
  expect(cancelMs).toBeLessThan(50); expect(timingMs).toBeLessThan(50);
  expect(await slow).toBe(true); // reads are not tied to the epoch: it finishes on its own
});

test('Stop ends an action waiting on a stuck accessibility call within one 8 ms poll (10 runs)', async () => {
  const ends: number[] = [];
  for (let i = 0; i < 10; i++) {
    const run = h.act('testSlow', h.epoch, { ms: 3000 }).then(() => 'finished', (e) => e.code as string);
    await sleep(150);
    const t0 = performance.now(); await h.cancel('watchdog probe'); const code = await run; ends.push(performance.now() - t0);
    expect(code).toBe('cancelled');
  }
  const s = [...ends].sort((a, b) => a - b);
  results.actionEndAfterStopMs = { n: s.length, p50: +s[4].toFixed(2), max: +s[9].toFixed(2), all: ends.map((x) => +x.toFixed(1)) };
  expect(s[9]).toBeLessThan(100);
  const t = await h.timing(); expect(t.uiaAbandoned).toBeGreaterThanOrEqual(10); expect(t.uiaStuck).toBeGreaterThanOrEqual(1);
  // The abandoned calls finish on their own later and are no longer counted as stuck.
  await vi.waitFor(async () => expect((await h.timing()).uiaStuck).toBe(0), { timeout: 6000, interval: 200 });
}, 30_000);

test('a read past its time limit fails with timeout and the read lane is free right after', async () => {
  const t0 = performance.now(); const code = await h.call('test.slow', { ms: 4000, timeoutMs: 800 }).then(() => 'finished', (e) => e.code);
  const failMs = performance.now() - t0; const t1 = performance.now(); await h.call('ping'); const nextMs = performance.now() - t1;
  results.readTimeoutMs = +failMs.toFixed(1); results.nextReadAfterTimeoutMs = +nextMs.toFixed(2);
  expect(code).toBe('timeout'); expect(failMs).toBeGreaterThan(750); expect(failMs).toBeLessThan(1200); expect(nextMs).toBeLessThan(100);
}, 10_000);

test('a read lane blocked outside any time limit is restarted by the watchdog; Stop is never delayed', async () => {
  const restarted = vi.fn(); h.on('lane_restarted', restarted); const before = (await h.timing()).laneRestarts?.reads ?? 0;
  const hang = h.call('test.hang', { ms: 6000 }, 10_000);
  await sleep(100);
  const t0 = performance.now(); await h.cancel('watchdog probe'); const cancelMs = performance.now() - t0;
  const t1 = performance.now(); await h.call('ping', {}, 5000); const pingMs = performance.now() - t1;
  results.cancelWhileLaneHungMs = +cancelMs.toFixed(2); results.readAfterHungLaneMs = +pingMs.toFixed(0);
  expect(cancelMs).toBeLessThan(50);
  expect(pingMs).toBeLessThan(2200); // limit 1.5 s, checked every 200 ms; without the watchdog this waits ~6 s
  expect(restarted).toHaveBeenCalledWith(expect.objectContaining({ lane: 'reads', method: 'test.hang' }));
  expect((await h.timing()).laneRestarts?.reads).toBe(before + 1);
  await hang;
}, 30_000);

test('a hung background read never delays a read on the main read lane', async () => {
  const hang = h.call('test.hang', { ms: 1200 }, 5000, { lane: 'background' });
  await sleep(50); const t0 = performance.now(); await h.call('ping'); const ms = performance.now() - t0;
  results.readWhileBackgroundHungMs = +ms.toFixed(2); expect(ms).toBeLessThan(100); await hang;
});

test('element ids stay valid across background snapshots (8 per lane), so the observer never voids the plan\'s ids', async () => {
  fx = spawn(bin('spidy-fixture.exe'), [file, 'SPIDY uia window']);
  const win = await vi.waitFor(async () => { const w = (await h.call<WindowInfo[]>('windows')).find((x) => x.title === 'SPIDY uia window'); if (!w) throw new Error('not yet'); return w; }, { timeout: 8000 });
  await vi.waitFor(() => JSON.parse(readFileSync(file, 'utf8')), { timeout: 5000 });
  const fg = (await h.call<{ elements: UiElement[]; ms: number }>('elements', { hwnd: win.hwnd })); const apply = fg.elements.find((e) => e.name === 'Apply')!; expect(apply).toBeTruthy();
  const bgMs: number[] = [];
  for (let i = 0; i < 6; i++) bgMs.push((await h.call<{ ms: number }>('elements', { hwnd: win.hwnd }, 5000, { lane: 'background' })).ms);
  expect(await h.call('elementRect', { element: apply.id })).toEqual(apply.rect);
  // Foreground ids expire only after 8 newer foreground snapshots.
  for (let i = 0; i < 8; i++) await h.call('elements', { hwnd: win.hwnd });
  await expect(h.call('elementRect', { element: apply.id })).rejects.toMatchObject({ code: 'stale_target' });
  results.fixtureSnapshotMs = { foreground: fg.ms, background: bgMs };
}, 30_000);

test('monitors: every display with physical bounds, DPI scale and rotation', async () => {
  const m = await h.monitors(); results.monitors = m;
  expect(m.length).toBeGreaterThanOrEqual(1); expect(m.filter((x) => x.primary)).toHaveLength(1);
  for (const x of m) { expect(x.rect[2]).toBeGreaterThan(0); expect(x.scale).toBeGreaterThanOrEqual(1); expect([0, 90, 180, 270]).toContain(x.rotation); }
});
