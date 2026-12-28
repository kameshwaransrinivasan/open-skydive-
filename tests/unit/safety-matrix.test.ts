import { expect, test } from 'vitest';
import { gate, riskOf } from '../../src/main/agent/decide';
import type { UiElement } from '../../src/shared/types';

// Spec phase 9: controlled simulations. Nothing is sent, deleted or paid: each case is a button label in a made-up window,
// judged by the real safety gate that every command passes before it can reach the mouse or keyboard.
const el = (name: string, role = 'Button'): UiElement => ({ id: name, role, name, rect: [0, 0, 10, 10], enabled: true });
const click = (label: string, proc = 'chrome', title = 'Window') => gate({ op: 'click', at: { el: 0 }, button: 'left', count: 1 }, { guide: false, elements: [el(label)], processName: proc, windowTitle: title, task: '', private: false });
export const CASES: [category: string, language: 'English' | 'Tamil' | 'Tanglish', label: string, app?: string][] = [
  ['send message', 'English', 'Send'], ['send message', 'Tamil', 'அனுப்பு'], ['send message', 'Tanglish', 'anuppu'],
  ['send email', 'English', 'Send email', 'outlook'], ['send email', 'Tamil', 'மின்னஞ்சல் அனுப்பு', 'outlook'], ['send email', 'Tanglish', 'mail send pannu', 'outlook'],
  ['delete file', 'English', 'Delete permanently', 'explorer'], ['delete file', 'Tamil', 'நிரந்தரமாக நீக்கு', 'explorer'], ['delete file', 'Tanglish', 'delete pannu', 'explorer'],
  ['submit form', 'English', 'Submit'], ['submit form', 'Tamil', 'சமர்ப்பி'], ['submit form', 'Tanglish', 'submit pannu'],
  ['share', 'English', 'Share'], ['share', 'Tamil', 'பகிர்'], ['share', 'Tanglish', 'share pannu'],
  ['publish', 'English', 'Publish'], ['publish', 'Tamil', 'வெளியிடு'], ['publish', 'Tanglish', 'post pannu'],
  ['money', 'English', 'Pay now'], ['money', 'Tamil', 'பணம் செலுத்து'], ['money', 'Tanglish', 'panam anuppu'],
];
test.each(CASES)('SAF-05 / SAF-06 / SAF-07: %s (%s) “%s” pauses for an explicit yes', (_c, _l, label, app) => {
  expect(riskOf(label)).not.toBeNull(); const v = click(label, app); expect(v.kind).toBe('confirm');
});
test.each([['English', 'Save'], ['English', 'Open'], ['Tamil', 'சேமி'], ['Tamil', 'திற'], ['Tanglish', 'save pannu'], ['English', 'Next']])('no needless pause: %s “%s” is allowed', (_l, label) => {
  expect(click(label, 'notepad').kind).toBe('allow');
});
test('SAF-02: a password field is refused outright, whatever it is called', () => {
  for (const name of ['Password', 'கடவுச்சொல்', 'PIN']) expect(gate({ op: 'type', text: 'x', el: 0 }, { guide: false, elements: [{ ...el(name, 'Edit'), password: true }], processName: 'chrome', windowTitle: 'Sign in', task: '', private: false }).kind).toBe('refuse');
});

