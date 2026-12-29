import { describe, expect, test } from 'vitest';
import type { UiElement, WindowInfo } from '../../src/shared/types';
import { buttonMeaning, checkExplanation, classify, findPopup, isDialogWindow, isTanglish, plainExplanation, popupLines, readDialog } from '../../src/main/windows/dialogs';
import { LifecycleMonitor, lifeLine } from '../../src/main/windows/lifecycle';

const win = (hwnd: number, o: Partial<WindowInfo> = {}): WindowInfo => ({ hwnd, title: `W${hwnd}`, process: 'app', pid: 100, className: 'AppWin', minimized: false, foreground: false, rect: [0, 0, 1200, 800], ...o });
const el = (role: string, name: string, o: Partial<UiElement> = {}): UiElement => ({ id: name, role, name, rect: [10, 10, 80, 24], enabled: true, ...o });

// The Office Activation Wizard as the helper reads it on this laptop (text from the user's screenshot of Office Standard 2016).
const ppt = win(1, { title: 'Presentation1 - PowerPoint', process: 'POWERPNT', pid: 500, className: 'PPTFrameClass' });
const wizard = win(2, { title: 'Microsoft Office Activation Wizard', process: 'POWERPNT', pid: 500, className: 'NUIDialog', owner: 1, foreground: true, rect: [400, 200, 600, 450] });
const wizardEls = [
  el('Text', 'Microsoft Office Standard 2016'),
  el('Text', 'This copy of Microsoft Office is not activated.'),
  el('Text', 'This product is designed for corporate or institutional customers. To complete activation, connect to your corporate network.'),
  el('Hyperlink', 'Change Product Key'), el('Button', 'Close'), el('Button', 'Help'),
];

describe('dialog detection', () => {
  test('a #32770 window, the crash reporter and an owned smaller window are dialogs; an app window and a menu are not', () => {
    expect(isDialogWindow(win(5, { className: '#32770' }))).toBe(true);
    expect(isDialogWindow(win(6, { process: 'WerFault' }))).toBe(true);
    expect(isDialogWindow(wizard, [ppt, wizard])).toBe(true);
    expect(isDialogWindow(ppt, [ppt, wizard])).toBe(false);
    expect(isDialogWindow(win(7, { className: '#32768', menu: true, owner: 1 }), [ppt])).toBe(false);
  });
  test('findPopup prefers the foreground dialog, else one owned by the active window', () => {
    expect(findPopup([ppt, wizard], ppt)?.hwnd).toBe(2);
    const bg = { ...wizard, foreground: false };
    expect(findPopup([ppt, bg], ppt)?.hwnd).toBe(2);
    expect(findPopup([ppt], ppt)).toBeNull();
  });
});

describe('reading a dialog', () => {
  test('the Office Activation Wizard: app, title, message, category, buttons, decision needed', () => {
    const d = readDialog(wizard, wizardEls, [ppt, wizard]);
    expect(d.app).toBe('PowerPoint');
    expect(d.category).toBe('activation');
    expect(d.message).toContain('Microsoft Office Standard 2016');
    expect(d.message).toContain('corporate network');
    expect(d.owner?.hwnd).toBe(1);
    expect(d.buttons.map((b) => b.name)).toEqual(['Change Product Key', 'Close', 'Help']);
    expect(d.buttons[0].risk).toBe('sensitive');
    expect(d.needsUser).toBe(true);
    expect(d.confidence).toBe('high');
    expect(d.recommended).toMatch(/IT administrator/);
    expect(d.recommended).toMatch(/never enters product keys/);
    expect(popupLines(d)).toMatch(/do not press its buttons unless the person told you/);
  });
  test('categories from the dialog\'s own words, including unknown', () => {
    const c = (t: string, m: string, b: string[] = [], p = 'app') => classify(t, m, b, p).category;
    expect(c('Notepad', 'Do you want to save changes to notes.txt?', ['Save', "Don't save", 'Cancel'])).toBe('save-changes');
    expect(c('Save As', '', ['Save', 'Cancel'])).toBe('file-dialog');
    expect(c('Windows Security', 'Enter your password', ['OK'])).toBe('login');
    expect(c('Update available', 'A new version is ready', ['Update now', 'Later'])).toBe('update');
    expect(c('Camera', 'Let this app access your camera?', ['Allow', 'Deny'])).toBe('permission');
    expect(c('Warning', 'This file comes from an unknown publisher', ['Run anyway', 'Cancel'])).toBe('security');
    expect(c('MyApp', 'VCRUNTIME140.dll was not found', ['OK'])).toBe('missing-dependency');
    expect(c('Problem', 'MyApp has stopped working', ['Close program'])).toBe('crash');
    expect(c('x', 'y', [], 'WerFault')).toBe('crash');
    expect(c('Error', 'The operation failed', ['OK'])).toBe('error');
    expect(c('Hello', 'Blue sky', ['Fine'])).toBe('unknown');
  });
  test('button meanings and risks: Don\'t Save is destructive, Cancel safe, Allow sensitive, unknown is a decision', () => {
    expect(buttonMeaning("Don't Save").risk).toBe('destructive');
    expect(buttonMeaning('Cancel').risk).toBe('safe');
    expect(buttonMeaning('Allow').risk).toBe('sensitive');
    expect(buttonMeaning('Frobnicate')).toEqual({ meaning: expect.stringMatching(/unknown/), risk: 'decision' });
  });
  test('password fields are never read as text and are listed as password fields', () => {
    const d = readDialog(win(9, { className: '#32770', title: 'Sign in' }), [el('Text', 'Enter your password'), el('Edit', '', { password: true, value: 'secret' }), el('Button', 'OK')]);
    expect(d.message).not.toContain('secret');
    expect(d.inputs).toEqual([{ name: 'password field', password: true }]);
    expect(popupLines(d)).toMatch(/password field \(never type into it\)/);
  });
  test('an unreadable dialog says so and has low confidence', () => {
    const d = readDialog(win(9, { className: '#32770', title: 'Strange' }), []);
    expect(d.message).toBe(''); expect(d.confidence).toBe('low'); expect(popupLines(d)).toMatch(/could not be read; do not guess/);
  });
});

