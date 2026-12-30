import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { Helper } from '../../src/main/helper';
import { difference } from '../../src/main/agent/desktop';
import { checkWindow, waitForWindow, type WindowQuery } from '../../src/main/windows/locate';
import { isBlankSignature, signatureStats } from '../../src/main/windows/frames';
import { requireIdle } from './idle';
import { closeActivationWizard } from './office';
import type { Rect, UiElement, WindowInfo } from '../../src/shared/types';

/**
 * SUPPORTED APPLICATIONS, for real, on this laptop (gate: SPIDY_APPS=1; optional SPIDY_APPS_ONLY=notepad,chrome,…).
 *
 * The REAL SPIDY COMPUTER app is started (Electron, test bridge) and every check goes through its own code:
 * - window discovery and identity: src/main/windows/locate.ts (`waitForWindow`, `checkWindow`) on the helper's list;
 * - capture: `LiveDesktop.observe` (Electron's capture stream of the ONE window by handle, and of the display), the same
 *   call every planning look makes; the picture's signature must not be blank and its region must be the window's rect;
 * - UI Automation and control recognition: the elements that observe read;
 * - focus, mouse and keyboard: `live.act` (the helper's input under the current epoch, as the agent acts);
 * - screen verification: the capture signature before and after each action differs;
 * - move and resize: the window is moved / resized from outside (as a person would), then captured again: the capture
 *   follows it (region = the new rect);
 * - Stop: a slow mouse glide is started and SPIDY's cancel (what Stop calls) ends it before it arrives; an action under
 *   the old epoch is refused afterwards.
 *
 * Independent read-backs: the process image path from PowerShell (Get-Process), files on disk, and window titles.
 * Only temporary files and isolated browser profiles are used; apps this test started are closed again (Office and
 * Paint processes started during the test are ended by pid, pass or fail; never one that was already running). Leave the computer alone while it runs (about 6 minutes).
 * Results: test-results/supported-applications.json.
 */
const RUN = process.env.SPIDY_APPS === '1';
const ONLY = (process.env.SPIDY_APPS_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const tmp = mkdtempSync(join(tmpdir(), 'spidy-apps-')), data = mkdtempSync(join(tmpdir(), 'spidy-apps-data-'));
const mover = new Helper(resolve('resources/bin/spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' }); // reads + test.moveWindow/closeWindow only
let app: ElectronApplication;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const report: { at: string; apps: Record<string, Record<string, unknown>>; installed: Record<string, boolean> } = { at: new Date().toISOString(), apps: {}, installed: {} };
const inApp = <T,>(f: (t: any, arg: any) => T | Promise<T>, arg?: unknown) => app.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, a), [f.toString(), arg] as const) as Promise<T>;
const list = () => mover.call<WindowInfo[]>('windows'), one = (hwnd: number) => mover.call<WindowInfo | null>('window', { hwnd });
const ps = (script: string) => execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 30_000 }).trim();
const mid = (r: Rect) => ({ x: Math.round(r[0] + r[2] / 2), y: Math.round(r[1] + r[3] / 2) });
function win32(script: string) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class W { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); }'; [void][W]::SetProcessDPIAware(); ${script}`], { encoding: 'utf8', timeout: 20_000 });
  if (r.status !== 0) throw new Error(r.stderr);
}
const place = (hwnd: number, x: number, y: number, w: number, h: number) => win32(`[void][W]::ShowWindow([IntPtr]${hwnd}, 9); [void][W]::SetWindowPos([IntPtr]${hwnd}, [IntPtr]::Zero, ${x}, ${y}, ${w}, ${h}, 0x0014)`);
async function until(hwnd: number, ok: (w: WindowInfo) => boolean, ms = 6000) { const end = Date.now() + ms; let w: WindowInfo | null = null; while (Date.now() < end) { w = await one(hwnd); if (w && ok(w)) return w; await sleep(150); } throw new Error(`state not reached: ${JSON.stringify(w)}`); }
const near = (a: Rect, b: Rect, tol = 3) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

