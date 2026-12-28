import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Helper, type MonitorInfo } from '../../src/main/helper';
import { browserPage, checkWindow, chooseWindow, waitForWindow, windowDiff, type WindowQuery } from '../../src/main/windows/locate';
import type { UiElement, WindowInfo } from '../../src/shared/types';
import { requireIdle } from './idle';

/**
 * Common window detection and capture, on this laptop, across applications (src/main/windows/locate.ts with SPIDY's own
 * helper): Notepad, File Explorer, two Chrome windows of ONE process, YouTube navigation (a regression case: a page that is a
 * 404 must be reported as an error page, not as "no window"), window movement, resizing, maximize, fullscreen, minimize and
 * restore, a closed handle, and the monitors this laptop has. Chrome runs on a NEW temp profile; the owner's browser data is
 * never touched. Every window opened here is closed at the end.
 *   SPIDY_WINDOWS=1 npx vitest run tests/integration/window-capture.test.ts --no-file-parallelism
 * Evidence: test-results/window-capture.json (gitignored).
 */
const RUN = process.env.SPIDY_WINDOWS === '1';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const tmp = mkdtempSync(join(tmpdir(), 'spidy-windows-')), profile = join(tmp, 'chrome-profile');
const h = new Helper(resolve('resources/bin/spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const list = () => h.call<WindowInfo[]>('windows'), one = (hwnd: number) => h.call<WindowInfo | null>('window', { hwnd });
const report: Record<string, unknown> = { at: new Date().toISOString(), cases: {} as Record<string, unknown> };
const rec = (name: string, v: unknown) => { (report.cases as Record<string, unknown>)[name] = v; };
const opened: { hwnd: number; pid: number }[] = []; let chrome: ChildProcess | null = null, monitors: MonitorInfo[] = [];

async function find(q: WindowQuery, o: Parameters<typeof waitForWindow>[2] = {}): Promise<WindowInfo> {
  const r = await waitForWindow(list, q, { timeoutMs: 20_000, intervalMs: 250, stableMs: 400, ...o });
  if (!r.ok) throw new Error(`${r.error}: ${r.detail}; closest ${JSON.stringify(r.near)}`);
  opened.push({ hwnd: r.window.hwnd, pid: r.window.pid }); return r.window;
}
/** SetWindowPos / ShowWindow through user32, per-monitor DPI aware (as a person moving the window would). */
function win32(script: string) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class W { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); }'; [void][W]::SetProcessDPIAware(); ${script}`], { encoding: 'utf8', timeout: 20_000 });
  if (r.status !== 0) throw new Error(r.stderr);
}
const move = (hwnd: number, x: number, y: number) => win32(`[void][W]::SetWindowPos([IntPtr]${hwnd}, [IntPtr]::Zero, ${x}, ${y}, 0, 0, 0x0015)`);
const size = (hwnd: number, w: number, hh: number) => win32(`[void][W]::SetWindowPos([IntPtr]${hwnd}, [IntPtr]::Zero, 0, 0, ${w}, ${hh}, 0x0016)`);
const show = (hwnd: number, cmd: 'minimize' | 'restore' | 'maximize') => win32(`[void][W]::ShowWindow([IntPtr]${hwnd}, ${{ minimize: 6, restore: 9, maximize: 3 }[cmd]})`);
/** Waits until the helper reports the window in the wanted state. */
async function until(hwnd: number, ok: (w: WindowInfo) => boolean, ms = 5000) { const end = Date.now() + ms; let w: WindowInfo | null = null; while (Date.now() < end) { w = await one(hwnd); if (w && ok(w)) return w; await sleep(150); } throw new Error(`state not reached: ${JSON.stringify(w)}`); }

/**
 * Captures ONE window: brought to the front, re-checked (same handle, process and class; not minimized), its rectangle
 * copied from the screen, and re-checked after: the capture is refused when the window moved, changed or lost the front
 * meanwhile, or when the picture is blank (a single colour). Returns the picture's statistics.
 */
