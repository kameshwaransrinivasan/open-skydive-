import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Helper } from '../../src/main/helper';
import { requireIdle } from './idle';
import type { Rect, UiElement, WindowInfo } from '../../src/shared/types';

// The real app against a real Windows app (Notepad) and, when asked, Chrome on YouTube. Sends NO mouse or keyboard input,
// but it opens windows in front, so it waits until nobody is using the computer.
// Measures: overlay geometry against UI Automation rects (within 2 px), drawings following their element when the window
// moves, the pointer kind, monitors (scale, rotation), observation cost (UIA read, frame grab), frame ring size, and the
// UIA snapshot cost on Chrome/YouTube (set SPIDY_TEST_CHROME=1).
const profile = mkdtempSync(join(tmpdir(), 'spidy-ov-')); let app: ElectronApplication, ov: Page, panel: Page;
const mover = new Helper(resolve('resources/bin/spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' }); // moves and closes test windows only
const results: Record<string, unknown> = {}; const opened: number[] = [];
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const inApp = <T,>(f: (t: any, arg: any, electron: any) => T | Promise<T>, arg?: unknown) => app.evaluate(async (e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, a, e), [f.toString(), arg] as const) as Promise<T>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stats = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), q = (p: number) => s[Math.max(0, Math.ceil(p * s.length) - 1)]; return { n: s.length, p50: Math.round(q(0.5)), p95: Math.round(q(0.95)), max: Math.round(s[s.length - 1]), first: Math.round(xs[0]) }; };

/** Where the overlay drew a mark, in physical desktop pixels: origin + CSS px × scale (the overlay covers one display). */
async function drawnRect(sel: string): Promise<Rect | null> {
  const u = await ov.evaluate((s) => { const el = document.querySelector(s) as HTMLElement | null; if (!el) return null; const st = el.style; return [parseFloat(st.left), parseFloat(st.top), parseFloat(st.width), parseFloat(st.height)]; }, sel);
  if (!u) return null; const { origin, scale } = await inApp((t) => t.__lastOverlay);
  return [origin[0] + u[0] * scale, origin[1] + u[1] * scale, u[2] * scale, u[3] * scale];
}
async function newWindow(before: Set<number>, proc: RegExp, ms = 15_000): Promise<WindowInfo> {
  return vi.waitFor(async () => { const w = (await mover.call<WindowInfo[]>('windows')).find((x) => !before.has(x.hwnd) && proc.test(x.process) && x.rect[2] > 200); if (!w) throw new Error('not yet'); return w; }, { timeout: ms, interval: 250 });
}

beforeAll(async () => {
  requireIdle();
  await mover.start(); results.monitors = await mover.monitors();
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SLIPSTREAM_TEST: '1', SLIPSTREAM_TEST_BRIDGE: '1', SLIPSTREAM_DATA: profile } as Record<string, string> });
  panel = await page('panel'); await vi.waitFor(async () => { if (!(await inApp((t) => !!t))) throw new Error('not up'); }, { timeout: 15_000 });
  await inApp((t) => { t.store.update({ consent: { screen: true, microphone: false, control: true } }); });
  // Keep the overlay's origin and scale where the test can read them (the overlay page receives them with each paint).
  await inApp((t, _a, { screen }) => { const d = screen.getPrimaryDisplay(), r = screen.dipToScreenRect(null, d.bounds); t.__lastOverlay = { origin: [r.x, r.y, r.width, r.height], scale: d.scaleFactor }; });
  await inApp((t) => t.paint({ drawings: [] })); ov = await page('overlay');
  results.electronDisplays = await inApp((t) => t.live.displays());
}, 90_000);
afterAll(async () => {
  for (const h of opened) await mover.call('test.closeWindow', { hwnd: h }).catch(() => {});
  await app?.close().catch(() => {}); mover.stop();
  mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/screen-overlay.json', JSON.stringify({ at: new Date().toISOString(), ...results }, null, 2));
}, 30_000);

