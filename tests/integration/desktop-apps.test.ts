import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Helper } from '../../src/main/helper';
import { waitForWindow } from '../../src/main/windows/locate';
import { requireIdle } from './idle';
import type { Rect, UiElement, WindowInfo } from '../../src/shared/types';

// REAL apps on this laptop, driven only through the native helper (the same calls the agent makes): Notepad on a temporary
// file this test creates and deletes, and Windows Calculator. Results are read back independently of the helper: the file's
// bytes on disk, and Windows UI Automation from a separate PowerShell process. Nothing of the person's is opened or typed
// into: Notepad gets our own temporary file (the window title is checked before every keystroke), and Calculator is closed
// again only if this test opened it. Leave the computer alone while this runs (about 40 seconds).
// Results: test-results/desktop-apps.json.
const h = new Helper(resolve('resources/bin/spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' });
const dir = mkdtempSync(join(tmpdir(), 'spidy-apps-')), doc = join(dir, `spidy-doc-${Date.now()}.txt`), long = join(dir, `spidy-scroll-${Date.now()}.txt`);
const report: Record<string, unknown> = { at: new Date().toISOString() }; const opened: number[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mid = (r: Rect) => ({ x: Math.round(r[0] + r[2] / 2), y: Math.round(r[1] + r[3] / 2) });
const ps = (script: string) => execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 20_000 }).trim();
const UIA = 'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $A=[Windows.Automation.AutomationElement];';
/** A window by a condition, through the common module (windows/locate.ts waitForWindow): retried, typed failure. */
const windowBy = async (f: (w: WindowInfo) => boolean, timeout = 15_000) => { const r = await waitForWindow(() => h.call<WindowInfo[]>('windows'), { where: f, minimized: 'include', minSize: [0, 0] }, { timeoutMs: timeout }); if (!r.ok) throw new Error(`${r.error}: ${r.detail}`); return r.window; };
const els = async (hwnd: number) => (await h.call<{ elements: UiElement[] }>('elements', { hwnd })).elements;
/** The text area of a Notepad window: the largest Document or Edit control. */
const editor = async (hwnd: number) => (await els(hwnd)).filter((e) => (e.role === 'Document' || e.role === 'Edit') && !e.password).sort((a, b) => b.rect[2] * b.rect[3] - a.rect[2] * a.rect[3])[0];
/** Every keystroke into Notepad first checks that the window in front is the one showing OUR file. */
async function ours(file: string): Promise<WindowInfo> {
  const w = await windowBy((x) => x.process.toLowerCase() === 'notepad' && x.title.includes(basename(file, '.txt')));
  await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }); const front = (await h.call<WindowInfo[]>('windows')).find((x) => x.foreground);
  expect(front?.title ?? '').toContain(basename(file, '.txt')); return w;
}
const notepadPids = () => ps('(Get-Process notepad -ErrorAction SilentlyContinue).Id -join ","').split(',').filter(Boolean).map(Number);
let notepadBefore: number[] = [], calcBefore = false;

beforeAll(async () => {
  requireIdle(); expect((await h.start()).hooks).toBe(true);
  notepadBefore = notepadPids(); calcBefore = (await h.call<WindowInfo[]>('windows')).some((w) => w.title === 'Calculator');
  writeFileSync(doc, ''); writeFileSync(long, Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\r\n'));
}, 80_000);
afterAll(async () => {
  for (const f of [doc, long]) { try { const w = (await h.call<WindowInfo[]>('windows')).find((x) => x.process.toLowerCase() === 'notepad' && x.title.includes(basename(f, '.txt'))); if (w) { await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }).catch(() => {}); await h.act('press', h.epoch, { keys: 'ctrl+w', bound: w.hwnd }).catch(() => {}); } } catch { /* already gone */ } }
  await sleep(600);
  // Close Notepad only if this test started it (a Notepad of the person's keeps running).
  if (!notepadBefore.length) for (const pid of notepadPids()) try { process.kill(pid); } catch { /* gone */ }
  for (const hwnd of opened) await h.call('test.closeWindow', { hwnd }).catch(() => {});
  h.stop(); rmSync(dir, { recursive: true, force: true });
  mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/desktop-apps.json', JSON.stringify(report, null, 2));
});

test('CMP-08 document workflow in real Notepad: type, select, edit, save; the file on disk is exact', async () => {
  const t0 = Date.now(); spawn('notepad.exe', [doc], { detached: true, stdio: 'ignore' }).unref();
  let w = await ours(doc); const ed = await editor(w.hwnd); expect(ed).toBeTruthy();
  await h.act('click', h.epoch, { ...mid(ed.rect), bound: w.hwnd, speed: 3 });
  w = await ours(doc); await h.act('type', h.epoch, { text: 'alpha beta gamma', bound: w.hwnd });
  // Select the first word with the keyboard and replace it: Home, Ctrl+Shift+Right selects "alpha ".
  await h.act('press', h.epoch, { keys: 'home', bound: w.hwnd }); await h.act('press', h.epoch, { keys: 'ctrl+shift+right', bound: w.hwnd });
  w = await ours(doc); await h.act('type', h.epoch, { text: 'ALPHA ', bound: w.hwnd });
  await h.act('press', h.epoch, { keys: 'end', bound: w.hwnd }); await h.act('type', h.epoch, { text: ' done', bound: w.hwnd });
  await h.act('press', h.epoch, { keys: 'ctrl+s', bound: w.hwnd });
  await vi.waitFor(() => expect(readFileSync(doc, 'utf8').replace(/^\uFEFF/, '')).toBe('ALPHA beta gamma done'), { timeout: 6000, interval: 200 });
  report.document = { ok: true, ms: Date.now() - t0, file: 'temporary, deleted after the test', content: readFileSync(doc, 'utf8') };
}, 60_000);