// ------------------------------------------------------------ SPIDY's own calls
type Obs = { frame: { jpeg: string | null; width: number; height: number; region: Rect; signature: number[] }; active: WindowInfo | null; elements: UiElement[] };
/** One planning look, limited to this window (one-app capture by handle) or of the display (full-desktop capture). */
const observe = (appHwnd: number | null) => inApp(async (t, h) => { const o = await t.live.observe({ image: true, appHwnd: h }); return { frame: { ...o.frame, jpeg: o.frame.jpeg ? `${o.frame.jpeg.length}` : null }, active: o.active, elements: o.elements }; }, appHwnd) as Promise<Obs>;
const act = <T = unknown,>(kind: string, params: Record<string, unknown>) => inApp((t, a) => t.live.act(a.kind, t.live.epoch, a.params), { kind, params }) as Promise<T>;
const focused = () => inApp((t) => t.helper.call('focused')) as Promise<{ role: string; name: string; value?: string }>;
const els = async (hwnd: number) => (await inApp((t, h) => t.helper.call('elements', { hwnd: h }), hwnd) as { elements: UiElement[] }).elements;
const named = (es: UiElement[], role: RegExp, name: RegExp) => es.find((e) => role.test(e.role) && name.test(e.name) && e.rect[2] > 2 && e.rect[3] > 2);
async function waitEl(hwnd: number, role: RegExp, name: RegExp, ms = 10_000) { const end = Date.now() + ms; while (Date.now() < end) { const e = named(await els(hwnd), role, name); if (e) return e; await sleep(400); } const es = await els(hwnd); throw new Error(`no ${role} named ${name}; ${role} controls: ${es.filter((e) => role.test(e.role)).slice(0, 25).map((e) => e.name.slice(0, 30)).join(' | ')}`); }