let note: WindowInfo, file: UiElement;
test('Notepad\'s File menu: the drawn box matches the UI Automation rect within 2 px', async () => {
  const before = new Set((await mover.call<WindowInfo[]>('windows')).map((w) => w.hwnd));
  spawn('notepad.exe', [], { detached: true, stdio: 'ignore' }).unref();
  note = await newWindow(before, /^notepad$/i); opened.push(note.hwnd);
  await mover.call('test.moveWindow', { hwnd: note.hwnd, x: 200, y: 150 }); await sleep(400);
  const snap = await vi.waitFor(async () => { const s = await inApp((t, h) => t.helper.call('elements', { hwnd: h }), note.hwnd); if (!s.elements.some((e: UiElement) => e.name === 'File')) throw new Error('no File yet'); return s; }, { timeout: 8000 });
  file = snap.elements.find((e: UiElement) => e.name === 'File' && /MenuItem|Button/.test(e.role))!; expect(file).toBeTruthy();
  await inApp((t, f) => t.live.overlay({ drawings: [{ id: 'f', kind: 'box', rect: f.rect, el: f.id, label: 'File' }, { id: 'p', kind: 'pointer', at: [f.rect[0] + f.rect[2] / 2, f.rect[1] + f.rect[3] / 2], el: f.id }] }), file);
  await vi.waitFor(async () => expect(await drawnRect('.mark.box')).not.toBeNull());
  const { scale } = await inApp((t) => t.__lastOverlay), pad = 5 * scale, d = (await drawnRect('.mark.box'))!;
  const err = [d[0] + pad - file.rect[0], d[1] + pad - file.rect[1], d[2] - 2 * pad - file.rect[2], d[3] - 2 * pad - file.rect[3]].map((v) => +v.toFixed(2));
  results.boxVsUia = { uia: file.rect, drawnInner: [d[0] + pad, d[1] + pad, d[2] - 2 * pad, d[3] - 2 * pad], err, scale };
  for (const e of err) expect(Math.abs(e)).toBeLessThanOrEqual(2);
  // Pointer: the cursor-shaped mark's tip (left + 4, top + 2 CSS px) rests on the element's centre.
  const p = (await drawnRect('.mark.pointer'))!, cx = file.rect[0] + file.rect[2] / 2, cy = file.rect[1] + file.rect[3] / 2;
  results.pointerTipErr = [+(p[0] + 4 * scale - cx).toFixed(2), +(p[1] + 2 * scale - cy).toFixed(2)];
  expect(Math.abs(p[0] + 4 * scale - cx)).toBeLessThanOrEqual(2); expect(Math.abs(p[1] + 2 * scale - cy)).toBeLessThanOrEqual(2);
}, 40_000);

test('drawings follow their element when its window moves', async () => {
  await mover.call('test.moveWindow', { hwnd: note.hwnd, x: 420, y: 260 });
  const now = await vi.waitFor(async () => { const r = await inApp((t, id) => t.helper.call('elementRect', { element: id }), file.id) as Rect; if (r[0] === file.rect[0] && r[1] === file.rect[1]) throw new Error('not moved yet'); return r; }, { timeout: 4000 });
  const t0 = Date.now();
  const d = await vi.waitFor(async () => { const { scale } = await inApp((t) => t.__lastOverlay), r = (await drawnRect('.mark.box'))!, pad = 5 * scale; if (Math.abs(r[0] + pad - now[0]) > 2 || Math.abs(r[1] + pad - now[1]) > 2) throw new Error(`box at ${r}`); return { r, pad }; }, { timeout: 3000, interval: 50 });
  results.follow = { moved: [now[0] - file.rect[0], now[1] - file.rect[1]], caughtUpWithinMs: Date.now() - t0, err: [+(d.r[0] + d.pad - now[0]).toFixed(2), +(d.r[1] + d.pad - now[1]).toFixed(2)] };
  const p = (await drawnRect('.mark.pointer'))!, { scale } = await inApp((t) => t.__lastOverlay);
  expect(Math.abs(p[0] + 4 * scale - (now[0] + now[2] / 2))).toBeLessThanOrEqual(2);
}, 20_000);

test('clearing all drawings empties the overlay and stops following', async () => {
  await inApp((t) => t.live.overlay({ drawings: [] }));
  await vi.waitFor(async () => expect(await ov.evaluate(() => document.querySelectorAll('.mark').length)).toBe(0));
  expect(await inApp((t) => t.live.followTimer)).toBeNull();
});

// KNOWN BUG (main.ts, the lead's file): clearOverlay('pointers') removes arrows but keeps the 'pointer' kind. Flip this to
// test(...) once main.ts filters `!['arrow', 'pointer'].includes(d.kind)`.
test('clearOverlay("pointers") also removes the pointer kind', async () => {
  await inApp((t) => t.paint({ drawings: [{ id: 'pp', kind: 'pointer', at: [400, 400] }] }));
  await vi.waitFor(async () => expect(await ov.evaluate(() => document.querySelectorAll('.mark.pointer').length)).toBe(1));
  await panel.evaluate(() => (window as any).slip.call('clearOverlay', 'pointers')); await sleep(300);
  expect(await ov.evaluate(() => document.querySelectorAll('.mark.pointer').length)).toBe(0);
});