test('CMP-05 scrolling a real app: the mouse wheel moves Notepad\'s view of a 400-line file', async () => {
  spawn('notepad.exe', [long], { detached: true, stdio: 'ignore' }).unref();
  const w = await ours(long); await h.act('press', h.epoch, { keys: 'ctrl+home', bound: w.hwnd }); await sleep(300);
  // Notepad's editor has no scroll pattern, so the first line in view is read through the text pattern's visible range.
  const top = () => { const s = ps(`${UIA} $w=$A::FromHandle([IntPtr]${w.hwnd}); $d=$w.FindFirst('Descendants',(New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,[Windows.Automation.ControlType]::Document))); if(!$d){$d=$w.FindFirst('Descendants',(New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)))}; $d.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).GetVisibleRanges()[0].GetText(40)`); return Number(/line (\d+)/.exec(s)?.[1] ?? NaN); };
  const before = top(); expect(before).toBe(1); const ed = await editor(w.hwnd);
  await h.act('scroll', h.epoch, { ...mid(ed.rect), dx: 0, dy: 1200, bound: w.hwnd, speed: 3 });
  const after = await vi.waitFor(() => { const p = top(); expect(p).toBeGreaterThan(before); return p; }, { timeout: 4000, interval: 250 });
  report.scroll = { firstLineInViewBefore: before, firstLineInViewAfter: after };
  await h.act('press', h.epoch, { keys: 'ctrl+w', bound: (await ours(long)).hwnd }); // its tab closes (unchanged, so no question)
}, 60_000);

test('CMP-06 / CMP-07 app navigation and cross-app work: open Calculator by name, compute, carry the answer into Notepad', async () => {
  const t0 = Date.now();
  const apps = await h.call<{ name: string; id: string }[]>('apps'); const calc = apps.find((a) => a.name === 'Calculator'); expect(calc).toBeTruthy(); report.calculatorAppId = calc!.id;
  await h.act('launch', h.epoch, { appId: calc!.id });
  const cw = await windowBy((x) => x.title === 'Calculator', 45_000); if (!calcBefore) opened.push(cw.hwnd);
  const openMs = Date.now() - t0;
  await h.act('focusWindow', h.epoch, { hwnd: cw.hwnd }); await sleep(500);
  await h.act('press', h.epoch, { keys: 'esc', bound: cw.hwnd }); // clear whatever was there
  await h.act('type', h.epoch, { text: '12*3=', bound: cw.hwnd });
  const display = await vi.waitFor(() => { const s = ps(`${UIA} $w=$A::FromHandle([IntPtr]${cw.hwnd}); $w.FindFirst('Descendants',(New-Object Windows.Automation.PropertyCondition($A::AutomationIdProperty,'CalculatorResults'))).Current.Name`); expect(s).toMatch(/\b36\b/); return s; }, { timeout: 5000, interval: 250 });
  // Across to the other app: the answer goes into our Notepad document, after the earlier text. Notepad's title shows only
  // the tab in front, so our document's tab is brought to the front first (opening the same file again selects its tab).
  spawn('notepad.exe', [doc], { detached: true, stdio: 'ignore' }).unref(); const w = await ours(doc); await h.act('press', h.epoch, { keys: 'ctrl+end', bound: w.hwnd }); await h.act('type', h.epoch, { text: ' = 36', bound: w.hwnd }); await h.act('press', h.epoch, { keys: 'ctrl+s', bound: w.hwnd });
  await vi.waitFor(() => expect(readFileSync(doc, 'utf8').replace(/^\uFEFF/, '')).toBe('ALPHA beta gamma done = 36'), { timeout: 6000, interval: 200 });
  report.crossApp = { ok: true, calculatorOpenMs: openMs, display, totalMs: Date.now() - t0 };
}, 90_000);

test('CMP-08 spreadsheet: what is installed', () => {
  const excel = ['C:/Program Files/Microsoft Office/Office16/EXCEL.EXE', 'C:/Program Files (x86)/Microsoft Office/Office16/EXCEL.EXE', 'C:/Program Files/Microsoft Office/root/Office16/EXCEL.EXE'].find(existsSync) ?? null;
  const calc = ['C:/Program Files/LibreOffice/program/scalc.exe', 'C:/Program Files (x86)/LibreOffice/program/scalc.exe'].find(existsSync) ?? null;
  report.spreadsheet = { excel, libreOfficeCalc: calc, note: 'Excel 2016 is present but not activated on this laptop (it opens the Office Activation Wizard); no spreadsheet workflow is claimed.' };
  expect(true).toBe(true);
});
