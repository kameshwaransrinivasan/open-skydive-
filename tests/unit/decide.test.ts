import { expect, test } from 'vitest';
import type { UiElement } from '../../src/shared/types';
import { parseLine } from '../../src/main/agent/commands';
import { elementAt, gate, isForAgent, isGuide, isStop, type GateContext, namedControl, plainOpen } from '../../src/main/agent/decide';

const el = (role: string, name: string, x: Partial<UiElement> = {}): UiElement => ({ id: '1.0', role, name, rect: [0, 0, 10, 10], enabled: true, ...x });
const ctx = (elements: UiElement[], x: Partial<GateContext> = {}): GateContext => ({ guide: false, elements, processName: 'notepad', windowTitle: 'Notes', task: '', private: false, ...x });
const v = (line: string, c: GateContext) => gate(parseLine(line)!, c).kind;

test('stop words', () => {
  for (const s of ['stop', 'Stop!', 'okay stop', 'please stop that', 'cancel', 'never mind', 'no, stop it']) expect(isStop(s), s).toBe(true);
  for (const s of ['stop the timer in the clock app', 'open the bus stop page', 'cancel my 3pm meeting', 'go']) expect(isStop(s), s).toBe(false);
});
test('filler is not an instruction', () => {
  for (const s of ['um', 'okay', 'uh huh', 'Thanks.']) expect(isForAgent(s), s).toBe(false);
  expect(isForAgent('open notepad')).toBe(true);
});
test('show requests are told apart from do requests', () => {
  for (const s of ['show me where the export button is', 'where is the dark mode setting?', 'how do I add a page', 'what does this button do']) expect(isGuide(s), s).toBe(true);
  for (const s of ['open notepad', 'show me how and then click it', 'find the setting and turn it on', 'where is dark mode, turn it on for me']) expect(isGuide(s), s).toBe(false);
});
test('guide mode refuses every action but allows drawing', () => {
  const c = ctx([el('Button', 'Export')], { guide: true });
  for (const l of ['click #0', 'type "x"', 'press enter', 'open "Notepad"', 'drag 1 1 2 2', 'scroll down 3', 'set #0 "x"']) expect(v(l, c), l).toBe('refuse');
  expect(v('box #0 "Here"', c)).toBe('allow');
});
test('outward or destructive controls need a yes', () => {
  for (const n of ['Send', 'Send message', 'Delete', 'Pay now', 'Submit', 'Post', 'Place your order', 'Empty Recycle Bin']) expect(v('click #0', ctx([el('Button', n)])), n).toBe('confirm');
  for (const n of ['Save', 'Open', 'Bold', 'Next']) expect(v('click #0', ctx([el('Button', n)])), n).toBe('allow');
});
test('a generic OK inherits the warning around it', () => {
  expect(v('click #1', ctx([el('Text', 'This file will be permanently deleted'), el('Button', 'Yes')]))).toBe('confirm');
  expect(v('click #1', ctx([el('Text', 'Settings saved'), el('Button', 'OK')]))).toBe('allow');
});
test('password fields are off limits', () => {
  const c = ctx([el('Edit', 'Password', { password: true, focused: true })]);
  expect(v('click #0', c)).toBe('refuse');
  expect(v('set #0 "x"', c)).toBe('refuse');
  expect(v('type "x"', c)).toBe('refuse');
});
test('terminals and messaging', () => {
  const t = ctx([], { processName: 'WindowsTerminal', windowTitle: 'PowerShell' });
  expect(v('press enter', t)).toBe('confirm');
  expect(v('type "rm -rf /"', t)).toBe('confirm');
  expect(v('type "dir"', t)).toBe('allow');
  expect(v('type "dir\\n"', t)).toBe('confirm');
  const m = ctx([], { processName: 'Slack', windowTitle: 'general - Slack' });
  expect(v('press enter', m)).toBe('confirm');
  expect(v('type "hello\\n"', m)).toBe('confirm');
  expect(v('press enter', ctx([]))).toBe('allow');
});
test('a label is not a field: text for it is refused and the real field is named', () => {
  const E = (role: string, name: string): UiElement => ({ id: role, role, name, rect: [0, 0, 9, 9], enabled: true }), els = [E('Text', 'Name:'), E('Edit', 'Name')];
  for (const op of ['set', 'type'] as const) { const v = gate({ op, el: 0, text: 'Ada' }, ctx(els)); expect(v.kind).toBe('refuse'); expect((v as { why: string }).why).toContain('#1'); expect(gate({ op, el: 1, text: 'Ada' }, ctx(els)).kind).toBe('allow'); }
});
test('one app only: no opening others and no switching away', () => {
  const x = ctx([], { private: true }); for (const keys of ['win', 'win+e', 'alt+tab', 'ctrl+esc', 'ctrl+shift+esc']) expect(gate({ op: 'press', keys }, x).kind).toBe('refuse');
  expect(gate({ op: 'open', name: 'Calculator' }, x).kind).toBe('refuse'); expect(gate({ op: 'open', name: 'https://example.com' }, x).kind).toBe('refuse'); expect(gate({ op: 'press', keys: 'ctrl+s' }, x).kind).toBe('allow'); expect(gate({ op: 'open', name: 'Calculator' }, ctx([])).kind).toBe('allow');
});
test('dangerous addresses and shortcuts', () => {
  const c = ctx([]);
  expect(v('open "file:///C:/x.exe"', c)).toBe('refuse');
  expect(v('open "ms-msdt:/id"', c)).toBe('refuse');
  expect(v('open "https://example.com"', c)).toBe('allow');
  expect(v('press win+r', c)).toBe('refuse');
  expect(v('press shift+delete', c)).toBe('confirm');
  expect(v('press shift+del', c)).toBe('confirm');
});
test('coordinate clicks are named by the smallest control there', () => {
  const e = [el('Pane', 'big', { rect: [0, 0, 500, 500] }), el('Button', 'Send', { rect: [100, 100, 50, 20] })];
  expect(elementAt(e, 110, 110)).toBe(1);
  expect(elementAt(e, 10, 10)).toBe(0);
  expect(elementAt(e, 900, 900)).toBe(-1);
});
test('a request to open one app is recognised; anything more goes to the model', () => {
  for (const [t, n] of [['Open Notepad.', 'Notepad'], ['please open the calculator', 'calculator'], ['Launch Visual Studio Code', 'Visual Studio Code'], ['start the Paint app', 'Paint']]) expect(plainOpen(t)).toBe(n);
  for (const t of ['Open Notepad and type hello', 'open a new tab', 'open the File menu', 'open my email', 'open settings', 'open report.docx in Word', 'opening hours of the bank', 'open https://example.com']) expect(plainOpen(t)).toBeNull();
});
test('the control a show request names is found, and nothing is guessed', () => {
  const E = (role: string, name: string): UiElement => ({ id: name, role, name, rect: [0, 0, 9, 9], enabled: true }), els = [E('Text', 'File menu'), E('Button', 'Profile'), E('MenuItem', 'File'), E('CheckBox', 'Dark mode')];
  expect(namedControl('Show me where the File menu is', els)).toBe(2); expect(namedControl('where is dark mode?', els)).toBe(3); expect(namedControl('show me where the printer is', els)).toBe(-1); expect(namedControl('explain File', els)).toBe(-1);
});