async function captureWindow(w: WindowInfo): Promise<{ ok: boolean; why: string; std: number; colours: number; rect: number[] }> {
  await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }).catch(() => {}); await sleep(400);
  const a = checkWindow(w, await one(w.hwnd)); if (!a.ok) return { ok: false, why: a.detail, std: 0, colours: 0, rect: w.rect };
  if (!a.window.foreground) return { ok: false, why: 'the window is not in front, so its rectangle shows another window', std: 0, colours: 0, rect: a.window.rect };
  const [x, y, ww, hh] = a.window.rect, ps = join(tmp, 'cap.ps1');
  writeFileSync(ps, `Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware(); $b = New-Object Drawing.Bitmap ${ww}, ${hh}; $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(${x}, ${y}, 0, 0, $b.Size)
$n=0; $s=0.0; $s2=0.0; $set=@{}; for ($i=0; $i -lt ${ww}; $i+=7) { for ($j=0; $j -lt ${hh}; $j+=7) { $c=$b.GetPixel($i,$j); $l=0.299*$c.R+0.587*$c.G+0.114*$c.B; $n++; $s+=$l; $s2+=$l*$l; $set[$c.ToArgb()]=1 } }
$m=$s/$n; "{0:F2} {1}" -f [Math]::Sqrt([Math]::Max(0,$s2/$n-$m*$m)), $set.Count; $g.Dispose(); $b.Dispose()`);
  const [std, colours] = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps], { encoding: 'utf8', timeout: 60_000 }).trim().split(/\s+/).map(Number);
  const b = checkWindow(a.window, await one(w.hwnd)), changed = b.ok ? b.changed.filter((c) => c !== 'title changed') : [];
  if (!b.ok || changed.length || !b.window.foreground) return { ok: false, why: b.ok ? `changed during the capture: ${changed.join(', ') || 'lost the front'}` : b.detail, std, colours, rect: a.window.rect };
  return { ok: std > 3 && colours > 8, why: std > 3 && colours > 8 ? 'captured' : 'the picture is blank', std, colours, rect: a.window.rect };
}
async function elements(hwnd: number) { return (await h.call<{ elements: UiElement[] }>('elements', { hwnd })).elements; }
/** `previous`: the title before this navigation; the page is judged only once the window shows another one (a new page). */
async function pageOf(w: WindowInfo, url: string, ms = 25_000, previous?: string) {
  // Chrome exposes the web content only of a window that is not hidden behind another: bring it to the front first.
  await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }).catch(() => {}); await sleep(500);
  const end = Date.now() + ms; let r = browserPage(w, [], url);
  while (Date.now() < end) { const now = await one(w.hwnd); if (now) w = now; if (previous !== undefined && w.title === previous) { await sleep(400); continue; } r = browserPage(w, await elements(w.hwnd), url); if (r.ok || r.state === 'error page') break; await sleep(700); }
  if (previous !== undefined && w.title === previous) return { ...r, ok: false, state: 'loading' as const, title: w.title };
  return { ...r, title: w.title };
}
async function typeAddress(hwnd: number, url: string) {
  await h.act('focusWindow', h.epoch, { hwnd }); await sleep(200);
  await h.act('press', h.epoch, { keys: 'ctrl+l', bound: hwnd }); await sleep(100);
  await h.act('type', h.epoch, { text: url, bound: hwnd }); await h.act('press', h.epoch, { keys: 'delete', bound: hwnd }); await h.act('press', h.epoch, { keys: 'enter', bound: hwnd });
}

beforeAll(async () => { if (!RUN) return; requireIdle(); expect((await h.start()).hooks).toBe(true); monitors = await h.monitors(); report.monitors = monitors.map((m) => ({ device: m.device, primary: m.primary, rect: m.rect, scale: m.scale })); }, 60_000);
afterAll(async () => {
  for (const o of opened) await h.call('test.closeWindow', { hwnd: o.hwnd }).catch(() => {});
  if (chrome) spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']); await sleep(800); h.stop();
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* chrome may still hold files */ }
  if (RUN) { mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/window-capture.json', JSON.stringify(report, null, 1)); }
});

