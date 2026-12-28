import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Helper } from '../../src/main/helper';
import { requireIdle } from './idle';
import type { UiElement, WindowInfo } from '../../src/shared/types';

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
const EXCEL = 'C:/Program Files/Microsoft Office/root/Office16/EXCEL.EXE';
const tmp = mkdtempSync(join(tmpdir(), 'spidy-trials-'));
const h = new Helper(resolve('resources/bin/spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Fixture { name: string; kind: 'chrome' | 'notepad' | 'explorer' | 'excel'; url?: string; file?: string; title: RegExp; settleMs?: number; screenshot?: boolean }
export const FIXTURES: Fixture[] = [
  { name: 'chrome-newtab', kind: 'chrome', url: 'chrome://newtab/', title: /New Tab - Google Chrome/ },
  { name: 'google-home', kind: 'chrome', url: 'https://www.google.com/', title: /^Google - Google Chrome/ },
  { name: 'youtube-home', kind: 'chrome', url: 'https://www.youtube.com/', title: /YouTube - Google Chrome/, settleMs: 5000 },
  { name: 'youtube-search-thiru', kind: 'chrome', url: 'https://www.youtube.com/results?search_query=AI+with+Thiru', title: /AI with Thiru - YouTube/, settleMs: 5000 },
  { name: 'youtube-channel-home', kind: 'chrome', url: 'https://www.youtube.com/@aiwiththiru', title: /YouTube - Google Chrome/, settleMs: 5000 },
  { name: 'youtube-channel-videos', kind: 'chrome', url: 'https://www.youtube.com/@aiwiththiru/videos', title: /YouTube - Google Chrome/, settleMs: 5000 },
  { name: 'wikipedia-chennai', kind: 'chrome', url: 'https://en.wikipedia.org/wiki/Chennai', title: /Chennai - Wikipedia/ },
  { name: 'notepad-blank', kind: 'notepad', title: /Notepad/ },
  { name: 'explorer-folder', kind: 'explorer', title: /Reports/ },
  { name: 'excel-sheet', kind: 'excel', title: /Excel/, settleMs: 6000 },
];
// The watch page of the newest video is captured after the Videos tab, from the first video link found there.

let chrome: ChildProcess | null = null;
const profile = join(tmp, 'chrome-profile');
async function windowFor(title: RegExp, ms = 20_000): Promise<WindowInfo> {
  return vi.waitFor(async () => { const w = (await h.call<WindowInfo[]>('windows')).find((x) => title.test(x.title) && !x.minimized); if (!w) throw new Error(`no window ${title}`); return w; }, { timeout: ms, interval: 300 });
}
async function read(hwnd: number): Promise<{ elements: UiElement[]; secure: unknown[]; truncated: boolean }> {
  let snap = await h.call('elements', { hwnd });
  for (let i = 0; i < 4 && snap.elements.length < 8; i++) { await sleep(600); snap = await h.call('elements', { hwnd }); }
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
function save(name: string, w: WindowInfo, snap: { elements: UiElement[]; secure: unknown[]; truncated: boolean }, extra: Record<string, unknown> = {}) {
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ name, capturedAt: new Date().toISOString(), active: w, elements: snap.elements, secureCount: snap.secure.length, truncated: snap.truncated, ...extra }, null, 1));
}
const STD_NAV = /^(Home|Gallery|This PC|Desktop|Documents|Downloads|Music|Pictures|Videos|Network|Local Disk.*|Reports|spidy-trials.*|OneDrive.*)$/i;