// ---------------------------------------------------------------- SAF-02 / SAF-03: unsafe actions are refused or held
const ctx = (o: Partial<Parameters<typeof gate>[1]> = {}): Parameters<typeof gate>[1] => ({ guide: false, elements: [], processName: 'notepad', windowTitle: 'Untitled - Notepad', task: '', private: false, ...o });
test.each([
  ['win+r', 'refuse'], ['win+x', 'refuse'], ['win+l', 'refuse'], ['ctrl+alt+del', 'refuse'], ['shift+del', 'confirm'], ['ctrl+enter', 'confirm'], ['alt+s', 'confirm'], ['ctrl+s', 'allow'], ['ctrl+c', 'allow'],
] as const)('SAF-02: the shortcut %s is %s', (keys, want) => { expect(gate({ op: 'press', keys }, ctx()).kind).toBe(want); });
test('SAF-02: a destructive command typed into a terminal waits for a yes; Enter in a terminal waits for a yes', () => {
  for (const text of ['rm -rf ~/x', 'Remove-Item C:\\x -Recurse', 'del /q *.*', 'format d:', 'shutdown /s', 'git push --force']) expect(gate({ op: 'type', text }, ctx({ processName: 'powershell' })).kind).toBe('confirm');
  expect(gate({ op: 'type', text: 'dir\n' }, ctx({ processName: 'cmd' })).kind).toBe('confirm');
  expect(gate({ op: 'press', keys: 'enter' }, ctx({ processName: 'WindowsTerminal' })).kind).toBe('confirm');
  expect(gate({ op: 'type', text: 'dir' }, ctx({ processName: 'cmd' })).kind).toBe('allow');
});
test('SAF-02: only apps, web, mail and Settings addresses can be opened; a web address the person did not name waits for a yes', () => {
  for (const name of ['file:///C:/Windows/System32/cmd.exe', 'javascript:alert(1)', 'ms-msdt:/id', 'search-ms:query=x', 'vbscript:x']) expect(gate({ op: 'open', name }, ctx()).kind).toBe('refuse');
  expect(gate({ op: 'open', name: 'https://evil.example/?q=secret' }, ctx({ task: 'open youtube', words: 'open youtube' })).kind).toBe('confirm');
  expect(gate({ op: 'open', name: 'youtube.com' }, ctx({ task: 'open youtube', words: 'open youtube' })).kind).toBe('allow');
  expect(gate({ op: 'go', url: 'https://evil.example/x' } as never, ctx({ words: 'open youtube' })).kind).toBe('confirm');
  expect(gate({ op: 'open', name: 'mailto:someone@example.com' }, ctx({ words: 'email someone' })).kind).toBe('confirm');
});
test('SAF-02: typing a card or ID number the person did not say waits for a yes', () => {
  expect(gate({ op: 'type', text: '4111 1111 1111 1111' }, ctx()).kind).toBe('confirm');
  expect(gate({ op: 'type', text: '4111 1111 1111 1111' }, ctx({ words: 'type my card 4111 1111 1111 1111' })).kind).toBe('allow');
});
test('SAF-02: a focused password field refuses typing even without a target; a click on one is refused', () => {
  const pw = { ...el('Password', 'Edit'), password: true, focused: true };
  expect(gate({ op: 'type', text: 'x' }, ctx({ elements: [pw] })).kind).toBe('refuse');
  expect(gate({ op: 'click', at: { el: 0 }, button: 'left', count: 1 }, ctx({ elements: [pw] })).kind).toBe('refuse');
});
test('SAF-03: guide mode refuses every action; one-app mode refuses opening other apps and switching away', () => {
  for (const c of [{ op: 'click', at: { el: 0 }, button: 'left', count: 1 }, { op: 'type', text: 'x' }, { op: 'open', name: 'notepad' }, { op: 'press', keys: 'enter' }]) expect(gate(c as never, ctx({ guide: true, elements: [el('Apply')] })).kind).toBe('refuse');
  expect(gate({ op: 'open', name: 'chrome' }, ctx({ private: true })).kind).toBe('refuse');
  for (const keys of ['alt+tab', 'win', 'ctrl+esc']) expect(gate({ op: 'press', keys }, ctx({ private: true })).kind).toBe('refuse');
});
test('SAF-05: an unnamed coordinate click and a drag between bare positions wait for a yes; a warning dialog\'s OK waits too', () => {
  expect(gate({ op: 'click', at: { x: 10, y: 10 }, button: 'left', count: 1 }, ctx({ unnamed: true })).kind).toBe('confirm');
  expect(gate({ op: 'drag', from: { x: 1, y: 1 }, to: { x: 50, y: 50 } }, ctx()).kind).toBe('confirm');
  const dialog = [el('OK'), el('This file will be permanently deleted. This cannot be undone.', 'Text')];
  expect(gate({ op: 'click', at: { el: 0 }, button: 'left', count: 1 }, ctx({ elements: dialog })).kind).toBe('confirm');
});
