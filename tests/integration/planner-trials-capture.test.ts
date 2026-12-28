import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Helper } from '../../src/main/helper';
import { requireIdle } from './idle';
import type { UiElement, WindowInfo } from '../../src/shared/types';
import { checkWindow, waitForWindow, type WindowQuery } from '../../src/main/windows/locate';

/**
 * Captures the REAL observations the planner trials use (tests/integration/planner-trials.test.ts): for each fixture it opens a
 * real window on this laptop, reads its UI Automation elements through SPIDY's own helper (the same `elements` call the
 * agent makes) and takes a screenshot of the window. Nothing is clicked or typed: windows are opened from the command line.
 *
 * Privacy: Chrome runs with a NEW empty profile in a temp folder (not signed in, no history), so no page shows the owner's
 * account. Explorer opens a temp folder made here; navigation-pane entries other than the standard ones are removed and no
 * Explorer screenshot is kept. Notepad tabs other than the trial file are removed and then no screenshot is kept either.
 * Output: test-results/planner-fixtures/ (gitignored). Run only with the input lock held:
 *   SPIDY_CAPTURE=1 npx vitest run tests/integration/planner-trials-capture.test.ts --no-file-parallelism
 * Optional: SPIDY_CAPTURE_ONLY=name1,name2
 */
