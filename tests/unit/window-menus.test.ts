import { describe, expect, test } from 'vitest';
import type { UiElement, WindowInfo } from '../../src/shared/types';
import { chooseWindow, frontWindow, openMenus, otherWindows, windowEvents } from '../../src/main/windows/locate';
import { detectChange, lookState } from '../../src/main/agent/changes';

// Popup menus as the helper reports them: a Win32 drop-down/context menu is an untitled top-level window of class #32768,
// a Windows 11 XAML menu flyout is an untitled windowed popup; both are listed with `menu: true`. Their items come in the
// window's element list first: the popup itself (role Menu, popup: true), then its MenuItems.
const W = (o: Partial<WindowInfo> & { hwnd: number }): WindowInfo => ({ title: '', process: 'app', pid: 1, className: 'C', minimized: false, foreground: false, rect: [0, 0, 800, 600], exe: 'C:\\x\\app.exe', visible: true, monitor: '\\\\.\\DISPLAY1', ...o });
const notepad = W({ hwnd: 4, pid: 40, process: 'Notepad', exe: 'C:\\Windows\\System32\\notepad.exe', className: 'Notepad', title: 'notes - Notepad', foreground: true, rect: [100, 100, 900, 700] });
const editor = W({ hwnd: 7, pid: 70, process: 'wordpad', className: 'WordPadClass', title: 'doc - WordPad', rect: [0, 0, 1000, 800] });
const win32Menu = W({ hwnd: 90, pid: 40, process: 'Notepad', className: '#32768', menu: true, rect: [110, 150, 240, 300] });
const xamlMenu = W({ hwnd: 91, pid: 70, process: 'wordpad', className: 'Microsoft.UI.Content.PopupWindowSiteBridge', menu: true, rect: [20, 60, 260, 320] });
const E = (role: string, name: string, rect: [number, number, number, number], extra: Partial<UiElement> = {}): UiElement => ({ id: `1.${name}`, role, name, rect, enabled: true, ...extra });

describe('windows/locate: open popup menus are listed but are never the window asked for', () => {
  const list = [win32Menu, notepad, xamlMenu, editor];
  test('chooseWindow never returns a menu, even for a query only a menu window would fit first', () => {
    const r = chooseWindow(list, { pid: 40 }); expect(r.ok && r.window.hwnd).toBe(4);
    expect(chooseWindow([win32Menu], { pid: 40 }).ok).toBe(false);
    expect(chooseWindow(list, { minimized: 'exclude' }).ok && chooseWindow(list, { minimized: 'exclude' })).not.toMatchObject({ window: { menu: true } });
  });
  test('frontWindow skips a menu even when Windows reports it in front', () => {
    expect(frontWindow([{ ...win32Menu, foreground: true }, { ...notepad, foreground: false }, editor])?.hwnd).toBe(4);
  });
  test('otherWindows (open apps, the planner window list) leaves menus out; openMenus lists them, per process', () => {
    expect(otherWindows(list).map((w) => w.hwnd)).toEqual([4, 7]);
    expect(openMenus(list).map((w) => w.hwnd)).toEqual([90, 91]);
    expect(openMenus(list, 40).map((w) => w.hwnd)).toEqual([90]);
  });
  test('a menu opening and closing shows up as window events', () => {
    expect(windowEvents([notepad], [notepad, win32Menu])).toEqual([{ kind: 'opened', hwnd: 90, window: win32Menu }]);
    expect(windowEvents([notepad, win32Menu], [notepad])).toEqual([{ kind: 'closed', hwnd: 90, window: win32Menu }]);
  });
});

describe('agent/changes: a popup menu read with the window is seen as "a menu opened", with its items', () => {
  const base = [E('MenuItem', 'File', [110, 130, 40, 20]), E('MenuItem', 'Edit', [150, 130, 40, 20]), E('Document', 'Text editor', [100, 160, 900, 600])];
  const menu = [E('Menu', '', [110, 150, 240, 300], { popup: true }), E('MenuItem', 'New tab', [114, 156, 230, 30]), E('MenuItem', 'Open', [114, 190, 230, 30]), E('MenuItem', 'Save as', [114, 224, 230, 30])];
  test('lookState: closed, then open with the popup items; detectChange names the menu change', () => {
    const before = lookState({ windows: [notepad], active: notepad, elements: base });
    const after = lookState({ windows: otherWindows([notepad, win32Menu]), active: notepad, elements: [...menu, ...base] });
    expect(before.menuOpen).toBe(false); expect(after.menuOpen).toBe(true);
    expect(after.menuItems).toEqual(['New tab', 'Open', 'Save as']);
    // Menu bar items (File, Edit) are not inside the popup and are not its items.
    expect(after.menuItems).not.toContain('File');
    const sig = new Array(64).fill(100);
    const ch = detectChange(before, after, { before: sig, after: sig.map((v, i) => (i < 8 ? v + 40 : v)) }, { width: 1920, height: 1080 });
    expect(ch?.type).toBe('menu'); expect(ch?.detail).toMatch(/a menu opened \(New tab, Open, Save as\)/);
  });
});
