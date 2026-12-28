import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Helper } from '../../src/main/helper';
import { requireIdle } from './idle';
import { closeActivationWizard } from './office';
import { browserPage } from '../../src/main/windows/locate';
import { difference } from '../../src/main/agent/desktop';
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
  // Excel this test started: if a modal kept it from closing, end that one process (never another Excel).
  if (apps.excel && excelOurs) { await sleep(2000); if ((await mover.call<WindowInfo[]>('windows').catch(() => [])).some((w) => w.pid === apps.excel.pid)) spawnSync('taskkill', ['/PID', String(apps.excel.pid), '/T', '/F']); }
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

// VIS-11: 'pointers' covers both the arrow and the pointer kind (src/shared/marks.ts).
test('clearOverlay("pointers") also removes the pointer kind', async () => {
  await inApp((t) => t.paint({ drawings: [{ id: 'pp', kind: 'pointer', at: [400, 400] }] }));
  await vi.waitFor(async () => expect(await ov.evaluate(() => document.querySelectorAll('.mark.pointer').length)).toBe(1));
  await panel.evaluate(() => (window as any).slip.call('clearOverlay', 'pointers')); await sleep(300);
  expect(await ov.evaluate(() => document.querySelectorAll('.mark.pointer').length)).toBe(0);
});


// ---------------------------------------------------------------- VIS: every kind, colours, explanation, clearing
const kinds = () => ov.evaluate(() => { const q = (s: string) => document.querySelectorAll(s).length; return { box: q('.mark.box'), circle: q('.mark.circle'), line: q('svg.lines polyline'), arrow: q('.mark.spot'), pointer: q('.mark.pointer'), label: q('.overlay > .mark.tag'), step: q('.mark.badge') }; });
/** The kinds on screen, counted the way main.ts's clearOverlay groups them. */
const groups = (k: Awaited<ReturnType<typeof kinds>>) => ({ drawings: k.box + k.circle + k.line, pointers: k.arrow + k.pointer, notes: k.label + k.step });
let textArea: UiElement;
function allKinds(): any[] {
  const [x, y, w, h] = textArea.rect, cx = Math.round(x + w / 2), cy = Math.round(y + h / 2);
  return [
    { id: 'k-box', kind: 'box', rect: file.rect, label: 'File menu' },
    { id: 'k-circle', kind: 'circle', rect: [cx - 60, cy - 40, 120, 80], label: 'Text area' },
    { id: 'k-line', kind: 'line', points: [[x + 20, y + 30], [x + 220, y + 30], [x + 220, y + 90]] },
    { id: 'k-arrow', kind: 'arrow', from: [cx + 200, cy + 120], to: [file.rect[0] + file.rect[2] / 2, file.rect[1] + file.rect[3]], label: 'Open this' },
    { id: 'k-pointer', kind: 'pointer', at: [cx, cy], label: 'Type here' },
    { id: 'k-label', kind: 'label', at: [x + 30, y + 120], label: 'A note from SPIDY' },
    { id: 'k-step', kind: 'step', at: [x + 30, y + 200], n: 2, label: 'Then save' },
  ];
}

test('VIS-01..06: every kind drawn on real Notepad at its physical position (text, drawing, annotations, circle, pointer)', async () => {
  const snap = await inApp((t, h) => t.helper.call('elements', { hwnd: h }), note.hwnd);
  textArea = snap.elements.filter((e: UiElement) => /Document|Edit/.test(e.role) && e.rect[2] > 200 && e.rect[3] > 100).sort((a: UiElement, b: UiElement) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0];
  expect(textArea).toBeTruthy();
  await inApp((t, d) => t.paint({ drawings: d }), allKinds());
  await vi.waitFor(async () => expect(await kinds()).toEqual({ box: 1, circle: 1, line: 1, arrow: 1, pointer: 1, label: 1, step: 1 }), { timeout: 5000 });
  // Overlay windows: one per display, always on top, never focusable, kept out of screen captures, covering the display.
  // Overlay windows by their page (view=overlay): a window's title is replaced by its document's <title> once loaded.
  const wins = await inApp((t, _a, e) => e.BrowserWindow.getAllWindows().filter((w: any) => /view=overlay/.test(w.webContents.getURL())).map((w: any) => ({ top: w.isAlwaysOnTop(), focusable: w.isFocusable(), visible: w.isVisible(), protected: w.isContentProtected(), bounds: w.getBounds() })));
  const disp = await inApp((_t, _a, e) => e.screen.getAllDisplays().map((d: any) => d.bounds));
  results.overlayWindows = { wins, displays: disp };
  expect(wins.length).toBe(disp.length); for (const w of wins) expect(w).toMatchObject({ top: true, focusable: false, visible: true, protected: true });
  const { origin, scale } = await inApp((t) => t.__lastOverlay), err: Record<string, number[]> = {};
  const css = (sel: string) => ov.evaluate((s) => { const el = document.querySelector(s) as HTMLElement; return el ? [parseFloat(el.style.left), parseFloat(el.style.top), parseFloat(el.style.width) || 0, parseFloat(el.style.height) || 0, el.textContent ?? ''] as const : null; }, sel);
  const P = (u: number, axis: 0 | 1) => origin[axis] + u * scale;
  // circle: inner rect = outer − 10 CSS px padding each side
  const c = (await css('.mark.circle'))!, want = allKinds()[1].rect; err.circle = [P(c[0] + 10, 0) - want[0], P(c[1] + 10, 1) - want[1], (c[2] - 20) * scale - want[2], (c[3] - 20) * scale - want[3]];
  // text note (label): its top-left is the point
  const l = (await css('.overlay > .mark.tag'))!, la = allKinds()[5].at; err.label = [P(l[0], 0) - la[0], P(l[1], 1) - la[1]]; expect(l[4]).toContain('A note from SPIDY');
  // numbered step: a 28 px badge centred on the point
  const st = (await css('.mark.badge'))!, sa = allKinds()[6].at; err.step = [P(st[0] + 14, 0) - sa[0], P(st[1] + 14, 1) - sa[1]];
  expect(await ov.evaluate(() => [document.querySelector('.mark.badge b')?.textContent, document.querySelector('.mark.badge span')?.textContent])).toEqual(['2', 'Then save']);
  // line: each polyline point
  const pts = await ov.evaluate(() => (document.querySelector('svg.lines polyline') as SVGPolylineElement).getAttribute('points')!.split(' ').map((p) => p.split(',').map(Number)));
  err.line = pts.flatMap(([px, py], j) => [P(px, 0) - allKinds()[2].points[j][0], P(py, 1) - allKinds()[2].points[j][1]]);
  // arrow: its start spot is centred on `from`; the head ends 6 CSS px short of `to`, along the curve's last direction
  const sp = (await css('.mark.spot'))!, ar = allKinds()[3]; err.arrowFrom = [P(sp[0] + 12, 0) - ar.from[0], P(sp[1] + 12, 1) - ar.from[1]];
  const end = await ov.evaluate(() => { const d = document.querySelector('.ink .draw')!.getAttribute('d')!.split(/[ MQ]+/).filter(Boolean).map(Number); return [d[d.length - 2], d[d.length - 1]]; });
  const tipGap = Math.hypot(P(end[0], 0) - ar.to[0], P(end[1], 1) - ar.to[1]); results.arrowTipGapPx = +tipGap.toFixed(2); expect(Math.abs(tipGap - 6 * scale)).toBeLessThanOrEqual(2);
  // pointer: tip (left+4, top+2 CSS px) on its point
  const pt = (await css('.mark.pointer'))!, pa = allKinds()[4].at; err.pointer = [P(pt[0] + 4, 0) - pa[0], P(pt[1] + 2, 1) - pa[1]];
  // labels under drawings (the explanation text next to a mark)
  expect(await ov.evaluate(() => [...document.querySelectorAll('.tag')].map((t) => (t.textContent ?? '').replace(/×$/, '')))).toEqual(expect.arrayContaining(['File menu', 'Text area', 'Open this', 'Type here', 'A note from SPIDY']));
  results.kindsErrPx = Object.fromEntries(Object.entries(err).map(([k, v]) => [k, v.map((x) => +x.toFixed(2))]));
  for (const v of Object.values(err)) for (const x of v) expect(Math.abs(x)).toBeLessThanOrEqual(2);
}, 30_000);

