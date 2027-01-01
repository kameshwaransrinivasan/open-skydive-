import { expect, test } from 'vitest';
import type { UiElement } from '../../src/shared/types';
import { parseLine } from '../../src/main/agent/commands';
import { elementAt, gate, isForAgent, isGuide, isStop, type GateContext } from '../../src/main/agent/decide';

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
  expect(v('open "https://example.com"', ctx([], { words: 'look it up on example.com' }))).toBe('allow');
  expect(v('press win+r', c)).toBe('refuse');
  expect(v('press shift+delete', c)).toBe('confirm');
  expect(v('press shift+del', c)).toBe('confirm');
});
test('coordinate clicks are named by the smallest control there', () => {
  const e = [el('Pane', 'big', { rect: [0, 0, 500, 500] }), el('Button', 'Send', { rect: [100, 100, 50, 20] })];
  expect(elementAt(e, 110, 110)).toBe(1);
  // Phase 2 fail-closed: a point that hits only a container (Pane, Window, Document) names nothing, so the click is
  // judged as unnamed and waits for an OK (it used to borrow the Pane's name and pass).
  expect(elementAt(e, 10, 10)).toBe(-1);
  expect(gate({ op: 'click', at: { x: 10, y: 10 }, button: 'left', count: 1 }, ctx(e, { unnamed: elementAt(e, 10, 10) < 0 })).kind).toBe('confirm');
  expect(elementAt([el('Group', 'card', { rect: [0, 0, 500, 500] })], 10, 10)).toBe(0);
  expect(elementAt(e, 900, 900)).toBe(-1);
});

// The confirms added in the Phase 2 safety review. Each case is a made-up window judged by the real gate.
const chrome = (elements: UiElement[], x: Partial<GateContext> = {}) => ctx(elements, { processName: 'chrome', windowTitle: 'Checkout - Google Chrome', ...x });
test('a click where no named control is asks first; a click on a named safe control does not', () => {
  expect(gate({ op: 'click', at: { x: 400, y: 300 }, button: 'left', count: 1 }, ctx([], { unnamed: true })).kind).toBe('confirm');
  expect(gate({ op: 'click', at: { x: 400, y: 300 }, button: 'left', count: 1 }, ctx([], { unnamed: false })).kind).toBe('allow');
  expect(v('click #0', ctx([el('Button', 'Bold')]))).toBe('allow');
});
test('a drag with an end that is only a screen position asks first; between named controls it does not', () => {
  expect(v('drag 10 10 200 200', ctx([]))).toBe('confirm');
  expect(gate({ op: 'drag', from: { el: 0 }, to: { x: 5, y: 5 } }, ctx([el('ListItem', 'a.txt')])).kind).toBe('confirm');
  expect(gate({ op: 'drag', from: { el: 0 }, to: { el: 1 } }, ctx([el('ListItem', 'a.txt'), el('ListItem', 'Folder')])).kind).toBe('allow');
});
test('Enter in a web form field asks first; in the address, search or find box it does not', () => {
  expect(v('press enter', chrome([el('Edit', 'Card holder', { focused: true })]))).toBe('confirm');
  expect(v('type "Ada Lovelace\\n"', chrome([el('Edit', 'Card holder', { focused: true })]))).toBe('confirm');
  for (const n of ['Address and search bar', 'Search', 'Search Google or type a URL', 'Find in page']) {
    expect(v('press enter', chrome([el('Edit', n, { focused: true })])), n).toBe('allow');
    expect(v('type "python docs\\n"', chrome([el('Edit', n, { focused: true })])), n).toBe('allow');
  }
  expect(v('type "plain text"', chrome([el('Edit', 'Comment', { focused: true })]))).toBe('allow'); // no Enter, nothing is sent
  expect(v('press enter', ctx([el('Edit', 'Name', { focused: true })]))).toBe('allow'); // not a browser
});
test('send and submit shortcuts ask first in any app', () => {
  for (const k of ['ctrl+enter', 'alt+s', 'ctrl+shift+enter']) expect(v(`press ${k}`, ctx([])), k).toBe('confirm');
  expect(v('press ctrl+s', ctx([]))).toBe('allow');
});
test('delete shortcuts ask first in messaging apps and browsers', () => {
  for (const k of ['ctrl+d', 'ctrl+del', 'ctrl+shift+del']) {
    expect(v(`press ${k}`, ctx([], { processName: 'Slack', windowTitle: 'general - Slack' })), k).toBe('confirm');
    expect(v(`press ${k}`, chrome([])), k).toBe('confirm');
  }
  expect(v('press ctrl+d', ctx([]))).toBe('allow'); // Notepad: not a messaging app or a browser
});
test('typing a card, Aadhaar or IBAN-like number asks first, unless the person gave that number', () => {
  for (const n of ['4111 1111 1111 1111', '4111-1111-1111-1111', '2345 6789 0123', 'GB33BUKB20201555555555']) {
    expect(v(`type "${n}"`, ctx([el('Edit', 'Number', { focused: true })])), n).toBe('confirm');
    expect(v(`type "${n}"`, ctx([el('Edit', 'Number', { focused: true })], { words: `fill in ${n}` })), n).toBe('allow');
  }
  expect(v('type "Order 12345 arrives on 27 Dec"', ctx([el('Edit', 'Notes', { focused: true })]))).toBe('allow');
  expect(v('set #0 "4111111111111111"', ctx([el('Edit', 'Card')]))).toBe('confirm');
});
test('a web address the person did not name asks first; one they named opens', () => {
  expect(v('open "https://evil.example.net/?q=secret"', ctx([], { words: 'open the python docs' }))).toBe('confirm');
  expect(v('open "docs.python.org"', ctx([], { words: 'open docs.python.org please' }))).toBe('allow');
  expect(v('open "https://www.youtube.com/results?search_query=cats"', ctx([], { words: 'search youtube for cats' }))).toBe('allow');
  expect(v('open "https://youtube.evil.io"', ctx([], { words: 'search youtube for cats' }))).toBe('confirm');
  expect(v('open "Notepad"', ctx([], { words: 'write a note' }))).toBe('allow'); // an app name is not a web address
  // Deep Audit F7.4: a Settings page opens without asking only when the person asked for settings, and never for security/privacy pages.
  expect(v('open "ms-settings:display"', ctx([], { words: 'open display settings' }))).toBe('allow');
  expect(v('open "ms-settings:display"', ctx([], { words: 'write a note' }))).toBe('confirm');
  expect(v('open "ms-settings:windowsdefender"', ctx([], { words: 'open settings' }))).toBe('confirm');
  expect(v('open "ms-settings:privacy-microphone"', ctx([], { words: 'open microphone settings' }))).toBe('confirm');
});
test('starting an email always asks first', () => {
  expect(v('open "mailto:ravi@example.com"', ctx([], { words: 'email ravi@example.com' }))).toBe('confirm');
});