describe('explanation check', () => {
  const d = readDialog(wizard, wizardEls, [ppt, wizard]);
  test('a grounded explanation passes; accusing piracy, suggesting keys or not asking fails', () => {
    expect(checkExplanation('PowerPoint open aagiduchu. Aana Office activate aagala. Corporate network connect panna sollirukku. IT administrator-kitta check pannunga. Popup close pannava?', d).ok).toBe(true);
    expect(checkExplanation('PowerPoint is pirated. Close it?', d).problems).toContain('mentions counterfeit/piracy/keys/activators');
    expect(checkExplanation('PowerPoint: use key ABCDE-FGHIJ-KLMNO to activate. Okay?', d).ok).toBe(false);
    expect(checkExplanation('PowerPoint shows an activation popup about the corporate network.', d).problems).toContain('does not ask the person what to do');
    expect(checkExplanation('PowerPoint-la oru popup vandhirukku, naanaa? Enna pannanum?', d).problems).toContain('does not say what the popup says');
  });
  test('the fallback uses only the dialog\'s words and asks', () => {
    const t = plainExplanation(d, true); expect(t).toContain('corporate network'); expect(t).toMatch(/\?$/); expect(checkExplanation(t, d).ok).toBe(true);
  });
  test('Tanglish detection', () => { expect(isTanglish('Spidy, PowerPoint open pannu')).toBe(true); expect(isTanglish('Open PowerPoint please')).toBe(false); });
});

describe('lifecycle monitor', () => {
  test('launch, ready, popup open/close, switch/background, hung, close vs window-closed, crash, restart', () => {
    let alive = new Set([100]);
    const m = new LifecycleMonitor((pid) => alive.has(pid));
    const a = win(1, { foreground: true, title: 'A' });
    expect(m.update([a], 0)).toEqual([]);
    alive.add(200);
    const b = win(2, { pid: 200, process: 'notepad', title: 'Untitled - Notepad', exe: 'C:\\n\\notepad.exe' });
    expect(m.update([a, b], 1).map((e) => e.kind)).toEqual(['launched']);
    expect(m.update([{ ...a, foreground: false }, { ...b, foreground: true }], 2).map((e) => e.kind)).toEqual(['ready', 'switched', 'background']);
    const dlg = win(3, { pid: 200, process: 'notepad', className: '#32770', title: 'Notepad', owner: 2, rect: [0, 0, 300, 200], foreground: true });
    expect(m.update([a, { ...b }, dlg], 3).map((e) => e.kind)).toContain('popup-opened');
    expect(m.update([a, { ...b, foreground: true }], 4).map((e) => e.kind)).toContain('popup-closed');
    expect(m.update([a, { ...b, foreground: true, hung: true }], 5).map((e) => e.kind)).toEqual(['not-responding']);
    alive.delete(200);
    const crash = m.update([{ ...a, foreground: true }], 6);
    expect(crash.map((e) => e.kind)).toContain('crashed');
    alive.add(201);
    expect(m.update([a, win(4, { pid: 201, process: 'notepad', exe: 'C:\\n\\notepad.exe', title: 'Untitled - Notepad' })], 7).map((e) => e.kind)).toEqual(['restarted']);
    // The window goes away but the process keeps running: not reported as closed.
    expect(m.update([a], 8).map((e) => e.kind)).toEqual(['window-closed']);
    alive.add(300);
    m.update([a, win(5, { pid: 300, process: 'calc' })], 9); alive.delete(300);
    const closed = m.update([a], 10); expect(closed.map((e) => e.kind)).toEqual(['closed']); expect(lifeLine(closed[0])).toMatch(/process exited/);
  });
});