test('VIS-01: the overlay is not in SPIDY\'s own screen captures (content protection), while an unprotected window is', async () => {
  const magenta = { textColor: '#ff00ff', background: '#ff00ff', color: '#ff00ff' }, [x, y] = textArea.rect;
  await inApp((t, a) => t.paint({ drawings: Array.from({ length: 6 }, (_, i) => ({ id: `m${i}`, kind: 'label', at: [a.x + 20, a.y + 20 + i * 40], label: 'MMMMMMMMMMMMMMMMMMMMMMMM', ...a.magenta })) }), { x, y, magenta });
  await vi.waitFor(async () => expect((await kinds()).label).toBe(6)); await sleep(700);
  const count = () => inApp(async (t, _a, e) => { await t.live.observe({ image: true, appHwnd: null }); const g = await t.live.observerSource().still([]); const b = e.nativeImage.createFromDataURL(`data:image/jpeg;base64,${g.jpeg}`).toBitmap(); let n = 0; for (let i = 0; i < b.length; i += 4) if (b[i + 2] > 200 && b[i + 1] < 70 && b[i] > 200) n++; return n; });
  const withOverlay = await count();
  // Positive control: an ordinary magenta window of ANOTHER process, topmost, over the same place does show up in the
  // capture. (An Electron window of SPIDY's own process did not show up either, which proves nothing about protection.)
  const form = spawn('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.FormBorderStyle = 'None'; $f.BackColor = 'Magenta'; $f.TopMost = $true; $f.ShowInTaskbar = $false; $f.StartPosition = 'Manual'; $f.Location = New-Object Drawing.Point(${Math.round(x)}, ${Math.round(y)}); $f.Size = New-Object Drawing.Size(300, 200); $t = New-Object Windows.Forms.Timer; $t.Interval = 8000; $t.Add_Tick({ $f.Close() }); $t.Start(); [void]$f.ShowDialog()`], { stdio: 'ignore' });
  let control = 0;
  try {
    await sleep(2500); control = await count();
    if (process.env.SPIDY_DEBUG_DIR) { const g = await inApp(async (t) => (await t.live.observerSource().still([])).jpeg); writeFileSync(join(process.env.SPIDY_DEBUG_DIR, 'vis01-control.jpg'), Buffer.from(g, 'base64')); }
  } finally { form.kill(); }
  await inApp((t) => t.paint({ drawings: [] }));
  results.contentProtection = { magentaPixelsWithOverlayLabels: withOverlay, magentaPixelsWithUnprotectedWindow: control };
  expect(control).toBeGreaterThan(1000); expect(withOverlay).toBeLessThan(50);
}, 40_000);

test('VIS-08/09: text and background colours from Settings, and per-drawing colours, reach the rendered pixels', async () => {
  await inApp((t) => t.api.updateSettings({ overlay: { ...t.store.settings.overlay, text: '#ff0000', background: '#000080', accent: '#00ff00' } }));
  await inApp((t, d) => t.paint({ drawings: [...d, { id: 'own', kind: 'label', at: [d[0].rect[0], d[0].rect[1] + 300], label: 'Own colours', textColor: '#ffff00', background: '#004000' }] }), allKinds());
  await vi.waitFor(async () => expect((await kinds()).label).toBe(2));
  const got = await ov.evaluate(() => { const cs = (s: string) => { const el = [...document.querySelectorAll<HTMLElement>(s)]; return el.map((e) => ({ t: e.textContent, color: getComputedStyle(e).color, bg: getComputedStyle(e).backgroundColor, border: getComputedStyle(e).borderTopColor })); }; return { tags: cs('.tag'), box: cs('.mark.box')[0] }; });
  results.colours = got;
  const note1 = got.tags.find((x) => x.t?.startsWith('A note'))!, own = got.tags.find((x) => x.t?.startsWith('Own'))!;
  expect(note1).toMatchObject({ color: 'rgb(255, 0, 0)', bg: 'rgb(0, 0, 128)' });
  expect(own).toMatchObject({ color: 'rgb(255, 255, 0)', bg: 'rgb(0, 64, 0)' });
  expect(got.box.border).toBe('rgb(0, 255, 0)');
  // The rendered pixels (the overlay window's own compositor output; it is content-protected, so a desktop capture would
  // not show it by design): sample inside each note's background and on the box's border.
  const where = await ov.evaluate(() => { const r = (el: Element | null | undefined) => { const b = el!.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }; const tags = [...document.querySelectorAll('.tag')]; return { note: r(tags.find((x) => x.textContent?.startsWith('A note'))), own: r(tags.find((x) => x.textContent?.startsWith('Own'))), box: r(document.querySelector('.mark.box')), dpr: devicePixelRatio }; });
  await sleep(700); // let the entry animations finish
  const png = (await ov.screenshot()).toString('base64');
  const px = await inApp((_t, a, e) => { const img = e.nativeImage.createFromBuffer(Buffer.from(a.png, 'base64')), { width } = img.getSize(), bm = img.toBitmap(), k = a.where.dpr; const at = (x: number, y: number) => { const i = (Math.round(y * k) * width + Math.round(x * k)) * 4; return [bm[i + 2], bm[i + 1], bm[i]]; }; const [nx, ny, , nh] = a.where.note, [ox, oy, , oh] = a.where.own, [bx, by, , bh] = a.where.box; const border = [0.25, 0.4, 0.5, 0.6, 0.75].flatMap((f) => [-1, 0, 1, 2, 3, 4, 5, 6].map((d) => at(bx + d, by + bh * f))).sort((p, q) => (q[1] - q[0] - q[2]) - (p[1] - p[0] - p[2]))[0]; return { noteBg: at(nx + 6, ny + nh / 2), ownBg: at(ox + 6, oy + oh / 2), boxBorder: border }; }, { png, where });
  results.renderedPixels = px;
  const near = (got: number[], want: number[]) => got.every((v, i) => Math.abs(v - want[i]) <= 16);
  expect(near(px.noteBg, [0, 0, 128]), `note background ${px.noteBg}`).toBe(true);
  expect(near(px.ownBg, [0, 64, 0]), `own background ${px.ownBg}`).toBe(true);
  expect(near(px.boxBorder, [0, 255, 0]), `box border ${px.boxBorder}`).toBe(true);
}, 30_000);

test('VIS-10/11/12: the panel shows Clear drawings / pointers / notes only for what is on screen; each clears its kind and leaves the others', async () => {
  // main.ts publishes the counts itself on every paint (no help from the test).
  const wired = await inApp((t) => t.state.marks !== undefined); results.panelMarksWiredInMain = wired; expect(wired).toBe(true);
  const sync = async () => {};
  await inApp((t) => t.showPanel()); await inApp((t, d) => t.paint({ drawings: d }), allKinds()); await sync();
  await vi.waitFor(async () => expect(await kinds()).toEqual({ box: 1, circle: 1, line: 1, arrow: 1, pointer: 1, label: 1, step: 1 }));
  const bar = panel.getByRole('toolbar', { name: 'Clear what SPIDY drew on the screen' }), btn = (n: string) => bar.getByRole('button', { name: new RegExp(`^${n}`) });
  await vi.waitFor(async () => expect(await bar.getByRole('button').allTextContents()).toEqual(['Clear drawings', 'Clear pointers', 'Clear notes', 'Clear all']), { timeout: 5000 });
  expect(await btn('Clear drawings').getAttribute('aria-label')).toBe('Clear drawings (3 drawings)');
  const steps: unknown[] = [];
  await btn('Clear drawings').click(); await sync();
  await vi.waitFor(async () => expect(groups(await kinds())).toEqual({ drawings: 0, pointers: 2, notes: 2 })); steps.push({ after: 'drawings', ...(await kinds()) });
  await vi.waitFor(async () => expect(await bar.getByRole('button').allTextContents()).toEqual(['Clear pointers', 'Clear notes', 'Clear all']));
  // Keyboard: focus the first button, arrow to "Clear notes", press Enter.
  await btn('Clear pointers').focus(); await panel.keyboard.press('ArrowRight'); expect(await panel.evaluate(() => document.activeElement?.textContent)).toBe('Clear notes');
  await panel.keyboard.press('Enter'); await sync();
  await vi.waitFor(async () => expect(groups(await kinds())).toEqual({ drawings: 0, pointers: 2, notes: 0 })); steps.push({ after: 'notes (keyboard)', ...(await kinds()) });
  await vi.waitFor(async () => expect(await bar.getByRole('button').allTextContents()).toEqual(['Clear pointers', 'Clear all']));
  await btn('Clear pointers').click(); await sync();
  await vi.waitFor(async () => expect(groups(await kinds())).toEqual({ drawings: 0, pointers: 0, notes: 0 })); steps.push({ after: 'pointers', ...(await kinds()) });
  await vi.waitFor(async () => expect(await bar.count()).toBe(0));
  // Pointers then drawings, in the other order: each clear still leaves the other kinds.
  await inApp((t, d) => t.paint({ drawings: d }), allKinds()); await sync();
  await btn('Clear pointers').click(); await sync(); await vi.waitFor(async () => expect(groups(await kinds())).toEqual({ drawings: 3, pointers: 0, notes: 2 }));
  await btn('Clear all').click(); await sync(); await vi.waitFor(async () => expect(groups(await kinds())).toEqual({ drawings: 0, pointers: 0, notes: 0 }));
  results.panelClears = steps;
  // The agent forgets what the person cleared: its next drawing must not paint the cleared marks back.
  const agentKept = await inApp(async (t, d) => { t.agent.drawn = d; t.paint({ drawings: d }); await t.api.clearOverlay('pointers'); return t.agent.drawn.map((x: any) => x.kind); }, allKinds());
  results.agentAfterPanelClear = agentKept; expect(agentKept.sort()).toEqual(['box', 'circle', 'label', 'line', 'step']);
  await inApp(async (t) => { await t.api.clearOverlay('all'); t.agent.drawn = []; }); await inApp((t) => t.api.hidePanel?.());
}, 40_000);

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

// ---------------------------------------------------------------- real apps: Explorer, Chrome (YouTube), Excel
const apps: Record<string, WindowInfo> = {}; let excelOurs = false;
const focus = (h: number) => inApp((t, x) => t.helper.act('focusWindow', t.helper.epoch, { hwnd: x }), h);
const winNow = async (h: number) => (await mover.call<WindowInfo[]>('windows')).find((w) => w.hwnd === h)!;
const EXCEL = (() => { const r = spawnSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\excel.exe', '/ve'], { encoding: 'utf8' }); const reg = /REG_SZ\s+(.+\.exe)/i.exec(r.stdout ?? '')?.[1]?.trim(); return [reg, 'C:/Program Files/Microsoft Office/root/Office16/EXCEL.EXE', 'C:/Program Files/Microsoft Office/Office16/EXCEL.EXE'].find((p) => !!p && existsSync(p)); })();
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => existsSync(p));

const YT = 'https://www.youtube.com/@YouTube/videos';
test('opens File Explorer, Chrome on a YouTube channel\'s videos, and Excel with a sheet', async () => {
  let before = new Set((await mover.call<WindowInfo[]>('windows')).map((w) => w.hwnd));
  spawn('explorer.exe', ['C:\\Windows'], { detached: true, stdio: 'ignore' }).unref();
  apps.explorer = await newWindow(before, /^explorer$/i); opened.push(apps.explorer.hwnd);
  before = new Set((await mover.call<WindowInfo[]>('windows')).map((w) => w.hwnd));
  expect(CHROME, 'Chrome is installed').toBeTruthy();
  spawn(CHROME!, [`--user-data-dir=${mkdtempSync(join(tmpdir(), 'spidy-ov-chrome-'))}`, '--no-first-run', '--no-default-browser-check', '--new-window', YT], { detached: true, stdio: 'ignore' }).unref();
  apps.chrome = await newWindow(before, /^chrome$/i); opened.push(apps.chrome.hwnd);
  // Ready means the page itself: the address bar holds the address and the page's own controls are exposed (not the title
  // alone, which a consent or error page can also carry).
  let page: ReturnType<typeof browserPage> & { title?: string } = { ok: false, state: 'loading', address: '', content: 0 };
  try {
    await vi.waitFor(async () => {
      const w = await winNow(apps.chrome.hwnd), els = (await mover.call<{ elements: UiElement[] }>('elements', { hwnd: w.hwnd })).elements;
      page = { ...browserPage(w, els, YT, 5), title: w.title }; if (!page.ok || !/YouTube/.test(w.title)) throw new Error(page.state);
    }, { timeout: 60_000, interval: 1000 });
  } finally { results.chromePage = page; }
  if (EXCEL) {
    const csv = join(profile, 'spidy-sheet.csv'); writeFileSync(csv, ['Item,Qty,Price', ...Array.from({ length: 120 }, (_, i) => `Row ${i + 1},${i % 7},${(i * 3.5).toFixed(2)}`)].join('\r\n'));
    before = new Set((await mover.call<WindowInfo[]>('windows')).map((w) => w.hwnd));
    const excelBefore = new Set((await mover.call<WindowInfo[]>('windows')).filter((w) => /excel/i.test(w.process)).map((w) => w.pid));
    spawn(EXCEL, [csv], { detached: true, stdio: 'ignore' }).unref();
    apps.excel = await newWindow(before, /^excel$/i, 40_000); opened.push(apps.excel.hwnd); excelOurs = !excelBefore.has(apps.excel.pid);
    // The activation wizard (unlicensed Office here) is closed while the sheet loads, as its X does: shared with supported-applications.
    const wizard = closeActivationWizard(() => mover.call<WindowInfo[]>('windows'), (hwnd) => mover.call('test.closeWindow', { hwnd }), apps.excel.pid, 30_000);
    try {
      await vi.waitFor(async () => {
        const all = (await mover.call<WindowInfo[]>('windows')).filter((w) => w.pid === apps.excel.pid && !/NUIDialog/.test(w.className));
        const sheet = all.find((w) => /spidy-sheet/i.test(w.title)); if (!sheet) throw new Error('loading'); apps.excel = sheet;
      }, { timeout: 45_000, interval: 500 });
    } catch (e) { results.excelWindows = (await mover.call<WindowInfo[]>('windows')).filter((w) => /excel/i.test(w.process)).map((w) => `${w.pid} ${w.className} "${w.title}" ${w.rect}`); throw e; }
    finally { results.activationWizard = await wizard; }
  }
  results.apps = Object.fromEntries(Object.entries(apps).map(([k, w]) => [k, { process: w.process, title: w.title }])); results.excelInstalled = !!EXCEL;
  // Lay them out so each is visible and none covers SPIDY's test window positions.
  { const ew = (await winNow(apps.explorer.hwnd)).rect[2]; await mover.call('test.moveWindow', { hwnd: apps.explorer.hwnd, x: Math.max(0, Math.min(900, 1900 - ew)), y: 120 }); } // its search box (top right) stays on screen
  await mover.call('test.moveWindow', { hwnd: apps.chrome.hwnd, x: 60, y: 60 });
  if (apps.excel) await mover.call('test.moveWindow', { hwnd: apps.excel.hwnd, x: 300, y: 200 });
  await sleep(2500);
}, 120_000);

test('SCR-04: UI element recognition on Notepad, File Explorer, Chrome/YouTube and Excel (UI Automation)', async () => {
  const out: Record<string, unknown> = {};
  const want: Record<string, RegExp[]> = {
    notepad: [/^MenuItem "File"$/, /^MenuItem "Edit"$/, /^MenuItem "View"$/],
    explorer: [/"(Search|Search Windows)"|Search/i, /Address|Windows/],
    chrome: [/^(Edit|ComboBox) ".*(Search|Address).*"/i, /"Videos"/],
    excel: [/"Name Box"|Name Box/, /"File Tab"|"File"/],
  };
  for (const [name, w] of Object.entries({ notepad: note, ...apps })) {
    await focus(w.hwnd); await sleep(name === 'chrome' ? 1500 : 600);
    const t0 = performance.now(); let s = await inApp((t, h) => t.helper.call('elements', { hwnd: h }), w.hwnd);
    // A page that is still loading (or an app still drawing) is read again, for up to ~10 s, until the expected controls are there.
    for (let i = 0; i < 20 && (s.elements.length < 3 || !want[name].every((re) => s.elements.some((e: UiElement) => re.test(`${e.role} "${e.name}"`)))); i++) { await sleep(500); s = await inApp((t, h) => t.helper.call('elements', { hwnd: h }), w.hwnd); }
    const ms = Math.round(performance.now() - t0), lines = s.elements.map((e: UiElement) => `${e.role} "${e.name}"`), roles: Record<string, number> = {};
    for (const e of s.elements as UiElement[]) roles[e.role] = (roles[e.role] ?? 0) + 1;
    const found = want[name].map((re) => lines.find((l: string) => re.test(l)) ?? null);
    out[name] = { ms, elements: s.elements.length, truncated: s.truncated, timedOut: !!s.timedOut, secure: s.secure.length, roles, found, insideWindow: (s.elements as UiElement[]).filter((e) => e.rect[2] > 0).every((e) => e.rect[0] >= w.rect[0] - 20 && e.rect[1] >= w.rect[1] - 20) };
    if (name === 'chrome') out.youtubeVideos = (s.elements as UiElement[]).filter((e) => e.role === 'Hyperlink' && e.name.length > 15).slice(0, 5).map((e) => e.name);
    expect(s.elements.length, name).toBeGreaterThan(5); for (const f of found) expect(f, `${name}: ${JSON.stringify(found)}`).not.toBeNull();
  }
  results.uiaRecognition = out;
}, 90_000);

test('VIS-05/06 on File Explorer and Chrome: circle, arrow and pointer on UIA targets, within 2 px', async () => {
  const pick = async (w: WindowInfo, re: RegExp) => { await focus(w.hwnd); await sleep(500); const s = await inApp((t, h) => t.helper.call('elements', { hwnd: h }), w.hwnd); return (s.elements as UiElement[]).find((e) => re.test(`${e.role} "${e.name}"`) && e.rect[2] > 8 && e.rect[3] > 8)!; };
  const ex = await pick(await winNow(apps.explorer.hwnd), /Search/i), ch = await pick(await winNow(apps.chrome.hwnd), /^(Edit|ComboBox) ".*Search/i);
  expect(ex).toBeTruthy(); expect(ch).toBeTruthy();
  const cen = (r: Rect) => [r[0] + r[2] / 2, r[1] + r[3] / 2];
  await inApp((t, a) => t.live.overlay({ drawings: [{ id: 'c', kind: 'circle', rect: a.ex.rect, el: a.ex.id, label: 'Search here' }, { id: 'p', kind: 'pointer', at: a.pc, el: a.ch.id, label: 'YouTube search' }, { id: 'a', kind: 'arrow', from: [a.pc[0] + 150, a.pc[1] + 200], to: a.pc }] }), { ex, ch, pc: cen(ch.rect) });
  results.vis0506Targets = { explorer: ex && `${ex.role} "${ex.name}" ${ex.rect}`, chrome: ch && `${ch.role} "${ch.name}" ${ch.rect}`, overlay: await inApp((t) => t.__lastOverlay), drawingsInMain: await inApp((t) => t.live.drawingsNow().map((d: any) => ({ kind: d.kind, rect: d.rect, at: d.at, to: d.to }))) };
  try { await vi.waitFor(async () => expect((await kinds())).toMatchObject({ circle: 1, pointer: 1, arrow: 1 }), { timeout: 5000 }); }
  catch (e) { results.vis0506Dump = { kinds: await kinds(), html: await ov.evaluate(() => document.body.innerHTML.slice(0, 1500)), url: ov.url(), pages: app.windows().map((w) => w.url()), overlayWins: await inApp((_t, _a, el) => el.BrowserWindow.getAllWindows().filter((w: any) => /view=overlay/.test(w.webContents.getURL())).map((w: any) => ({ id: w.id, visible: w.isVisible(), bounds: w.getBounds() }))) }; throw e; }
  const { scale } = await inApp((t) => t.__lastOverlay), c = (await drawnRect('.mark.circle'))!, p = (await drawnRect('.mark.pointer'))!, pad = 10 * scale;
  const errC = [c[0] + pad - ex.rect[0], c[1] + pad - ex.rect[1], c[2] - 2 * pad - ex.rect[2], c[3] - 2 * pad - ex.rect[3]].map((v) => +v.toFixed(2));
  const errP = [p[0] + 4 * scale - cen(ch.rect)[0], p[1] + 2 * scale - cen(ch.rect)[1]].map((v) => +v.toFixed(2));
  results.explorerChromeMarks = { explorerTarget: `${ex.role} "${ex.name}" ${ex.rect}`, chromeTarget: `${ch.role} "${ch.name}" ${ch.rect}`, circleErr: errC, pointerTipErr: errP };
  for (const v of [...errC, ...errP]) expect(Math.abs(v)).toBeLessThanOrEqual(2);
  await inApp((t) => t.live.overlay({ drawings: [] }));
}, 30_000);

// ---------------------------------------------------------------- SCR: the wired observer on real windows
test('SCR-01/05/06/08: the observer sees a window move, a page scroll and app switches, in order, with true timestamps', async () => {
  const o = await inApp((t) => !!t.agent.observer); expect(o).toBe(true);
  await focus(note.hwnd); await sleep(300);
  await inApp(async (t) => { await t.live.observe({ image: true, appHwnd: null }); t.agent.observer.reset(); t.agent.observer.setMode('acting'); });
  await sleep(1500);
  const marks: { what: string; at: number }[] = [], mark = (what: string) => marks.push({ what, at: Date.now() });
  // 1. move Notepad
  mark('move notepad'); await mover.call('test.moveWindow', { hwnd: note.hwnd, x: 520, y: 330 }); await sleep(1600);
  // 2. switch to Chrome, scroll the YouTube page (real wheel input)
  mark('switch chrome'); await focus(apps.chrome.hwnd); await sleep(1600);
  const cw = await winNow(apps.chrome.hwnd); mark('scroll chrome');
  // The test measures for itself how much the screen changed, so a scroll that moved nothing visible is told apart from an
  // observer that missed a visible change.
  const sigNow = () => inApp(async (t) => Array.from(await t.live.observerSource().peek()) as number[]);
  const sig0 = await sigNow();
  results.scrollAct = await inApp((t, a) => t.helper.act('scroll', t.helper.epoch, { x: a.x, y: a.y, dy: 720, bound: a.h }).then((r: unknown) => ({ ok: true, r }), (e: Error) => ({ ok: false, e: e.message })), { x: cw.rect[0] + Math.round(cw.rect[2] / 2), y: cw.rect[1] + Math.round(cw.rect[3] * 0.6), h: cw.hwnd });
  await sleep(2000); const sig1 = await sigNow();
  results.scrollScreenDiff = +difference(sig0, sig1).toFixed(4); // the observer's own measure; it keeps a change above 0.02
  // 3. switch to Explorer, then Excel (if installed)
  mark('switch explorer'); await focus(apps.explorer.hwnd); await sleep(1600);
  if (apps.excel) { mark('switch excel'); await focus(apps.excel.hwnd); await sleep(2200); }
  // 4. one real action wrapped as the orchestrator does: before, act, settle, after
  mark('action focus notepad'); await inApp(async (t, h) => { const ob = t.agent.observer; await ob.beginAction('act-1', 'Focus Notepad'); await t.helper.act('focusWindow', t.helper.epoch, { hwnd: h }); const sig = (await t.live.observerSource().peek()); await t.live.settle(Array.from(sig), 1200); await ob.endAction('act-1', 'acting'); }, note.hwnd);
  await sleep(1200);
  const r = await inApp((t) => { const ob = t.agent.observer; const l = ob.list().map((f: any) => ({ seq: f.seq, at: f.at, phase: f.phase, title: f.title, diff: +f.diff.toFixed(3), pic: !!f.jpeg, w: f.width, h: f.height, uia: f.uia ? { count: f.uia.count, added: f.uia.added.length } : null, action: f.action })); return { frames: l, timeline: ob.timeline(60), recent: ob.recentChanged(6).map((f: any) => ({ seq: f.seq, at: f.at, ageMs: f.ageMs, title: f.title })), stats: ob.stats(), around: (({ before, after }: any) => ({ before: before && { seq: before.seq, title: before.title }, after: after && { seq: after.seq, title: after.title, diff: after.diff } }))(ob.around('act-1')) }; });
  results.observerDiag = await inApp((t) => ({ stats: t.agent.observer.stats(), events: t.agent.observer.timeline(40) }));
  await inApp((t) => t.agent.observer.setMode('idle'));
  results.observer = { marks: marks.map((m) => ({ ...m, rel: m.at - marks[0].at })), ...r, frames: r.frames.map((f: any) => ({ ...f, rel: f.at - marks[0].at })) };
  // ordering and time
  for (let i = 1; i < r.frames.length; i++) { expect(r.frames[i].seq).toBeGreaterThan(r.frames[i - 1].seq); expect(r.frames[i].at).toBeGreaterThanOrEqual(r.frames[i - 1].at); }
  for (const f of r.frames) expect(Math.abs(f.at - Date.now())).toBeLessThan(60_000);
  const ages = r.timeline.map((l: string) => parseFloat(l.slice(2))); for (let i = 1; i < ages.length; i++) expect(ages[i]).toBeLessThanOrEqual(ages[i - 1]);
  // each change appears after it happened, as a kept 'change' frame, within 1.5 s
  const after = (m: string, test: (f: any) => boolean) => { const at = marks.find((x) => x.what === m)!.at; return r.frames.find((f: any) => f.at >= at && f.at - at < 1500 && test(f)); };
  const seen = { move: after('move notepad', (f) => f.phase === 'change' && /Notepad/i.test(f.title)), chrome: after('switch chrome', (f) => /YouTube|Chrome/.test(f.title)), scroll: after('scroll chrome', (f) => f.phase === 'change' && /YouTube|Chrome/.test(f.title)), explorer: after('switch explorer', (f) => /Windows|Explorer/i.test(f.title)), ...(apps.excel ? { excel: after('switch excel', (f) => /Excel|spidy-sheet/i.test(f.title)) } : {}) };
  results.observerSeen = Object.fromEntries(Object.entries(seen).map(([k, f]) => [k, f ? { seq: (f as any).seq, latencyMs: (f as any).at - marks.find((x) => x.what.includes(k === 'move' ? 'move' : k))!.at } : null]));
  for (const [k, f] of Object.entries(seen)) expect(f, k).toBeTruthy();
  // timeline names the apps in the order they came to the front
  const fronts = r.timeline.filter((l: string) => /window in front/.test(l)).join('\n');
  expect(fronts.search(/YouTube|Chrome/)).toBeLessThan(fronts.search(/"Windows"|Explorer/)); if (apps.excel) expect(fronts.search(/"Windows"|Explorer/)).toBeLessThan(fronts.search(/Excel|spidy-sheet/i));
  expect(r.around.before).toBeTruthy(); expect(r.around.after).toBeTruthy(); expect(r.around.after.seq).toBeGreaterThan(r.around.before.seq); expect(r.around.after.title).toMatch(/Notepad/);
  // the recent sequence for the video path is ordered and timestamped
  for (let i = 1; i < r.recent.length; i++) expect(r.recent[i].at).toBeGreaterThanOrEqual(r.recent[i - 1].at);
}, 120_000);

// The pre-capture mask on a window switch comes from the quick password search (helper `passwords`), not the full read.
// Live: a window with a password field comes to the front while the observer is acting; its frame is kept within 1.5 s and
// the password field is black in the picture, while a plain text field beside it is not. Plus the search's own cost.
test('SCR-01 mask: a password field is masked in the frame kept for a window switch; quick password search vs full read', async () => {
  const fxDir = mkdtempSync(join(tmpdir(), 'spidy-ov-mask-')), before = new Set((await mover.call<WindowInfo[]>('windows')).map((w) => w.hwnd));
  const fx = spawn(resolve('resources/bin/spidy-fixture.exe'), [join(fxDir, 'state.json'), 'SPIDY mask window'], { stdio: 'ignore' });
  try {
    const fw = await vi.waitFor(async () => { const w = (await mover.call<WindowInfo[]>('windows')).find((x) => x.title === 'SPIDY mask window' && !before.has(x.hwnd)); if (!w) throw new Error('not yet'); return w; }, { timeout: 10_000 });
    await mover.call('test.moveWindow', { hwnd: fw.hwnd, x: 700, y: 200 });
    const els = await vi.waitFor(async () => { const e = (await mover.call<{ elements: UiElement[] }>('elements', { hwnd: fw.hwnd })).elements; if (!e.some((x) => x.password)) throw new Error('not yet'); return e; }, { timeout: 10_000 });
    const pw = els.find((e) => e.password)!, plain = els.find((e) => e.role === 'Edit' && !e.password && e.rect[2] > 40)!;
    // Cost of the quick search against the full read, on the windows of this suite.
    const cost: Record<string, unknown> = {};
    for (const [name, hwnd] of Object.entries({ explorer: apps.explorer?.hwnd, chrome: apps.chrome?.hwnd, excel: apps.excel?.hwnd, notepad: note.hwnd, passwordWindow: fw.hwnd })) {
      if (!hwnd) continue; await focus(hwnd); await sleep(400);
      const r = await inApp(async (t, h) => { const q: number[] = [], f: number[] = []; let found = 0;
        for (let i = 0; i < 6; i++) { let t0 = performance.now(); const p = await t.helper.call('passwords', { hwnd: h }); q.push(performance.now() - t0); found = p.secure.length;
          t0 = performance.now(); await t.helper.call('elements', { hwnd: h }); f.push(performance.now() - t0); }
        const med = (a: number[]) => Math.round([...a].sort((x, y) => x - y)[a.length >> 1]); return { passwordsMs: med(q), passwordsMax: Math.round(Math.max(...q)), fullReadMs: med(f), fullReadMax: Math.round(Math.max(...f)), passwordFields: found }; }, hwnd);
      cost[name] = r;
    }
    results.maskCost = cost;
    // The switch, watched by the wired observer.
    await focus(note.hwnd); await sleep(400);
    await inApp(async (t) => { await t.live.observe({ image: true, appHwnd: null }); t.agent.observer.reset(); t.agent.observer.setMode('acting'); });
    await sleep(1500); const at = Date.now(); await focus(fw.hwnd); await sleep(2500);
    const r = await inApp((t, a) => { const f = t.agent.observer.list().find((x: any) => x.hwnd === a.h && x.at >= a.at && x.jpeg); const st = t.agent.observer.stats(); t.agent.observer.setMode('idle');
      if (!f) return { found: false, maskMs: st.maskMs, stats: st, frames: t.agent.observer.list().filter((x: any) => x.at >= a.at - 500).map((x: any) => ({ rel: x.at - a.at, hwnd: x.hwnd, title: x.title, phase: x.phase, pic: !!x.jpeg, diff: x.diff })) };
      return { found: true, latencyMs: f.at - a.at, jpeg: f.jpeg, width: f.width, height: f.height, maskMs: st.maskMs }; }, { h: fw.hwnd, at });
    const mean = await inApp((_t, a, e) => { if (!a.jpeg) return null; const im = e.nativeImage.createFromDataURL(`data:image/jpeg;base64,${a.jpeg}`), { width: W, height: H } = im.getSize(), px = im.toBitmap();
      const sx = W / a.screenW, sy = H / a.screenH, avg = ([x, y, w, h]: number[]) => { let s = 0, n = 0; for (let j = Math.ceil((y + 4) * sy); j < Math.floor((y + h - 4) * sy); j++) for (let i = Math.ceil((x + 4) * sx); i < Math.floor((x + w - 4) * sx); i++) { const k = (j * W + i) * 4; s += (px[k] + px[k + 1] + px[k + 2]) / 3; n++; } return n ? Math.round(s / n) : null; };
      return { password: avg(a.pw), plain: avg(a.plain) }; }, { jpeg: r.jpeg, pw: pw.rect, plain: plain.rect, screenW: (results.monitors as any)[0].rect[2], screenH: (results.monitors as any)[0].rect[3] });
    results.switchMask = { debug: r.found ? undefined : { stats: (r as any).stats, frames: (r as any).frames, fixture: fw.hwnd }, found: r.found, latencyMs: r.latencyMs, frame: [r.width, r.height], passwordRect: pw.rect, plainRect: plain.rect, meanBrightness: mean, observerMaskMs: r.maskMs };
    expect(r.found, 'a frame of the password window was kept').toBe(true);
    expect(r.latencyMs).toBeLessThan(1500);
    expect(mean!.password, 'the password field is blacked out').toBeLessThan(25);
    expect(mean!.plain, 'a plain field beside it is not').toBeGreaterThan(120);
  } finally { fx.kill(); }
}, 120_000);

test('SCR-02 inputs: observer capture rate (acting 4 Hz, waiting 1 Hz) and frame-ring memory with real frames', async () => {
  await focus(apps.chrome.hwnd); await sleep(400);
  await inApp(async (t) => { await t.live.observe({ image: true, appHwnd: null }); t.agent.observer.setMode('idle'); t.agent.observer.reset(); t.agent.observer.setMode('acting'); });
  // keep the screen changing: scroll Chrome every 1.5 s, so frames are kept as on a real task
  const cw = await winNow(apps.chrome.hwnd);
  for (let i = 0; i < 6; i++) { await inApp((t, a) => t.helper.act('scroll', t.helper.epoch, { x: a.x, y: a.y, dy: a.dy, bound: a.h }), { x: cw.rect[0] + Math.round(cw.rect[2] / 2), y: cw.rect[1] + Math.round(cw.rect[3] * 0.6), h: cw.hwnd, dy: i % 2 ? -360 : 360 }); await sleep(1500); }
  const acting = await inApp((t) => t.agent.observer.stats());
  await inApp((t) => { t.agent.observer.setMode('idle'); t.agent.observer.setMode('waiting'); }); await sleep(6000);
  const waiting = await inApp((t) => t.agent.observer.stats());
  // Fill the ring to its cap with real frames (24) and measure what it holds.
  // A second observer of the same class on the same live stream, driven by hand, so the app's own observer is untouched.
  const ring = await inApp(async (t) => { await t.live.observe({ image: true, appHwnd: null }); const Obs = t.agent.observer.constructor, o = new Obs(t.live.observerSource(), { manual: true }); for (let i = 0; i < 26; i++) await o.beginAction(`r${i}`, `ring ${i}`); const l = o.list(), m = o.memoryBytes(); o.dispose(); return { ...m, withPicture: l.filter((f: any) => f.jpeg).length, jpegAvg: Math.round(l.reduce((a: number, f: any) => a + (f.jpeg?.length ?? 0), 0) / Math.max(1, l.length)) }; });
  await inApp((t) => t.agent.observer.setMode('idle'));
  const mem = process.memoryUsage();
  results.observerRate = { acting, waiting, ringOf24: { ...ring, MB: +(ring.bytes / 1048576).toFixed(2) }, testProcessRssMB: Math.round(mem.rss / 1048576) };
  expect(acting.peekHz).toBeGreaterThan(3); expect(waiting.peekHz).toBeGreaterThan(0.7); expect(waiting.peekHz).toBeLessThan(1.5);
  expect(ring.frames).toBe(24); expect(ring.bytes).toBeLessThan(12 * 1048576);
}, 90_000);

// VIS-07 end to end with the real local model. Needs Ollama with qwen3.5:2b and the GPU free (take gpu.lock): SPIDY_TEST_QWEN=1.
test.runIf(process.env.SPIDY_TEST_QWEN === '1')('VIS-07: Qwen3.5-2B explains Notepad\'s File menu with a mark on it and words in the panel', async () => {
  await mover.call('test.moveWindow', { hwnd: note.hwnd, x: 200, y: 150 }); await focus(note.hwnd); await sleep(600);
  const s = await inApp((t, h) => t.helper.call('elements', { hwnd: h }), note.hwnd), f = (s.elements as UiElement[]).find((e) => e.name === 'File' && /MenuItem|Button/.test(e.role))!;
  await inApp((t) => t.paint({ drawings: [] })); const t0 = Date.now();
  await inApp((t) => { void t.instruct('Show me where the File menu is in Notepad', { via: 'text' }); });
  await vi.waitFor(async () => { const r = await inApp((t) => t.state.run); if (!['done', 'failed', 'stopped'].includes(r)) throw new Error(r); }, { timeout: 300_000, interval: 1000 });
  const st = await inApp((t) => ({ run: t.state.run, answer: t.state.answer, error: t.state.error, drawings: t.live.drawingsNow(), log: (t.agent.session?.events ?? []).slice(-30).map((l: any) => `${l.kind}${l.ok === false ? " (failed)" : ""}: ${String(l.text).slice(0, 160)}`) }));
  const hit = (d: any) => { const [x, y, w, h] = f.rect, inR = (p: number[]) => p[0] >= x - 12 && p[0] <= x + w + 12 && p[1] >= y - 12 && p[1] <= y + h + 12; return d.rect ? inR([d.rect[0] + d.rect[2] / 2, d.rect[1] + d.rect[3] / 2]) : d.at ? inR(d.at) : d.to ? inR(d.to) : false; };
  results.vis07 = { ms: Date.now() - t0, target: f.rect, run: st.run, answer: st.answer, error: st.error, drawings: st.drawings, onTarget: st.drawings.filter(hit).map((d: any) => d.kind), log: st.log };
  expect(st.run).toBe('done'); expect(st.drawings.some(hit)).toBe(true); expect((st.answer || '').length).toBeGreaterThan(0);
}, 320_000);

test('displays: helper monitors vs Electron scale (DPI), and multi-monitor only if a second monitor exists', async () => {
  const mons = results.monitors as any[], disp = results.electronDisplays as any[];
  results.dpi = { monitors: mons, electron: disp, multiMonitor: mons.length > 1 ? 'tested below' : 'NOT VERIFIED: one monitor connected' };
  expect(mons.length).toBeGreaterThan(0); expect(disp.length).toBe(mons.length);
  // This laptop has one monitor. A second one would need the overlay page of that display measured like the primary's;
  // that is not written here, so a second monitor is reported, not claimed.
  if (mons.length > 1) results.dpi = { ...(results.dpi as object), multiMonitor: 'second monitor present: NOT VERIFIED by this suite' };
  const p = disp.find((d) => d.primary)!; expect(p.rect).toEqual(mons[0].rect ?? p.rect);
});