test('observation cost on Notepad: UIA read and frame grab, with the read cache', async () => {
  await mover.call('test.moveWindow', { hwnd: note.hwnd, x: 200, y: 150 }); await inApp((t, h) => t.helper.act('focusWindow', t.helper.epoch, { hwnd: h }), note.hwnd); await sleep(500);
  const uia: number[] = [], grab: number[] = [], cachedUia: number[] = []; let jpegBytes = 0;
  for (let i = 0; i < 10; i++) {
    await inApp((t) => { t.live.snapCache = null; }); // a fresh read each time
    const o = await inApp(async (t) => { const r = await t.live.observe({ image: true, appHwnd: null }); return { ...t.live.lastTimings, jpeg: r.frame.jpeg?.length ?? 0, w: r.frame.width, h: r.frame.height }; });
    uia.push(o.uiaMs); grab.push(o.grabMs); jpegBytes = o.jpeg; results.frameSize = [o.w, o.h];
  }
  for (let i = 0; i < 5; i++) { const o = await inApp(async (t) => { await t.live.observe({ image: true, appHwnd: null }); return t.live.lastTimings; }); if (o.cached) cachedUia.push(o.uiaMs); }
  results.notepad = { uiaMs: stats(uia), grabMs: stats(grab), cachedReads: cachedUia.length, cachedUiaMs: cachedUia.length ? stats(cachedUia) : null, jpegBase64Bytes: jpegBytes };
  expect(cachedUia.length).toBeGreaterThan(0); // nothing changed between looks, so the read is reused
}, 120_000);

test('frame ring memory with real frames: 24 stills from the live stream', async () => {
  const sizes = await inApp(async (t) => { const s = t.live.observerSource(), out: number[] = []; for (let i = 0; i < 24; i++) { const g = await s.still([]); out.push(g.jpeg?.length ?? 0); } return out; });
  const bytes = sizes.reduce((a, b) => a + b + 96 * 54 + 256, 0);
  results.frameRing = { frames: sizes.length, jpegBase64Avg: Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length), totalBytes: bytes, totalMB: +(bytes / 1048576).toFixed(2) };
  expect(sizes.every((n) => n > 0)).toBe(true);
}, 60_000);

test.runIf(process.env.SPIDY_TEST_CHROME === '1')('Chrome on YouTube: UIA snapshot cost (cold, warm, budget/partial), observation with cache', async () => {
  const before = new Set((await mover.call<WindowInfo[]>('windows')).map((w) => w.hwnd));
  spawn('cmd', ['/c', 'start', '', 'chrome', '--new-window', 'https://www.youtube.com/'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  const w = await newWindow(before, /^chrome$/i); opened.push(w.hwnd);
  await vi.waitFor(async () => { const x = (await mover.call<WindowInfo[]>('windows')).find((y) => y.hwnd === w.hwnd); if (!x || !/YouTube/.test(x.title)) throw new Error('loading'); }, { timeout: 20_000, interval: 300 });
  await sleep(2500);
  const runs: { ms: number; n: number; truncated: boolean; timedOut: boolean; rtt: number }[] = [];
  for (let i = 0; i < 8; i++) { const t0 = performance.now(); const s = await inApp((t, h) => t.helper.call('elements', { hwnd: h }), w.hwnd); runs.push({ ms: s.ms, n: s.elements.length, truncated: s.truncated, timedOut: !!s.timedOut, rtt: Math.round(performance.now() - t0) }); }
  const tight: typeof runs = [];
  for (let i = 0; i < 4; i++) { const t0 = performance.now(); const s = await inApp((t, h) => t.helper.call('elements', { hwnd: h, budgetMs: 400, timeoutMs: 600 }), w.hwnd); tight.push({ ms: s.ms, n: s.elements.length, truncated: s.truncated, timedOut: !!s.timedOut, rtt: Math.round(performance.now() - t0) }); }
  const obs: { uiaMs: number; grabMs: number; cached: boolean; elements: number }[] = [];
  await inApp((t) => { t.live.snapCache = null; });
  for (let i = 0; i < 6; i++) obs.push(await inApp(async (t) => { await t.live.observe({ image: true, appHwnd: null }); return t.live.lastTimings; }));
  results.chromeYoutube = { title: w.title, defaultBudget: runs, budget400: tight, observe: obs };
  expect(runs.every((r) => r.rtt < 3000)).toBe(true); expect(tight.every((r) => r.rtt < 1200)).toBe(true);
}, 120_000);
