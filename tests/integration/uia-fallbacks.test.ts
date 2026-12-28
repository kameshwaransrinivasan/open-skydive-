import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Helper } from '../../src/main/helper';
import { waitForWindow } from '../../src/main/windows/locate';
import { requireIdle } from './idle';
import { closeActivationWizard } from './office';
import type { UiElement, WindowInfo } from '../../src/shared/types';

/**
 * The helper's handling of controls UI Automation describes poorly (gate: SPIDY_WINDOWS=1), on real apps:
 * - Explorer's navigation pane: a tree whose root item ("Desktop") is hidden and off screen; its visible items (Home,
 *   Downloads, This PC…) are under it, so the walk goes into a hidden tree root without listing it;
 * - Excel's Name Box (no name in UIA, MSAA or a label): named from the helper's KnownNames table;
 * - a spreadsheet grid that lists only filled cells: the empty cells next to the data inferred from the measured rows
 *   and columns, and the selected cell marked.
 * - popup menus (Windows 11 Notepad's XAML File menu, System Information's Win32 #32768 File menu): listed as menu windows and read with their items.
 * Temporary folder, text file and CSV only; Excel, Notepad and System Information processes this test started are ended by pid afterwards. Results: test-results/uia-fallbacks.json.
 */
const RUN = process.env.SPIDY_WINDOWS === '1';
const h = new Helper(resolve('resources/bin/spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' });
const tmp = mkdtempSync(join(tmpdir(), 'spidy-uia-')), report: Record<string, unknown> = { at: new Date().toISOString() };
const EXCEL = 'C:/Program Files/Microsoft Office/Office16/EXCEL.EXE';
const list = () => h.call<WindowInfo[]>('windows');
const els = async (hwnd: number) => (await h.call<{ elements: (UiElement & { source?: string; inferred?: boolean })[] }>('elements', { hwnd })).elements;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pidsOf = (name: string) => spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process ${name} -ErrorAction SilentlyContinue).Id -join ','`], { encoding: 'utf8' }).stdout.trim().split(',').filter(Boolean).map(Number);
async function find(q: Parameters<typeof waitForWindow>[1], o: Parameters<typeof waitForWindow>[2] = {}) { const r = await waitForWindow(list, q, { timeoutMs: 40_000, stableMs: 500, ...o }); if (!r.ok) throw new Error(`${r.error}: ${r.detail}`); return r.window; }

beforeAll(async () => { if (!RUN) return; requireIdle(); expect((await h.start()).hooks).toBe(true); }, 60_000);
afterAll(async () => { h.stop(); try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Excel may hold the file */ } if (RUN) { mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/uia-fallbacks.json', JSON.stringify(report, null, 1)); } });

describe.runIf(RUN)('helper: hidden tree roots, known names, spreadsheet cells', () => {
  test('File Explorer: the navigation pane items (Home, This PC, Downloads…) are listed with their places', async () => {
    const dir = join(tmp, 'Nav Pane Test'); mkdirSync(dir); const before = (await list()).map((w) => w.hwnd);
    spawn('explorer.exe', [dir], { stdio: 'ignore' });
    const w = await find({ exe: /explorer\.exe$/i, className: 'CabinetWClass', newSince: before, title: /Nav Pane Test/, titleRequired: true });
    try {
      await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }); await sleep(800);
      // The pane fills in shortly after the window appears: read again for up to 8 s.
      let all = await els(w.hwnd), tree = all.filter((e) => e.role === 'TreeItem');
      for (let i = 0; i < 8 && !tree.length; i++) { await sleep(1000); all = await els(w.hwnd); tree = all.filter((e) => e.role === 'TreeItem'); }
      report.explorerRoles = all.reduce((m, e) => ({ ...m, [e.role]: (m[e.role] ?? 0) + 1 }), {} as Record<string, number>); report.explorerCount = all.length;
      const raw = await h.call<{ truncated: boolean; ms: number; timedOut?: boolean; elements: unknown[] }>('elements', { hwnd: w.hwnd }); report.explorerRead = { truncated: raw.truncated, ms: raw.ms, timedOut: raw.timedOut, n: raw.elements.length };
      report.explorer = tree.map((e) => ({ name: e.name, rect: e.rect, source: e.source, state: e.state }));
      for (const n of [/^Home$/, /^This PC$/, /^Downloads$/]) expect(tree.some((e) => n.test(e.name)), `${n} in ${tree.map((e) => e.name).join(', ')}`).toBe(true);
      // Inside the window, on screen, and inside the navigation pane's column (left of the file list).
      for (const e of tree) { expect(e.rect[0]).toBeGreaterThanOrEqual(w.rect[0]); expect(e.rect[1]).toBeGreaterThanOrEqual(w.rect[1]); expect(e.rect[0] + e.rect[2]).toBeLessThanOrEqual(w.rect[0] + w.rect[2]); }
    } finally { await h.call('test.closeWindow', { hwnd: w.hwnd }).catch(() => {}); }
  }, 90_000);

  test.runIf(existsSync(EXCEL))('Excel: the Name Box is named; filled cells carry values; B5 next to A1:B4 is offered as an empty cell; A1 is the selected cell', async () => {
    const csv = join(tmp, 'SpidyCells.csv'); writeFileSync(csv, 'Month,Sales\r\nJanuary,1200\r\nFebruary,1500\r\nMarch,900\r\n');
    const running = new Set(pidsOf('EXCEL'));
    spawn(EXCEL, [csv], { stdio: 'ignore' });
    try {
    const w = await find({ exe: /excel\.exe$/i, className: 'XLMAIN', title: /SpidyCells/, titleRequired: true }, { timeoutMs: 60_000 });
    try {
      // The activation wizard of this unactivated Office (see SUPPORTED_APPLICATIONS_ACCEPTANCE_REPORT.md) is closed.
      await closeActivationWizard(list, (hwnd) => h.call('test.closeWindow', { hwnd }), w.pid);
      await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }); await sleep(1200);
      const es = await els(w.hwnd), cells = es.filter((e) => e.role === 'DataItem');
      report.excel = { nameBox: es.filter((e) => e.name === 'Name Box').map((e) => ({ role: e.role, automationId: e.automationId, rect: e.rect })), cells: cells.map((e) => ({ name: e.name, value: e.value, inferred: e.inferred, state: e.state, rect: e.rect })) };
      expect(es.some((e) => e.name === 'Name Box' && (e.role === 'ComboBox' || e.role === 'Edit'))).toBe(true);
      const cell = (n: string) => cells.find((e) => e.name === n);
      expect(cell('B4')?.value).toBe('900'); expect(cell('A1')?.state).toBe('Selected');
      const b5 = cell('B5'), b4 = cell('B4')!; expect(b5?.inferred).toBe(true); expect(b5?.value).toBe('');
      // B5 is directly below B4: same column, next row.
      expect(Math.abs(b5!.rect[0] - b4.rect[0])).toBeLessThanOrEqual(1); expect(Math.abs(b5!.rect[1] - (b4.rect[1] + b4.rect[3]))).toBeLessThanOrEqual(2);
      expect(cell('C1')?.inferred).toBe(true);
    } finally { await h.call('test.closeWindow', { hwnd: w.hwnd }).catch(() => {}); await sleep(1500); }
    // Every Excel process started during this test is ended by pid, pass or fail; never one that was running before.
    } finally { for (const pid of pidsOf('EXCEL')) if (!running.has(pid)) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']); }
  }, 120_000);

  test('popup menus: Notepad\'s File menu (XAML) and System Information\'s File menu (Win32 #32768) are listed as menus, with their items read with the window', async () => {
    const file = join(tmp, 'spidy-menu.txt'); writeFileSync(file, 'menu test\r\n'); const before = (await list()).map((w) => w.hwnd), started = new Set(pidsOf('Notepad'));
    spawn('notepad.exe', [file], { stdio: 'ignore' });
    const w = await find({ process: /^notepad$/i, newSince: before, title: /spidy-menu/, titleRequired: true });
    const shown = async (ms = 5000) => { const end = Date.now() + ms; for (;;) { const ms2 = (await list()).filter((x) => x.menu && x.pid === w.pid); if (ms2.length || Date.now() > end) return ms2; await sleep(200); } };
    const gone = async (ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (!(await list()).some((x) => x.menu && x.pid === w.pid)) return true; await sleep(200); } return false; };
    try {
      await h.act('focusWindow', h.epoch, { hwnd: w.hwnd }); await sleep(800);
      expect((await list()).some((x) => x.menu && x.pid === w.pid), 'no menu open before').toBe(false);
      // 1. The File menu from the menu bar, opened by a real click on the File item SPIDY reads.
      const fileItem = (await els(w.hwnd)).find((e) => e.role === 'MenuItem' && e.name === 'File'); expect(fileItem, 'File in the menu bar').toBeTruthy();
      await h.act('click', h.epoch, { x: fileItem!.rect[0] + Math.round(fileItem!.rect[2] / 2), y: fileItem!.rect[1] + Math.round(fileItem!.rect[3] / 2), bound: w.hwnd });
      const open = await shown(); expect(open.length, 'a popup menu window of Notepad is listed').toBeGreaterThan(0);
      const menus = await h.call<{ hwnd: number; pid: number; className: string; rect: number[]; items: { name: string; rect: number[] }[] }[]>('menus', { pid: w.pid });
      const read = await els(w.hwnd), popup = read.find((e) => e.role === 'Menu' && (e as UiElement & { popup?: boolean }).popup);
      const items = read.filter((e) => e.role === 'MenuItem' && popup && e.rect[1] >= popup.rect[1] && e.rect[1] < popup.rect[1] + popup.rect[3]).map((e) => e.name);
      report.fileMenu = { window: open.map((x) => ({ className: x.className, title: x.title, rect: x.rect })), menus: menus.map((m) => ({ className: m.className, rect: m.rect, items: m.items.map((i) => i.name) })), popup: popup?.rect, items };
      expect(menus.some((m) => m.items.some((i) => /^Save as/i.test(i.name))), 'menus lists Save as').toBe(true);
      expect(items.some((n) => /^Save as/i.test(n)), `items read with the window: ${items.join(', ')}`).toBe(true);
      // The window list SPIDY plans with still has Notepad in front, not the menu.
      expect((await list()).find((x) => x.foreground && !x.menu)?.pid).toBe(w.pid);
      await h.act('press', h.epoch, { keys: 'escape', bound: w.hwnd }); expect(await gone(), 'the File menu closed').toBe(true);
      // 2. A classic Win32 popup menu (#32768): System Information's File menu (an MFC menu bar), opened the same way.
      const before2 = (await list()).map((x) => x.hwnd), info0 = new Set(pidsOf('msinfo32')); spawn('msinfo32.exe', [], { stdio: 'ignore' });
      const m = await find({ exe: /msinfo32\.exe$/i, newSince: before2, title: /System Information/, titleRequired: true });
      try {
        await h.act('focusWindow', h.epoch, { hwnd: m.hwnd }); await sleep(800);
        const mf = (await els(m.hwnd)).find((e) => e.role === 'MenuItem' && e.name === 'File'); expect(mf, 'File in the System Information menu bar').toBeTruthy();
        await h.act('click', h.epoch, { x: mf!.rect[0] + Math.round(mf!.rect[2] / 2), y: mf!.rect[1] + Math.round(mf!.rect[3] / 2), bound: m.hwnd });
        const end = Date.now() + 5000; let sys: WindowInfo[] = []; while (Date.now() < end && !sys.length) { sys = (await list()).filter((x) => x.menu && x.pid === m.pid); if (!sys.length) await sleep(200); }
        const read = await els(m.hwnd), popup = read.find((e) => e.role === 'Menu' && (e as UiElement & { popup?: boolean }).popup);
        const items = read.filter((e) => e.role === 'MenuItem' && popup && e.rect[1] >= popup.rect[1] && e.rect[1] < popup.rect[1] + popup.rect[3]).map((e) => e.name);
        report.win32Menu = { window: sys.map((x) => ({ className: x.className, title: x.title, rect: x.rect })), popup: popup?.rect, items };
        expect(sys.some((x) => x.className === '#32768'), `menu window class: ${sys.map((x) => x.className).join(', ')}`).toBe(true);
        expect(items.some((n) => /^Exit$/.test(n)) && items.some((n) => /^Print/.test(n)), `items: ${items.join(', ')}`).toBe(true);
        await h.act('press', h.epoch, { keys: 'escape', bound: m.hwnd }); await sleep(300);
        expect((await list()).some((x) => x.menu && x.pid === m.pid), 'the File menu closed').toBe(false);
      } finally {
        await h.call('test.closeWindow', { hwnd: m.hwnd }).catch(() => {}); await sleep(800);
        for (const pid of pidsOf('msinfo32')) if (!info0.has(pid)) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
      }
    } finally {
      await h.call('test.closeWindow', { hwnd: w.hwnd }).catch(() => {}); await sleep(800);
      for (const pid of pidsOf('Notepad')) if (!started.has(pid)) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
    }
  }, 90_000);
});
