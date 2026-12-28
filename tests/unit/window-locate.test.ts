import { describe, expect, test } from 'vitest';
import type { WindowInfo } from '../../src/shared/types';
import { browserPage, checkWindow, chooseWindow, frontWindow, isWindowOf, otherWindows, rejects, waitForWindow, windowDiff, windowEvents, WindowHandle, windowOfApp } from '../../src/main/windows/locate';

const W = (o: Partial<WindowInfo> & { hwnd: number }): WindowInfo => ({ title: '', process: 'app', pid: 1, className: 'C', minimized: false, foreground: false, rect: [0, 0, 800, 600], exe: 'C:\\x\\app.exe', visible: true, monitor: '\\\\.\\DISPLAY1', ...o });
const chromeA = W({ hwnd: 1, pid: 10, process: 'chrome', exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', className: 'Chrome_WidgetWin_1', title: 'Google - Google Chrome' });
const chromeB = W({ hwnd: 2, pid: 20, process: 'chrome', exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', className: 'Chrome_WidgetWin_1', title: '404 Not Found - Google Chrome', foreground: true });
const edge = W({ hwnd: 3, pid: 30, process: 'msedge', exe: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', className: 'Chrome_WidgetWin_1', title: 'Bing - Microsoft Edge' });
const notepad = W({ hwnd: 4, pid: 40, process: 'Notepad', exe: 'C:\\Windows\\System32\\notepad.exe', className: 'Notepad', title: 'notes - Notepad' });
const explorer = W({ hwnd: 5, pid: 50, process: 'explorer', exe: 'C:\\Windows\\explorer.exe', className: 'CabinetWClass', title: 'Reports' });
const mini = W({ hwnd: 6, pid: 60, process: 'EXCEL', className: 'XLMAIN', title: 'Sales - Excel', minimized: true, rect: [-32000, -32000, 160, 28] });
const list = [chromeB, chromeA, edge, notepad, explorer, mini];

describe('windows/locate: identification by process, image, class and handle, not by the title alone', () => {
  test('two Chrome windows: the launched process picks the right one whatever its title says', () => {
    const r = chooseWindow(list, { pid: 20, exe: 'chrome.exe', className: 'Chrome_WidgetWin_1' });
    expect(r.ok && r.window.hwnd).toBe(2);
    // The page title is only a ranking hint: a 404 page is still the same browser window, reported with titleMatched false.
    const t = chooseWindow(list, { pid: 20, title: /YouTube/ }); expect(t.ok && t.window.hwnd).toBe(2); expect(t.ok && t.titleMatched).toBe(false);
  });
  test('title required: not found, with the near candidates and why each was rejected', () => {
    const r = chooseWindow(list, { process: 'chrome', title: /YouTube/, titleRequired: true });
    expect(r.ok).toBe(false); if (r.ok) return; expect(r.error).toBe('not_found'); expect(r.near.some((n) => n.why.includes('title does not match'))).toBe(true);
  });
  test('ambiguous when one window is required and several fit', () => {
    const r = chooseWindow(list, { process: 'chrome' }, { pick: 'only' }); expect(r.ok).toBe(false); if (!r.ok) expect(r.error).toBe('ambiguous');
    const one = chooseWindow(list, { process: 'chrome', title: /^Google/ }, { pick: 'only' }); expect(one.ok && one.window.hwnd).toBe(1);
  });
  test('Edge and Chrome share a window class; the image path tells them apart', () => {
    expect(chooseWindow(list, { className: 'Chrome_WidgetWin_1', exe: /msedge\.exe$/i }).ok && chooseWindow(list, { exe: 'msedge.exe' })).toMatchObject({ window: { hwnd: 3 } });
  });
  test('Notepad, File Explorer (class CabinetWClass, title is the folder), minimized Excel', () => {
    expect(chooseWindow(list, { exe: 'notepad.exe' })).toMatchObject({ ok: true, window: { hwnd: 4 } });
    expect(chooseWindow(list, { process: 'explorer', className: 'CabinetWClass' })).toMatchObject({ ok: true, window: { hwnd: 5 } });
    expect(chooseWindow(list, { process: 'EXCEL' }).ok).toBe(false);
    expect(chooseWindow(list, { process: 'EXCEL', minimized: 'include' })).toMatchObject({ ok: true, window: { hwnd: 6 } });
    expect(rejects(mini, { process: 'EXCEL' })).toContain('minimized');
  });
  test('a window that opened since a launch (newSince), and tiers of preference', () => {
    expect(chooseWindow(list, { newSince: [1, 2, 3, 4, 6], minimized: 'include' })).toMatchObject({ ok: true, window: { hwnd: 5 } });
    const r = chooseWindow(list, { process: /^(chrome|msedge)$/ }, { prefer: [{ where: (w) => w.foreground }, { process: /^chrome$/ }] }); expect(r.ok && r.window.hwnd).toBe(2);
  });
  test('the front window skips SPIDY\'s own processes', () => {
    expect(frontWindow(list)?.hwnd).toBe(2); expect(frontWindow(list, [20])?.hwnd).toBe(1);
    expect(isWindowOf(notepad, 'notepad')).toBe(true); expect(isWindowOf(chromeA, 'notepad')).toBe(false);
  });
});

describe('windows/locate: state changes and stale handles', () => {
  test('moved, resized, maximized, minimized/restored, title, monitor', () => {
    expect(windowDiff(notepad, { ...notepad, rect: [50, 0, 800, 600] })).toEqual(['moved']);
    expect(windowDiff(notepad, { ...notepad, rect: [0, 0, 1000, 600] })).toEqual(['resized']);
    expect(windowDiff(notepad, { ...notepad, maximized: true, rect: [0, 0, 1920, 1040] })).toEqual(['maximized', 'resized']);
    expect(windowDiff(notepad, { ...notepad, minimized: true, rect: [-32000, -32000, 160, 28] })).toEqual(['minimized']);
    expect(windowDiff(notepad, { ...notepad, title: 'notes* - Notepad', monitor: '\\\\.\\DISPLAY2' })).toEqual(['title changed', 'monitor changed']);
  });
  test('a handle that closed, or now names a window of another process, is never used', () => {
    expect(checkWindow(notepad, null)).toMatchObject({ ok: false, state: 'closed' });
    expect(checkWindow(notepad, { ...notepad, pid: 99 })).toMatchObject({ ok: false, state: 'reused' });
    expect(checkWindow(notepad, { ...notepad, minimized: true })).toMatchObject({ ok: false, state: 'minimized' });
    expect(checkWindow(notepad, { ...notepad, minimized: true }, { allowMinimized: true }).ok).toBe(true);
    expect(checkWindow(notepad, { ...notepad, rect: [10, 10, 800, 600] })).toMatchObject({ ok: true, changed: ['moved'] });
  });
  test('opened, closed, changed and foreground events between two lists', () => {
    const ev = windowEvents([chromeA, notepad], [{ ...chromeA, foreground: true, rect: [5, 0, 800, 600] }, explorer]);
    expect(ev.map((e) => `${e.kind}:${e.hwnd}`).sort()).toEqual(['changed:1', 'closed:4', 'foreground:1', 'opened:5']);
  });
  test('waitForWindow: retries until the window appears; waits for the page title; stops on cancel; times out with a reason', async () => {
    let n = 0; const later = async () => (++n < 3 ? [notepad] : [notepad, { ...chromeB, title: n < 5 ? 'Loading - Google Chrome' : 'YouTube - Google Chrome' }]);
    const r = await waitForWindow(later, { pid: 20, title: /YouTube/ }, { intervalMs: 5, timeoutMs: 2000, titleWaitMs: 1000 });
    expect(r.ok && r.window.title).toBe('YouTube - Google Chrome'); expect(n).toBeGreaterThanOrEqual(5);
    const c = new AbortController(); c.abort(); expect(await waitForWindow(async () => [], { pid: 1 }, { signal: c.signal })).toMatchObject({ ok: false, error: 'cancelled' });
    expect(await waitForWindow(async () => [notepad], { pid: 77 }, { intervalMs: 5, timeoutMs: 40 })).toMatchObject({ ok: false, error: 'timeout' });
  });
});

describe('windows/locate: browser page check (YouTube regression: a 404 is an error page, not a missing window)', () => {
  const bar = (v: string) => ({ role: 'Edit', value: v, rect: [100, 40, 600, 30] as [number, number, number, number] });
  const content = (n: number) => Array.from({ length: n }, (_, i) => ({ role: 'Hyperlink', rect: [50, 200 + i * 30, 300, 20] as [number, number, number, number] }));
  test('ready: address bar holds the address, title is not an error, web content is exposed', () => {
    expect(browserPage({ ...chromeB, title: 'YouTube - Google Chrome' }, [bar('youtube.com'), ...content(8)], 'https://www.youtube.com/')).toMatchObject({ ok: true, state: 'ready' });
    expect(browserPage({ ...chromeB, title: 'AI with Thiru - YouTube - Google Chrome' }, [bar('youtube.com/results?search_query=AI+with+Thiru'), ...content(8)], 'https://www.youtube.com/results?search_query=AI+with+Thiru')).toMatchObject({ ok: true });
  });
  test('a 404 page is named as one; only the toolbar exposed is still loading; another address is not this page', () => {
    expect(browserPage(chromeB, [bar('youtube.com/@aiwiththiru'), ...content(8)], 'https://www.youtube.com/@aiwiththiru')).toMatchObject({ ok: false, state: 'error page' });
    expect(browserPage({ ...chromeB, title: 'YouTube - Google Chrome' }, [bar('youtube.com')], 'https://www.youtube.com/')).toMatchObject({ ok: false, state: 'loading', content: 0 });
    expect(browserPage({ ...chromeB, title: 'Google - Google Chrome' }, [bar('google.com'), ...content(8)], 'https://www.youtube.com/')).toMatchObject({ ok: false, state: 'other address' });
  });
});

describe('windows/locate: app windows, own windows and remembered handles', () => {
  test('windowOfApp: by process or image, never SPIDY\'s own window, the one in front first', () => {
    const own = W({ hwnd: 9, pid: 99, process: 'SPIDY COMPUTER', title: 'Notepad tips - SPIDY COMPUTER' });
    const n2 = W({ hwnd: 7, pid: 41, process: 'Notepad', exe: 'C:\\Windows\\System32\\notepad.exe', className: 'Notepad', title: 'b - Notepad', foreground: true });
    expect(windowOfApp([own, notepad, n2], 'notepad', [99])?.hwnd).toBe(7);
    expect(windowOfApp([own, notepad], 'notepad.exe', [99])?.hwnd).toBe(4);
    // A Chrome tab whose page mentions Notepad is not Notepad.
    expect(windowOfApp([W({ hwnd: 8, process: 'chrome', title: 'Notepad download - Google Chrome' })], 'notepad')).toBeNull();
    expect(windowOfApp(list, 'excel')?.hwnd).toBe(6); // minimized still counts as open
  });
  test('otherWindows drops SPIDY\'s processes only', () => { expect(otherWindows(list, [10, 20]).map((w) => w.hwnd)).toEqual([3, 4, 5, 6]); });
  test('WindowHandle: follows moves and title changes, refuses a closed or reused handle', () => {
    const h = new WindowHandle(4); expect(h.follow(notepad).ok).toBe(true);
    const moved = h.follow({ ...notepad, rect: [50, 50, 800, 600], title: 'x - Notepad' }); expect(moved.ok && moved.changed).toEqual(['moved', 'title changed']);
    const reused = h.follow({ ...notepad, pid: 77, process: 'calc', className: 'ApplicationFrameWindow' }); expect(!reused.ok && reused.state).toBe('reused');
    expect(new WindowHandle(4).follow(null)).toMatchObject({ ok: false, state: 'closed' });
    const h2 = new WindowHandle(4); h2.follow(notepad); expect(h2.follow(undefined)).toMatchObject({ ok: false, state: 'closed' });
  });
});