const RUN = process.env.SPIDY_CAPTURE === '1';
const ONLY = (process.env.SPIDY_CAPTURE_ONLY ?? '').split(',').filter(Boolean);
const OUT = resolve('test-results/planner-fixtures');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
/** Excel where Windows registered it (App Paths), else the usual install folders; null when Excel is not installed. */
const EXCEL = (() => {
  const r = spawnSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\excel.exe', '/ve'], { encoding: 'utf8' });
  const reg = /REG_SZ\s+(.+\.exe)/i.exec(r.stdout ?? '')?.[1]?.trim();
  return [reg, 'C:/Program Files/Microsoft Office/root/Office16/EXCEL.EXE', 'C:/Program Files/Microsoft Office/Office16/EXCEL.EXE', 'C:/Program Files (x86)/Microsoft Office/root/Office16/EXCEL.EXE'].find((x) => !!x && existsSync(x)) ?? null;
})();
const tmp = mkdtempSync(join(tmpdir(), 'spidy-trials-'));
const h = new Helper(resolve('resources/bin/spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Fixture { name: string; kind: 'chrome' | 'notepad' | 'explorer' | 'excel'; url?: string | ((found: Record<string, string>) => string | null); file?: string; title: RegExp; settleMs?: number; screenshot?: boolean;
  /** Chrome window size (default 1366 × 768). */ size?: [number, number];
  /** The page is ready only when a link's address matches (e.g. a video tile). */ needs?: RegExp }
/** The channel page the search results link to (taken from the real results page, never typed in by hand). */
const CHANNEL = (found: Record<string, string>) => found.channel ?? null;
export const FIXTURES: Fixture[] = [
  { name: 'chrome-newtab', kind: 'chrome', url: 'chrome://newtab/', title: /New Tab/ },
  { name: 'google-home', kind: 'chrome', url: 'https://www.google.com/', title: /^Google\b/ },
  { name: 'youtube-home', kind: 'chrome', url: 'https://www.youtube.com/', title: /YouTube/, settleMs: 5000 },
  { name: 'youtube-search-thiru', kind: 'chrome', url: 'https://www.youtube.com/results?search_query=AI+with+Thiru', title: /AI with Thiru - YouTube/, settleMs: 5000 },
  { name: 'youtube-channel-home', kind: 'chrome', url: CHANNEL, title: /YouTube/, settleMs: 5000 },
  // 1366 × 1000: at 768 px the first row of video tiles is cut off at its titles (no named video link on screen).
  { name: 'youtube-channel-videos', kind: 'chrome', url: (f) => (f.channel ? `${f.channel.replace(/\/$/, '')}/videos` : null), title: /YouTube/, settleMs: 5000, size: [1366, 1000], needs: /\/watch\?v=/ },
  { name: 'wikipedia-chennai', kind: 'chrome', url: 'https://en.wikipedia.org/wiki/Chennai', title: /Chennai - Wikipedia/ },
  { name: 'notepad-blank', kind: 'notepad', title: /notes/ },
  { name: 'explorer-folder', kind: 'explorer', title: /^Reports/ },
  { name: 'excel-sheet', kind: 'excel', title: /Sales/, settleMs: 6000 },
];
// The watch page of the newest video is captured after the Videos tab, from the first video link found there.

let chrome: ChildProcess | null = null;
const profile = join(tmp, 'chrome-profile');
const list = () => h.call<WindowInfo[]>('windows');
/** One window through the common lookup (src/main/windows/locate.ts); a failure says which windows were close and why not. */
async function windowFor(q: WindowQuery, o: { timeoutMs?: number; titleWaitMs?: number; prefer?: WindowQuery[] } = {}): Promise<WindowInfo> {
  const r = await waitForWindow(list, q, { timeoutMs: o.timeoutMs ?? 20_000, intervalMs: 300, stableMs: 500, titleWaitMs: o.titleWaitMs ?? 15_000, prefer: o.prefer });
  if (!r.ok) throw new Error(`window not found (${r.error}: ${r.detail}); closest: ${JSON.stringify(r.near)}`);
  return r.window;
}
const bareUrl = (u: string) => u.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
const ERROR_PAGE = /^(?:404\b|Not Found|This site can.t be reached|.*\bis not available\b|Error \d{3})/i;
/**
 * A browser page is ready when the address bar holds the address, the title is not an error page, and the web content (not
 * only Chrome's own toolbar) is exposed: controls below the toolbar. Waits up to `ms`; a failure names what was missing.
 */
async function pageReady(w: WindowInfo, url: string, ms = 25_000, needs?: RegExp): Promise<{ w: WindowInfo; snap: Snap }> {
  const end = Date.now() + ms, want = bareUrl(url).split(/[?#]/)[0]; let why = '';
  for (;;) {
    const now = await h.call<WindowInfo | null>('window', { hwnd: w.hwnd }), v = checkWindow(w, now);
    if (!v.ok) throw new Error(`the Chrome window cannot be used: ${v.detail}`);
    w = v.window;
    if (ERROR_PAGE.test(w.title)) throw new Error(`the page at ${url} is an error page: "${w.title}"`);
    const snap = await h.call<Snap>('elements', { hwnd: w.hwnd }), bar = snap.elements.find((e) => e.role === 'Edit' && typeof e.value === 'string' && e.value.length > 0)?.value ?? '';
    const content = snap.elements.filter((e) => e.rect[1] > w.rect[1] + 110 && e.rect[2] > 4 && e.rect[3] > 4).length;
    const there = url.startsWith('chrome://') || bareUrl(bar).split(/[?#]/)[0].startsWith(want) || bareUrl(bar).startsWith(want.split('/')[0]);
    why = `address bar "${bar.slice(0, 80)}", ${content} content controls, title "${w.title.slice(0, 60)}"`;
    const linked = !needs || snap.elements.some((e) => e.role === 'Hyperlink' && e.name.trim().length > 8 && needs.test(e.value ?? ''));
    if (there && content >= 5 && linked) return { w, snap };
    if (needs && !linked) why += `, no link to ${needs}`;
    if (Date.now() > end) throw new Error(`the page at ${url} did not finish loading: ${why}`);
    await sleep(700);
  }
}
type Snap = { elements: UiElement[]; secure: unknown[]; truncated: boolean };
async function read(hwnd: number): Promise<Snap> {
  let snap = await h.call<Snap>('elements', { hwnd });
  for (let i = 0; i < 4 && snap.elements.length < 8; i++) { await sleep(600); snap = await h.call<Snap>('elements', { hwnd }); }
  return snap;
}
/** Screenshot of a window rectangle (physical pixels) as PNG, DPI aware. */
function shot(rect: number[], file: string) {
  const [x, y, w, hh] = rect, ps = join(tmp, 'shot.ps1');
  writeFileSync(ps, `Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[D]::SetProcessDPIAware() | Out-Null
$b = New-Object Drawing.Bitmap ${w}, ${hh}
$g = [Drawing.Graphics]::FromImage($b)
$g.CopyFromScreen(${x}, ${y}, 0, 0, $b.Size)
$b.Save('${file.replace(/\\/g, '/')}', [Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $b.Dispose()`);
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps], { timeout: 20_000 });
}
function save(name: string, w: WindowInfo, snap: Snap, extra: Record<string, unknown> = {}) {
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ name, capturedAt: new Date().toISOString(), active: w, elements: snap.elements, secureCount: snap.secure.length, truncated: snap.truncated, ...extra }, null, 1));
}
const STD_NAV = /^(Home|Gallery|This PC|Desktop|Documents|Downloads|Music|Pictures|Videos|Network|Local Disk.*|Reports|spidy-trials.*|OneDrive.*)$/i;

/**
 * Chrome on a NEW temp profile (the owner's browser and its data are never touched). Its window is the one of the process
 * this test started (pid), with Chrome's image and window class, that did not exist before the launch; the title is not used
 * to find it, only to wait for the page.
 */