// ------------------------------------------------------------ the applications
interface Ctx { w: WindowInfo; log: Record<string, unknown> }
interface AppCase {
  id: string; name: string; installed: () => boolean;
  /** Starts the app on a temporary document; returns a child process when one was spawned directly. */
  launch: () => Promise<ChildProcess | null>;
  /** Before the window is closed: remove the test's own document from the app's restored session (Windows 11 Notepad). */
  beforeClose?: (w: { hwnd: number }) => Promise<void>;
  query: (child: ChildProcess | null) => WindowQuery; titleWaitMs?: number;
  image: RegExp; // expected process image
  control: [RegExp, RegExp]; // a control that must be recognised: role, name
  /** How long the control may take to appear (a browser's web content is exposed only once its page is painted). */
  controlWaitMs?: number;
  mouse: (c: Ctx) => Promise<string>; keyboard: (c: Ctx) => Promise<string>;
  /** Processes to end afterwards when none of them was running before this test (apps that ask to save). */
  kill?: string;
}
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe', EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OFFICE = 'C:/Program Files/Microsoft Office/Office16';
const PAGE = join(tmp, 'spidy-apps-page.html');
writeFileSync(PAGE, `<!doctype html><title>SPIDY apps page</title><body style="font:20px sans-serif;padding:40px;background:#f4f4f4">
<h1>SPIDY apps page</h1><p>Local test page: nothing is loaded from the network.</p>
<button id="b" style="font-size:24px;padding:16px 32px" onclick="document.title='clicked '+(++n)">SPIDY test button</button>
<p><label>SPIDY test input <input id="i" aria-label="SPIDY test input" style="font-size:22px;width:400px"></label></p>
<script>var n=0; document.getElementById('i').addEventListener('keydown',e=>{ if(e.key==='Enter') document.title='typed: '+e.target.value; });</script></body>`);
const pageTitle = (hwnd: number, re: RegExp) => until(hwnd, (x) => re.test(x.title), 6000).then((x) => x.title);
const browser = (id: string, name: string, exe: string, image: RegExp, procName: string): AppCase => ({
  id, name, installed: () => existsSync(exe), image, control: [/Button/, /SPIDY test button/], titleWaitMs: 15_000, controlWaitMs: 30_000,
  launch: async () => spawn(exe, [`--user-data-dir=${mkdtempSync(join(tmp, `${id}-profile-`))}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--lang=en-US', '--new-window', '--window-position=60,40', '--window-size=1200,820', `file:///${PAGE.replace(/\\/g, '/')}`], { stdio: 'ignore' }),
  query: (c) => ({ pid: c!.pid!, process: procName, className: 'Chrome_WidgetWin_1', title: /SPIDY apps page/ }),
  mouse: async ({ w }) => { const b = await waitEl(w.hwnd, /Button/, /SPIDY test button/); await act('click', { ...mid(b.rect), bound: w.hwnd }); return pageTitle(w.hwnd, /^clicked 1/); },
  keyboard: async ({ w }) => { const i = await waitEl(w.hwnd, /Edit/, /SPIDY test input/); await act('click', { ...mid(i.rect), bound: w.hwnd }); await act('type', { text: 'hello spidy', bound: w.hwnd }); await act('press', { keys: 'enter', bound: w.hwnd });
    // On a miss: where the keys went (the focused control) and what the input holds, read independently through UI Automation.
    return pageTitle(w.hwnd, /^typed: hello spidy/).catch(async (e) => { const f = await focused().catch(() => null), now = named(await els(w.hwnd), /Edit/, /SPIDY test input/); throw new Error(`${(e as Error).message.slice(0, 120)}; focused ${f?.role} "${f?.name}"; input value "${now?.value ?? '?'}" at ${now?.rect} (clicked ${mid(i.rect).x},${mid(i.rect).y})`); }); },
});
const DECK = join(tmp, 'SpidyDeck.rtf'), NOTE = join(tmp, 'spidy-apps-notepad.txt'), FOLDER = join(tmp, 'Apps Test Folder'), CSV = join(tmp, 'SpidySales.csv'), RTF = join(tmp, 'SpidyWordTest.rtf');
mkdirSync(FOLDER, { recursive: true }); writeFileSync(join(FOLDER, 'alpha.txt'), 'a'); writeFileSync(join(FOLDER, 'beta.txt'), 'b');
writeFileSync(DECK, '{\\rtf1\\ansi SPIDY slide one\\par SPIDY slide two\\par}'); writeFileSync(NOTE, 'start\r\n'); writeFileSync(CSV, 'Item,Amount\r\nPens,10\r\nBooks,20\r\n'); writeFileSync(RTF, '{\\rtf1\\ansi{\\fonttbl\\f0\\fswiss Calibri;}\\f0\\fs28 SPIDY word test.\\par}');
const officeApp = (id: string, name: string, exe: string, file: string | null, className: string, title: RegExp, kill: string, mouse: AppCase['mouse'], keyboard: AppCase['keyboard']): AppCase => ({
  id, name, installed: () => existsSync(`${OFFICE}/${exe}`), image: new RegExp(`${exe.replace('.', '\\.')}$`, 'i'), control: [/TabItem/, /^Insert$/], titleWaitMs: 40_000, kill,
  launch: async () => spawn(`${OFFICE}/${exe}`, file ? [file] : [], { stdio: 'ignore' }), query: () => ({ exe: new RegExp(`${exe.replace('.', '\\.')}$`, 'i'), className, title, titleRequired: true }), mouse, keyboard,
});
const tabSelected = async (w: WindowInfo, tab: RegExp) => { const t = await waitEl(w.hwnd, /TabItem/, tab); await act('click', { ...mid(t.rect), bound: w.hwnd }); await sleep(800); const now = named(await els(w.hwnd), /TabItem/, tab); if (now?.state !== 'Selected') { const tabs = (await els(w.hwnd)).filter((e) => e.role === 'TabItem').map((e) => `${e.name}:${e.state ?? '-'}`).join(' '); const f = (await list()).find((x) => x.foreground); throw new Error(`the ${tab} tab is not selected after the click (state ${now?.state}); tabs ${tabs}; in front ${f?.process} ${f?.className} "${f?.title.slice(0, 40)}"`); } return `${now.name} tab selected`; };

const APPS: AppCase[] = [
  {
    id: 'notepad', name: 'Notepad', installed: () => true, image: /notepad\.exe$/i, control: [/MenuItem/, /^File$/], titleWaitMs: 10_000,
    launch: async () => spawn('notepad.exe', [NOTE], { stdio: 'ignore' }), query: () => ({ exe: /notepad\.exe$/i, className: /Notepad/, title: /spidy-apps-notepad/, titleRequired: true }),
    // Notepad keeps closed windows' tabs and reopens them next time; this file's folder is deleted afterwards, and the stale
    // tab then shows "The system cannot find the path specified" in the next Notepad test (seen 30 Dec). Close the tab first
    // (it was saved, so there is no prompt), and only while this test's file is the tab in front.
    beforeClose: async (w) => { const t = await one(w.hwnd); if (t && /^\*?spidy-apps-notepad/i.test(t.title)) { await act('press', { keys: 'ctrl+w', bound: w.hwnd }).catch(() => {}); await sleep(800); } },
    mouse: async ({ w }) => { const d = (await els(w.hwnd)).filter((e) => /Document|Edit/.test(e.role)).sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0]; await act('click', { ...mid(d.rect), bound: w.hwnd }); const f = await focused(); if (!/Document|Edit/.test(f.role)) throw new Error(`focus is on ${f.role}`); return `text area focused (${f.role})`; },
    keyboard: async ({ w }) => { await act('press', { keys: 'ctrl+end', bound: w.hwnd }); await act('type', { text: 'typed by spidy', bound: w.hwnd }); await act('press', { keys: 'ctrl+s', bound: w.hwnd }); await sleep(1200); const disk = readFileSync(NOTE, 'utf8'); if (!disk.includes('typed by spidy')) throw new Error(`file on disk: ${JSON.stringify(disk)}`); return 'typed and saved; the file on disk has the text'; },
  },
  {
    id: 'explorer', name: 'File Explorer', installed: () => true, image: /explorer\.exe$/i, control: [/ListItem/, /^alpha(\.txt)?$/], titleWaitMs: 10_000,
    launch: async () => spawn('explorer.exe', [FOLDER], { stdio: 'ignore' }), query: () => ({ exe: /explorer\.exe$/i, className: 'CabinetWClass', title: /Apps Test Folder/, titleRequired: true }),
    mouse: async ({ w }) => { const b = await waitEl(w.hwnd, /ListItem/, /^beta(\.txt)?$/); await act('click', { ...mid(b.rect), bound: w.hwnd }); await sleep(500); const s = named(await els(w.hwnd), /ListItem/, /^beta(\.txt)?$/); if (s?.state !== 'Selected') throw new Error(`beta not selected (${s?.state})`); return 'beta selected by a click'; },
    keyboard: async ({ w }) => { await act('press', { keys: 'home', bound: w.hwnd }); await sleep(500); const s = named(await els(w.hwnd), /ListItem/, /^alpha(\.txt)?$/); if (s?.state !== 'Selected') throw new Error(`alpha not selected (${s?.state})`); return 'Home selected alpha'; },
  },
  browser('chrome', 'Google Chrome', CHROME, /chrome\.exe$/i, 'chrome'),
  browser('edge', 'Microsoft Edge', EDGE, /msedge\.exe$/i, 'msedge'),
  {
    id: 'settings', name: 'Windows Settings', installed: () => true, image: /ApplicationFrameHost\.exe$/i, control: [/Edit/, /Find a setting|Search/i], titleWaitMs: 15_000,
    launch: async () => { await act('launch', { url: 'ms-settings:about' }); return null; }, query: () => ({ process: 'ApplicationFrameHost', className: 'ApplicationFrameWindow', title: /^Settings$/, titleRequired: true }),
    mouse: async ({ w }) => { const s = await waitEl(w.hwnd, /Edit/, /Find a setting|Search/i); await act('click', { ...mid(s.rect), bound: w.hwnd }); await sleep(300); const f = await focused(); if (f.role !== 'Edit') throw new Error(`focus is on ${f.role} "${f.name}"`); return 'search box focused by a click'; },
    keyboard: async ({ w }) => { await act('type', { text: 'display', bound: w.hwnd }); await sleep(800); const s = named(await els(w.hwnd), /Edit/, /Find a setting|Search/i); if (!/display/i.test(s?.value ?? '')) throw new Error(`search box reads ${JSON.stringify(s?.value)}`); await act('press', { keys: 'escape', bound: w.hwnd }); return 'typed into the search box'; },
  },
  {
    id: 'calculator', name: 'Calculator', installed: () => true, image: /ApplicationFrameHost\.exe$/i, control: [/Button/, /^Seven$/], titleWaitMs: 15_000,
    launch: async () => { await act('launch', { appId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }); return null; }, query: () => ({ process: 'ApplicationFrameHost', className: 'ApplicationFrameWindow', title: /^Calculator$/, titleRequired: true }),
    mouse: async ({ w }) => { await act('press', { keys: 'escape', bound: w.hwnd }); const b = await waitEl(w.hwnd, /Button/, /^Seven$/); await act('click', { ...mid(b.rect), bound: w.hwnd }); await sleep(400); const d = named(await els(w.hwnd), /Text/, /^Display is/); if (!/Display is 7$/.test(d?.name ?? '')) throw new Error(`display: ${d?.name}`); return d!.name; },
    keyboard: async ({ w }) => { await act('press', { keys: 'shift+=', bound: w.hwnd }); await act('type', { text: '3', bound: w.hwnd }); await act('press', { keys: 'enter', bound: w.hwnd }); await sleep(400); const d = named(await els(w.hwnd), /Text/, /^Display is/); if (!/Display is 10$/.test(d?.name ?? '')) throw new Error(`display: ${d?.name}`); return d!.name; },
  },
  {
    id: 'paint', name: 'Paint', installed: () => /Paint/.test(ps('(Get-AppxPackage Microsoft.Paint).Name')), image: /mspaint\.exe$/i, control: [/MenuItem|Button/, /^File$/], titleWaitMs: 15_000, kill: 'mspaint',
    launch: async () => { await act('launch', { appId: 'Microsoft.Paint_8wekyb3d8bbwe!App' }); return null; }, query: () => ({ process: 'mspaint', className: 'MSPaintApp' }),
    mouse: async ({ w, log }) => {
      const before = (await observe(w.hwnd)).frame.signature, r = w.rect, x = r[0] + Math.round(r[2] * 0.3), y = r[1] + Math.round(r[3] * 0.55);
      await act('drag', { x, y, x2: x + Math.round(r[2] * 0.35), y2: y + 60, bound: w.hwnd }); await sleep(500); const after = (await observe(w.hwnd)).frame.signature; const d = difference(before, after); log.drawDiff = d;
      if (d < 0.0005) throw new Error(`the canvas did not change (${d})`); return `a stroke was drawn (picture changed ${(d * 100).toFixed(2)}%)`;
    },
    keyboard: async ({ w, log }) => { const before = (await observe(w.hwnd)).frame.signature; await act('press', { keys: 'ctrl+z', bound: w.hwnd }); await sleep(600); const d = difference(before, (await observe(w.hwnd)).frame.signature); log.undoDiff = d; if (d < 0.0005) throw new Error(`Ctrl+Z changed nothing (${d})`); return `Ctrl+Z undid the stroke (picture changed ${(d * 100).toFixed(2)}%)`; },
  },
  officeApp('excel', 'Microsoft Excel 2016', 'EXCEL.EXE', CSV, 'XLMAIN', /SpidySales/, 'EXCEL', (c) => tabSelected(c.w, /^Insert$/),
    async ({ w }) => { await tabSelected(w, /^Home$/); await act('press', { keys: 'ctrl+home', bound: w.hwnd }); await act('press', { keys: 'down', bound: w.hwnd }); await act('press', { keys: 'down', bound: w.hwnd }); await act('press', { keys: 'down', bound: w.hwnd }); await act('type', { text: 'Ink', bound: w.hwnd }); await act('press', { keys: 'enter', bound: w.hwnd }); await act('press', { keys: 'up', bound: w.hwnd }); await sleep(600); const cell = (await els(w.hwnd)).find((e) => e.role === 'DataItem' && e.name === 'A4'); if (cell?.value !== 'Ink') throw new Error(`cell A4 reads ${JSON.stringify(cell?.value)} (Excel may be in reduced functionality mode: product activation failed)`); return 'cell A4 reads "Ink" (UI Automation)'; }),
  officeApp('word', 'Microsoft Word 2016', 'WINWORD.EXE', RTF, 'OpusApp', /SpidyWordTest/, 'WINWORD', (c) => tabSelected(c.w, /^Insert$/),
    async ({ w, log }) => { await tabSelected(w, /^Home$/); const before = (await observe(w.hwnd)).frame.signature; await act('press', { keys: 'ctrl+end', bound: w.hwnd }); await act('type', { text: ' Typed by SPIDY.', bound: w.hwnd }); await sleep(800); const d = difference(before, (await observe(w.hwnd)).frame.signature); log.typeDiff = d; const doc = (await els(w.hwnd)).find((e) => e.role === 'Document'); if (doc?.value !== undefined && !doc.value.includes('Typed by SPIDY')) throw new Error(`document reads ${JSON.stringify(doc.value.slice(0, 80))}`); if (d < 0.0005) throw new Error(`the page did not change (${d}) (Word may be in reduced functionality mode: product activation failed)`); return `typed into the document (picture changed ${(d * 100).toFixed(2)}%)`; }),
  // PowerPoint opens a temporary RTF outline as a new presentation (its start screen would list the person's recent files).
  { ...officeApp('powerpoint', 'Microsoft PowerPoint 2016', 'POWERPNT.EXE', DECK, 'PPTFrameClass', /SpidyDeck|Presentation/, 'POWERPNT',
    async ({ w }) => tabSelected(w, /^Insert$/),
    async ({ w, log }) => { await tabSelected(w, /^Home$/); const before = (await observe(w.hwnd)).frame.signature; await act('press', { keys: 'ctrl+m', bound: w.hwnd }); await sleep(1200); const d = difference(before, (await observe(w.hwnd)).frame.signature); log.newSlideDiff = d; if (d < 0.0005) throw new Error(`Ctrl+M changed nothing (${d}) (PowerPoint may be in reduced functionality mode: product activation failed)`); return `Ctrl+M added a slide (picture changed ${(d * 100).toFixed(2)}%)`; }),
  },
];

const STEPS = ['discovery', 'process identity', 'capture', 'UI Automation', 'focus', 'control recognition', 'mouse', 'keyboard', 'screen verification', 'move', 'resize', 'stop'] as const;

beforeAll(async () => {
  if (!RUN) return; requireIdle(); await mover.start();
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SLIPSTREAM_TEST: '1', SLIPSTREAM_TEST_BRIDGE: '1', SLIPSTREAM_DATA: data } as Record<string, string> });
  await vi.waitFor(async () => { if (!(await inApp((t) => !!t))) throw new Error('not up'); }, { timeout: 20_000 });
  await inApp((t) => { t.store.update({ consent: { screen: true, microphone: false, control: true } }); });
  for (const a of APPS) report.installed[a.id] = a.installed();
}, 120_000);
afterAll(async () => {
  await app?.close().catch(() => {}); mover.stop();
  try { rmSync(tmp, { recursive: true, force: true }); rmSync(data, { recursive: true, force: true }); } catch { /* a browser may still hold its profile */ }
  if (RUN) { mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/supported-applications.json', JSON.stringify(report, null, 1)); }
}, 60_000);

describe.runIf(RUN)('supported Windows applications through SPIDY COMPUTER\'s own discovery, capture and input', () => {
  for (const a of APPS) {
    test.runIf(!ONLY.length || ONLY.includes(a.id))(`${a.name}: discovery, identity, capture, UIA, focus, controls, mouse, keyboard, verification, move, resize, Stop`, async (ctx) => {
      const r: Record<string, unknown> = { steps: {} as Record<string, { ok: boolean; detail: string }> }; report.apps[a.id] = r; const steps = r.steps as Record<string, { ok: boolean; detail: string }>;
      if (!a.installed()) { r.result = 'not installed'; ctx.skip(); }
      const step = async (name: (typeof STEPS)[number], f: () => Promise<string>) => { try { const detail = await f(); steps[name] = { ok: true, detail }; } catch (e) { steps[name] = { ok: false, detail: (e as Error).message.slice(0, 300) }; throw e; } };
      // Processes of this app that were already running: never ended. Any other process of it afterwards is this test's.
      const pidsOf = (name: string) => ps(`(Get-Process ${name} -ErrorAction SilentlyContinue).Id -join ','`).split(',').filter(Boolean).map(Number);
      const running = new Set(a.kill ? pidsOf(a.kill) : []);
      const before = (await list()).map((w) => w.hwnd); let child: ChildProcess | null = null, w!: WindowInfo, startedNew = false;
      try {
        await step('discovery', async () => {
          child = await a.launch();
          const q = a.query(child), found = await waitForWindow(list, { ...q, minimized: 'include' }, { timeoutMs: 60_000, stableMs: 600, titleWaitMs: a.titleWaitMs, prefer: [{ newSince: before }, {}] });
          if (!found.ok) throw new Error(`${found.error}: ${found.detail} ${JSON.stringify(found.near)}`);
          w = found.window; startedNew = !before.includes(w.hwnd);
          return `${w.process} ${w.className} "${w.title.slice(0, 60)}" hwnd ${w.hwnd}${startedNew ? ' (new window)' : ' (window that was already open)'}`;
        });
        await step('process identity', async () => {
          const path = ps(`(Get-Process -Id ${w.pid}).Path`);
          if (!a.image.test(w.exe ?? '') || path.toLowerCase() !== (w.exe ?? '').toLowerCase()) throw new Error(`helper says ${w.exe}, Windows says ${path}`);
          if (child && 'pid' in (a.query(child) as object) && w.pid !== (child as ChildProcess).pid) throw new Error(`window of pid ${w.pid}, launched ${(child as ChildProcess).pid}`);
          return `${path} (pid ${w.pid})`;
        });
        // Office 2016 on this laptop is not activated: a modal "Microsoft Office Activation Wizard" of the same process takes
        // the front. It is closed (WM_CLOSE, as its X button does) and that is recorded; nothing is activated or changed.
        if (a.kill && /EXCEL|WINWORD|POWERPNT/.test(a.kill)) { const closed = await closeActivationWizard(list, (hwnd) => mover.call('test.closeWindow', { hwnd }), w.pid); if (closed.length) r.activationWizard = closed.join('; '); }
        // Office apps open maximized; a known place and size makes the capture and move checks exact.
        place(w.hwnd, 80, 60, 1280, 820); w = await until(w.hwnd, (x) => !x.minimized && !x.maximized && Math.abs(x.rect[2] - 1280) < 40);
        await step('focus', async () => {
          const ok = await act<boolean>('focusWindow', { hwnd: w.hwnd });
          try { w = await until(w.hwnd, (x) => x.foreground, 4000); } catch { const f = (await list()).find((x) => x.foreground); throw new Error(`focusWindow answered ${ok}; in front: ${f ? `${f.process} ${f.className} pid ${f.pid} "${f.title.slice(0, 60)}"` : 'nothing'}`); }
          return 'in front';
        });
        let o!: Obs;
        await step('capture', async () => {
          o = await observe(w.hwnd); const s = signatureStats(o.frame.signature);
          if (!o.frame.jpeg) throw new Error('no picture'); if (isBlankSignature(o.frame.signature)) throw new Error('blank picture');
          if (o.active?.hwnd !== w.hwnd) throw new Error(`captured window ${o.active?.hwnd}, wanted ${w.hwnd}`);
          const now = (await one(w.hwnd))!; if (!near(o.frame.region, now.rect)) throw new Error(`region ${o.frame.region} vs window ${now.rect}`);
          const full = await observe(null); if (full.active?.hwnd !== w.hwnd) throw new Error(`full-desktop look sees ${full.active?.process} ${full.active?.className} pid ${full.active?.pid} "${full.active?.title.slice(0, 60)}" in front, not hwnd ${w.hwnd}`); if (near(full.frame.region, o.frame.region, 0)) throw new Error('full-desktop and window capture gave the same region');
          return `window ${o.frame.width}×${o.frame.height} of ${o.frame.region} (std ${s.std.toFixed(1)}); full desktop ${full.frame.region}`;
        });
        await step('UI Automation', async () => { if (o.elements.length < 3) throw new Error(`${o.elements.length} elements`); return `${o.elements.length} elements`; });
        await step('control recognition', async () => {
          const t0 = Date.now();
          try { const e = await waitEl(w.hwnd, a.control[0], a.control[1], a.controlWaitMs ?? 15_000); return `${e.role} "${e.name}" at ${e.rect} after ${((Date.now() - t0) / 1000).toFixed(1)} s`; } catch (err) {
            // Why the control is missing: is the window painted, does a browser expose its page (Document) at all, how much memory is free.
            const look = await observe(w.hwnd), es = await els(w.hwnd), free = Math.round(Number(ps('(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory')) / 1024);
            r.controlDiagnosis = { pictureStd: Number(signatureStats(look.frame.signature).std.toFixed(1)), blank: isBlankSignature(look.frame.signature), document: es.some((x) => x.role === 'Document'), elements: es.length, freeMemoryMB: free };
            throw new Error(`${(err as Error).message}; ${JSON.stringify(r.controlDiagnosis)}`);
          }
        });
        const sig0 = (await observe(w.hwnd)).frame.signature;
        await step('mouse', () => a.mouse({ w, log: r }));
        await step('keyboard', () => a.keyboard({ w, log: r }));
        await step('screen verification', async () => { const d = difference(sig0, (await observe(w.hwnd)).frame.signature); if (d < 0.0005) throw new Error(`the captured picture did not change (${d})`); return `picture changed ${(d * 100).toFixed(2)}% after the actions`; });
        await step('move', async () => {
          const a0 = (await one(w.hwnd))!; await mover.call('test.moveWindow', { hwnd: w.hwnd, x: 240, y: 150 }); const m = await until(w.hwnd, (x) => Math.abs(x.rect[0] - 240) <= 12 && Math.abs(x.rect[1] - 150) <= 12);
          const c = await observe(w.hwnd); if (!near(c.frame.region, m.rect) || isBlankSignature(c.frame.signature)) throw new Error(`capture region ${c.frame.region} vs ${m.rect}`);
          const v = checkWindow(a0, m); if (!v.ok || !v.changed.includes('moved')) throw new Error(JSON.stringify(v)); return `moved to ${m.rect}; capture followed`;
        });
        await step('resize', async () => {
          place(w.hwnd, 240, 150, 1000, 700); const s = await until(w.hwnd, (x) => Math.abs(x.rect[2] - 1000) <= 40 && Math.abs(x.rect[3] - 700) <= 40);
          const c = await observe(w.hwnd); if (!near(c.frame.region, s.rect) || isBlankSignature(c.frame.signature)) throw new Error(`capture region ${c.frame.region} vs ${s.rect}`); return `resized to ${s.rect}; capture followed`;
        });
        await step('stop', async () => {
          const r0 = (await one(w.hwnd))!.rect, from = { x: r0[0] + 40, y: r0[1] + 120 }, to = { x: r0[0] + r0[2] - 40, y: r0[1] + r0[3] - 40 };
          await act('move', { ...from, speed: 3 }); const epoch = await inApp((t) => t.live.epoch);
          const glide = inApp((t, a) => t.live.act('move', a.epoch, { x: a.x, y: a.y, speed: 0.05 }).then(() => 'arrived', (e: any) => `refused: ${e?.code ?? e?.message}`), { epoch, ...to });
          await sleep(250); const t0 = Date.now(); await inApp((t) => t.live.cancel('Stop (supported-applications test)')); const res = await glide, ms = Date.now() - t0;
          const [cx, cy] = await inApp((t) => t.helper.call('cursor')) as [number, number], cur = { x: cx, y: cy };
          if (!Number.isFinite(cx) || !Number.isFinite(cy)) throw new Error('the cursor position could not be read');
          const late = await inApp((t, e) => t.live.act('press', e, { keys: 'shift' }).then(() => 'ran', (er: any) => `refused: ${er?.code ?? er?.message}`), epoch);
          const moved = Math.hypot(cur.x - from.x, cur.y - from.y), left = Math.hypot(cur.x - to.x, cur.y - to.y);
          if (!/^refused/.test(res) || left < 4 || !/^refused/.test(late)) throw new Error(`glide ${res}, cursor ${cur.x},${cur.y} (target ${to.x},${to.y}), old-epoch action ${late}`);
          return `glide ${res} ${ms} ms after Stop; the cursor had moved ${Math.round(moved)} px and stopped ${Math.round(left)} px short of its target; an action under the old epoch was ${late}`;
        });
        r.result = 'passed';
      } catch (e) { r.result = 'failed'; r.error = (e as Error).message.slice(0, 400); throw e; } finally {
        // Close what this test opened.
        if (w && startedNew) { await a.beforeClose?.(w).catch(() => {}); if (await one(w.hwnd)) await mover.call('test.closeWindow', { hwnd: w.hwnd }).catch(() => {}); }
        await sleep(1500);
        // Every process of this app that started during this test is ended (by pid), whether the test passed or failed,
        // and never one that was running before it.
        if (a.kill) for (const pid of pidsOf(a.kill)) if (!running.has(pid)) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
        if (child) spawnSync('taskkill', ['/PID', String((child as ChildProcess).pid), '/T', '/F']);
        if (w) { const still = await one(w.hwnd); if (still && startedNew && /Notepad/.test(still.className)) { await mover.call('test.closeWindow', { hwnd: w.hwnd }).catch(() => {}); } }
      }
      for (const s of STEPS) expect(steps[s]?.ok, `${a.name} ${s}: ${steps[s]?.detail}`).toBe(true);
    }, 240_000);
  }
});