describe.runIf(RUN)('common window detection and capture across applications', () => {
  test('Notepad: found by its image and a window that opened since the launch (not by title alone); captured; moved, resized, maximized, minimized and restored; closed', async () => {
    const file = join(tmp, 'spidy-window-test.txt'); writeFileSync(file, 'SPIDY window test\n'.repeat(20)); const before = (await list()).map((w) => w.hwnd);
    spawn('notepad.exe', [file], { stdio: 'ignore' });
    // Windows 11 Notepad may open the file as a tab of a Notepad window that is already open: then that window, by title.
    const w = await find({ exe: 'notepad.exe', title: /spidy-window-test/ }, { prefer: [{ newSince: before }, { titleRequired: true }], titleWaitMs: 8000 });
    expect(w.className).toMatch(/Notepad/i); expect(w.exe).toMatch(/notepad\.exe$/i);
    const cap = await captureWindow(w); expect(cap.ok, cap.why).toBe(true);
    show(w.hwnd, 'restore'); move(w.hwnd, 100, 100); const a = await until(w.hwnd, (x) => Math.abs(x.rect[0] - 100) <= 10 && !x.maximized);
    move(w.hwnd, 260, 180); const moved = await until(w.hwnd, (x) => Math.abs(x.rect[0] - 260) <= 10); expect(windowDiff(a, moved)).toContain('moved');
    size(w.hwnd, 700, 500); const resized = await until(w.hwnd, (x) => Math.abs(x.rect[2] - 700) <= 20); expect(windowDiff(moved, resized)).toContain('resized');
    show(w.hwnd, 'maximize'); const max = await until(w.hwnd, (x) => !!x.maximized); expect(windowDiff(resized, max)).toContain('maximized');
    show(w.hwnd, 'minimize'); const min = await until(w.hwnd, (x) => x.minimized);
    expect(checkWindow(w, min)).toMatchObject({ ok: false, state: 'minimized' }); expect(chooseWindow(await list(), { hwnd: w.hwnd }).ok).toBe(false); // never captured while minimized
    expect((await captureWindow(w)).ok).toBe(true); // capture restores it to the front first
    const restored = await until(w.hwnd, (x) => !x.minimized); expect(windowDiff(min, restored)).toContain('restored');
    await h.call('test.closeWindow', { hwnd: w.hwnd }); await sleep(1500);
    const gone = await one(w.hwnd), closed = checkWindow(w, gone);
    // Notepad may ask about saving; then the window is still open and must still be the same one.
    rec('notepad', { window: { exe: w.exe, className: w.className, pid: w.pid }, capture: cap, states: ['moved', 'resized', 'maximized', 'minimized', 'restored'], afterClose: closed.ok ? 'still open (save prompt)' : closed });
    if (!closed.ok) expect(closed.state).toBe('closed');
  }, 120_000);

  test('File Explorer: the folder window (class CabinetWClass) of the shared explorer.exe process, found as a NEW window; captured', async () => {
    const dir = join(tmp, 'Window Test Folder'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'a.txt'), 'a'); const before = (await list()).map((w) => w.hwnd);
    spawn('explorer.exe', [dir], { stdio: 'ignore' });
    const w = await find({ exe: 'explorer.exe', className: 'CabinetWClass', newSince: before, title: /Window Test Folder/ }, { titleWaitMs: 8000 });
    const cap = await captureWindow(w); expect(cap.ok, cap.why).toBe(true);
    rec('explorer', { window: { exe: w.exe, className: w.className, title: w.title }, capture: cap });
  }, 60_000);

  test('Chrome: two windows of ONE process are told apart (handle, title), "only one" is refused as ambiguous, each page is checked; YouTube navigation; a 404 is reported as an error page', async () => {
    const before = (await list()).map((w) => w.hwnd);
    chrome = spawn(CHROME, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--lang=en-US', '--window-position=0,0', '--window-size=1200,800', 'https://www.google.com/'], { stdio: 'ignore' });
    const a = await find({ pid: chrome.pid!, exe: 'chrome.exe', className: 'Chrome_WidgetWin_1', newSince: before, title: /Google/ }, { titleWaitMs: 15_000 });
    const before2 = (await list()).map((w) => w.hwnd);
    spawn(CHROME, [`--user-data-dir=${profile}`, '--new-window', '--window-position=120,80', '--window-size=1200,800', 'https://www.youtube.com/'], { stdio: 'ignore' }); // handed to the running process
    const b = await find({ pid: chrome.pid!, exe: 'chrome.exe', className: 'Chrome_WidgetWin_1', newSince: before2, title: /YouTube/ }, { titleWaitMs: 20_000 });
    expect(b.hwnd).not.toBe(a.hwnd); expect(b.pid).toBe(a.pid);
    const all = await list();
    expect(chooseWindow(all, { pid: a.pid, exe: 'chrome.exe' }, { pick: 'only' })).toMatchObject({ ok: false, error: 'ambiguous' });
    expect(chooseWindow(all, { pid: a.pid, title: /YouTube/ }, { pick: 'only' })).toMatchObject({ ok: true, window: { hwnd: b.hwnd } });
    const pa = await pageOf(a, 'https://www.google.com/'), pb = await pageOf(b, 'https://www.youtube.com/');
    expect(pa.ok, JSON.stringify(pa)).toBe(true); expect(pb.ok, JSON.stringify(pb)).toBe(true);
    const capB = await captureWindow(b); expect(capB.ok, capB.why).toBe(true);
    // YouTube navigation in window B (address bar, as SPIDY does): search results, then the channel address the old
    // benchmark used. Whatever that page is, it is the SAME window, and an error page is named as one.
    const search = 'https://www.youtube.com/results?search_query=AI+with+Thiru'; await typeAddress(b.hwnd, search);
    const ps = await pageOf(b, search); expect(ps.ok, JSON.stringify(ps)).toBe(true);
    // The address answers 404 Not Found (checked 28 Dec 2026): judged only after the title changes from the search page's.
    const searchTitle = (await one(b.hwnd))!.title;
    await typeAddress(b.hwnd, 'https://www.youtube.com/@aiwiththiru'); const pc = await pageOf(b, 'https://www.youtube.com/@aiwiththiru', 20_000, searchTitle);
    const still = checkWindow(b, await one(b.hwnd)); expect(still.ok).toBe(true);
    expect(pc.state, JSON.stringify(pc)).toBe('error page');
    // Fullscreen (F11): the window covers its monitor; F11 again leaves it.
    await h.act('focusWindow', h.epoch, { hwnd: b.hwnd }); await h.act('press', h.epoch, { keys: 'f11', bound: b.hwnd });
    const full = await until(b.hwnd, (x) => !!x.fullscreen, 6000); await h.act('press', h.epoch, { keys: 'f11', bound: b.hwnd }); const back = await until(b.hwnd, (x) => !x.fullscreen, 6000);
    expect(windowDiff(full, back)).toContain('left fullscreen');
    rec('chrome', { sameProcess: a.pid === b.pid, windows: [a.hwnd, b.hwnd].length, pages: { google: pa, youtube: pb, search: ps, oldChannelAddress: pc }, captureB: capB, fullscreen: { on: full.fullscreen, off: !back.fullscreen } });
  }, 180_000);

  test('monitors and display scaling: every window is reported on a monitor this laptop has, inside its bounds; several monitors need a second display', async (ctx) => {
    const ws = (await list()).filter((w) => !w.minimized && w.rect[2] > 100), devices = new Set(monitors.map((m) => m.device));
    for (const w of ws) expect(devices.has(w.monitor ?? ''), `${w.process} on ${w.monitor}`).toBe(true);
    rec('monitors', { count: monitors.length, scales: monitors.map((m) => m.scale), windowsChecked: ws.length });
    if (monitors.length < 2) { rec('multiMonitor', 'not testable on this laptop: one display connected'); ctx.skip(); }
    const second = monitors.find((m) => !m.primary)!, w = ws.find((x) => x.process === 'chrome') ?? ws[0];
    show(w.hwnd, 'restore'); move(w.hwnd, second.rect[0] + 50, second.rect[1] + 50); const there = await until(w.hwnd, (x) => x.monitor === second.device);
    expect(windowDiff(w, there)).toContain('monitor changed'); expect((await captureWindow(there)).ok).toBe(true);
  }, 60_000);
});