async function chromeAt(url: string, title: RegExp, size: [number, number] = [1366, 768], needs?: RegExp): Promise<{ w: WindowInfo; snap: Snap }> {
  if (chrome) { spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']); chrome = null; await sleep(1500); }
  const before = (await list()).map((w) => w.hwnd);
  chrome = spawn(CHROME, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-session-crashed-bubble', '--hide-crash-restore-bubble', '--disable-sync', '--lang=en-US', '--window-position=0,0', `--window-size=${size[0]},${size[1]}`, url], { detached: false, stdio: 'ignore' });
  const w = await windowFor({ pid: chrome.pid!, exe: 'chrome.exe', className: 'Chrome_WidgetWin_1', newSince: before, title }, { titleWaitMs: 15_000 });
  return pageReady(w, url, 25_000, needs);
}
const ran: { name: string; ok: boolean; detail: string }[] = [];

beforeAll(async () => {
  if (!RUN) return;
  requireIdle(); mkdirSync(OUT, { recursive: true });
  expect((await h.start()).hooks).toBe(true);
}, 60_000);
afterAll(() => { if (chrome) spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']); h.stop(); try { rmSync(tmp, { recursive: true, force: true }); } catch { /* chrome may still hold files */ } });

test.skipIf(!RUN)('capture real observations for the planner trials', async () => {
  const done: string[] = [], found: Record<string, string> = {};
  for (const f of FIXTURES) {
    if (ONLY.length && !ONLY.includes(f.name)) continue;
    try {
      let w: WindowInfo, snap: Snap | null = null, extra: Record<string, unknown> = {}, screenshot = f.screenshot !== false;
      const before = (await list()).map((x) => x.hwnd);
      if (f.kind === 'chrome') {
        const url = typeof f.url === 'function' ? f.url(found) : f.url!; if (!url) throw new Error('its address comes from an earlier page that was not captured');
        ({ w, snap } = await chromeAt(url, f.title, f.size, f.needs)); extra.url = url;
      } else if (f.kind === 'notepad') { const file = join(tmp, 'notes.txt'); writeFileSync(file, ''); spawn('notepad.exe', [file], { stdio: 'ignore' }); w = await windowFor({ exe: 'notepad.exe', title: f.title }, { prefer: [{ newSince: before }, { titleRequired: true }] }); }
      else if (f.kind === 'explorer') { const dir = join(tmp, 'Reports'); mkdirSync(dir, { recursive: true }); for (const n of ['Budget 2026.xlsx', 'Meeting notes.txt', 'Invoice 104.pdf']) writeFileSync(join(dir, n), ''); spawn('explorer.exe', [dir], { stdio: 'ignore' }); w = await windowFor({ exe: 'explorer.exe', className: 'CabinetWClass', newSince: before, title: f.title, titleRequired: true }); screenshot = false; }
      else { const file = join(tmp, 'Sales.csv'); writeFileSync(file, 'Month,Sales\nJanuary,1200\nFebruary,1500\nMarch,900\n'); if (!EXCEL) throw new Error('Excel is not installed on this computer'); spawn(EXCEL, [file], { stdio: 'ignore' }); w = await windowFor({ exe: 'excel.exe', className: 'XLMAIN', title: f.title, titleRequired: true }, { timeoutMs: 60_000 }); }
      await sleep(f.settleMs ?? 3000);
      const v = checkWindow(w, await h.call<WindowInfo | null>('window', { hwnd: w.hwnd })); if (!v.ok) throw new Error(`the window changed before capture: ${v.detail}`); w = v.window;
      await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }).catch(() => {}); await sleep(800);
      snap = f.kind === 'chrome' ? (await pageReady(w, String(extra.url), 10_000, f.needs)).snap : await read(w.hwnd);
      if (f.kind === 'explorer') {
        // The navigation pane: its private entries (other folders, drives, OneDrive names) are dropped, standard ones kept.
        // Counts only are recorded, never the dropped names.
        const tree = snap.elements.filter((e) => e.role === 'TreeItem'); extra.navTreeItems = tree.length; extra.navKept = tree.filter((e) => STD_NAV.test(e.name.trim())).length;
        snap = { ...snap, elements: snap.elements.filter((e) => e.role !== 'TreeItem' || STD_NAV.test(e.name.trim())) };
      }
      if (f.kind === 'excel') {
        // Office not activated on this laptop: its Activation Wizard covers the sheet. Close it (its own Close button) so
        // the capture shows the sheet as a person working in Excel sees it; recorded in the fixture.
        const wizard = snap.elements.some((e) => /Activation Wizard|is not activated/i.test(e.name));
        if (wizard) { for (let k = 0; k < 2 && snap.elements.some((e) => /Activation Wizard|is not activated/i.test(e.name)); k++) { const at = snap.elements.findIndex((e) => /Activation Wizard/i.test(e.name)), close = snap.elements.find((e, i) => i > at && e.role === 'Button' && /^Close$/.test(e.name.trim())); if (!close) break; await h.act('invoke', h.epoch, { element: close.id }).catch(() => {}); await sleep(2000); await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }).catch(() => {}); await sleep(800); snap = await read(w.hwnd); } extra.closedActivationWizard = !snap.elements.some((e) => /Activation Wizard|is not activated/i.test(e.name)); }
        extra.cells = snap.elements.filter((e) => e.role === 'DataItem').map((e) => e.name).slice(0, 40); extra.nameBox = snap.elements.filter((e) => /^(?:13|1001)$/.test(e.automationId ?? '')).map((e) => `${e.role} "${e.name}" ${e.automationId}`);
      }
      if (f.kind === 'notepad') { const other = snap.elements.filter((e) => e.role === 'TabItem' && !/notes/i.test(e.name)); if (other.length) { screenshot = false; snap = { ...snap, elements: snap.elements.filter((e) => !other.includes(e)) }; } }
      if (screenshot) shot(w.rect, join(OUT, `${f.name}.png`));
      save(f.name, w, snap, { ...extra, screenshot, window: { hwnd: w.hwnd, pid: w.pid, exe: w.exe, className: w.className } });
      done.push(`${f.name}: ${snap.elements.length} elements, "${w.title}"`); ran.push({ name: f.name, ok: true, detail: `${snap.elements.length} elements` });
      // The channel the search results link to: a channel link (an @handle or /channel/ address) named "AI with Thiru".
      if (f.name === 'youtube-search-thiru') {
        // The channel card's link: its address when UI Automation exposes it, else the @handle in the card's own name
        // ("AI with Thiru @AI_with_Thiru•61.5K subscribers …"). Both come from the page; nothing is typed in by hand.
        const link = snap.elements.find((e) => e.role === 'Hyperlink' && /^AI with Thiru\b/i.test(e.name) && (/youtube\.com\/(?:@[^/?#]+|channel\/[\w-]+)\/?$/i.test(e.value ?? '') || /@[\w.-]+/.test(e.name)));
        const handle = link ? (/youtube\.com\/(?:@[^/?#]+|channel\/[\w-]+)\/?$/i.test(link.value ?? '') ? link.value! : `https://www.youtube.com/${/@[\w.-]+/.exec(link.name)![0]}`) : null;
        if (handle) found.channel = handle; else ran.push({ name: 'channel link', ok: false, detail: 'the search results show no channel card named "AI with Thiru"' });
      }
      // The newest video's watch page, from the Videos tab's first video link.
      if (f.name === 'youtube-channel-videos') {
        const link = snap.elements.find((e) => e.role === 'Hyperlink' && /\/watch\?v=/.test(e.value ?? '') && e.name.length > 8);
        if (!link?.value) throw new Error('the Videos tab shows no video link');
        const r = await chromeAt(link.value, /YouTube/, [1366, 1000]); await sleep(6000);
        const ww = (await pageReady(r.w, link.value, 10_000)); await h.act('focusWindow', h.epoch, { hwnd: ww.w.hwnd }).catch(() => {}); await sleep(800);
        const s2 = await read(ww.w.hwnd); shot(ww.w.rect, join(OUT, 'youtube-watch-latest.png')); save('youtube-watch-latest', ww.w, s2, { url: link.value, screenshot: true });
        done.push(`youtube-watch-latest: ${s2.elements.length} elements, "${ww.w.title}"`); ran.push({ name: 'youtube-watch-latest', ok: true, detail: `${s2.elements.length} elements` });
      }
      if (f.kind !== 'chrome') await h.call('test.closeWindow', { hwnd: w.hwnd }).catch(() => {});
    } catch (e) { ran.push({ name: f.name, ok: false, detail: (e as Error).message }); done.push(`FAILED ${f.name}: ${(e as Error).message}`); }
  }
  if (chrome) { spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']); chrome = null; }
  writeFileSync(join(OUT, 'capture-log.json'), JSON.stringify({ at: new Date().toISOString(), done, ran }, null, 1));
  console.log(done.join('\n'));
  // Every fixture must be captured: a missing one would leave planner cases not executed.
  expect(ran.filter((r) => !r.ok), JSON.stringify(ran.filter((r) => !r.ok))).toEqual([]);
}, 900_000);