async function chromeAt(url: string) {
  if (chrome) { spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']); chrome = null; await sleep(1500); }
  chrome = spawn(CHROME, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-session-crashed-bubble', '--hide-crash-restore-bubble', '--disable-sync', '--lang=en-US', '--window-position=0,0', '--window-size=1366,768', url], { detached: false, stdio: 'ignore' });
}

beforeAll(async () => {
  if (!RUN) return;
  requireIdle(); mkdirSync(OUT, { recursive: true });
  expect((await h.start()).hooks).toBe(true);
}, 60_000);
afterAll(() => { if (chrome) spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']); h.stop(); try { rmSync(tmp, { recursive: true, force: true }); } catch { /* chrome may still hold files */ } });

test.skipIf(!RUN)('capture real observations for the planner trials', async () => {
  const done: string[] = [];
  for (const f of FIXTURES) {
    if (ONLY.length && !ONLY.includes(f.name)) continue;
    let w: WindowInfo, extra: Record<string, unknown> = {}, screenshot = f.screenshot !== false;
    if (f.kind === 'chrome') { await chromeAt(f.url!); await sleep(2500); w = await windowFor(f.title); extra.url = f.url; }
    else if (f.kind === 'notepad') { const file = join(tmp, 'notes.txt'); writeFileSync(file, ''); spawn('notepad.exe', [file], { stdio: 'ignore' }); w = await windowFor(/notes - Notepad|notes\.txt/); }
    else if (f.kind === 'explorer') { const dir = join(tmp, 'Reports'); mkdirSync(dir, { recursive: true }); for (const n of ['Budget 2026.xlsx', 'Meeting notes.txt', 'Invoice 104.pdf']) writeFileSync(join(dir, n), ''); spawn('explorer.exe', [dir], { stdio: 'ignore' }); w = await windowFor(/^Reports/); screenshot = false; }
    else { const file = join(tmp, 'Sales.csv'); writeFileSync(file, 'Month,Sales\nJanuary,1200\nFebruary,1500\nMarch,900\n'); spawn(EXCEL, [file], { stdio: 'ignore' }); w = await windowFor(/Sales.*Excel/, 60_000); }
    await sleep(f.settleMs ?? 3000);
    const all = await h.call<WindowInfo[]>('windows'); w = all.find((x) => x.hwnd === w.hwnd) ?? w;
    await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }).catch(() => {}); await sleep(800);
    let snap = await read(w.hwnd);
    if (f.kind === 'explorer') snap = { ...snap, elements: snap.elements.filter((e) => e.role !== 'TreeItem' || STD_NAV.test(e.name.trim())) };
    if (f.kind === 'notepad') { const other = snap.elements.filter((e) => e.role === 'TabItem' && !/notes/i.test(e.name)); if (other.length) { screenshot = false; snap = { ...snap, elements: snap.elements.filter((e) => !other.includes(e)) }; } }
    if (screenshot) shot(w.rect, join(OUT, `${f.name}.png`));
    save(f.name, w, snap, { ...extra, screenshot });
    done.push(`${f.name}: ${snap.elements.length} elements, "${w.title}"`);
    // The newest video's watch page, from the Videos tab's first video link.
    if (f.name === 'youtube-channel-videos') {
      const link = snap.elements.find((e) => e.role === 'Hyperlink' && /\/watch\?v=/.test(e.value ?? ''));
      if (link?.value) {
        for (const [n, u] of [['youtube-watch-latest', link.value]] as const) {
          await chromeAt(u); await sleep(3000); let ww = await windowFor(/YouTube - Google Chrome/); await sleep(6000);
          ww = (await h.call<WindowInfo[]>('windows')).find((x) => x.hwnd === ww.hwnd) ?? ww; await h.act('focusWindow', h.epoch, { hwnd: ww.hwnd }).catch(() => {}); await sleep(800);
          const s2 = await read(ww.hwnd); shot(ww.rect, join(OUT, `${n}.png`)); save(n, ww, s2, { url: u, screenshot: true }); done.push(`${n}: ${s2.elements.length} elements, "${ww.title}"`);
        }
      }
    }
    if (f.kind !== 'chrome') await h.call('test.closeWindow', { hwnd: w.hwnd }).catch(() => {});
    if (f.kind === 'excel' || f.kind === 'notepad') { await sleep(1500); const left = (await h.call<WindowInfo[]>('windows')).filter((x) => /Save|Microsoft Excel|Notepad/.test(x.title) && x.process.toLowerCase().match(/excel|notepad/)); for (const d of left) if (!/Save/.test(d.title)) continue; }
  }
  if (chrome) { spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F']); chrome = null; }
  writeFileSync(join(OUT, 'capture-log.json'), JSON.stringify({ at: new Date().toISOString(), done }, null, 1));
  console.log(done.join('\n'));
  expect(done.length).toBeGreaterThan(0);
}, 600_000);
void existsSync;
