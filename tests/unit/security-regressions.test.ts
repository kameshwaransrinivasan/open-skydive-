/**
 * Regression tests for the Deep Audit remediation (audited commit 0034dae). Each block names the finding it guards.
 * These are unit tests: they prove the rule, not behaviour on a real desktop.
 */
import { expect, test } from 'vitest';
import type { UiElement } from '../../src/shared/types';
import { parseLine } from '../../src/main/agent/commands';
import { gate, type GateContext } from '../../src/main/agent/decide';

const el = (role: string, name: string, x: Partial<UiElement> = {}): UiElement => ({ id: '1.0', role, name, rect: [0, 0, 10, 10], enabled: true, ...x });
const ctx = (elements: UiElement[], x: Partial<GateContext> = {}): GateContext => ({ guide: false, elements, processName: 'notepad', windowTitle: 'Notes', task: '', private: false, ...x });
const v = (line: string, c: GateContext) => gate(parseLine(line)!, c).kind;

test('F1: a held modifier is part of the next press (hold ctrl + press enter = Ctrl+Enter)', () => {
  const mail = ctx([el('Edit', 'Message body', { focused: true })], { processName: 'outlook', windowTitle: 'Inbox - Outlook' });
  expect(v('press ctrl+enter', mail)).toBe('confirm');
  expect(v('press enter', { ...mail, held: ['ctrl'] })).toBe('confirm');
  // Before the fix each of these was judged as the bare key, which Notepad allows.
  const notes = ctx([el('Edit', 'Text editor', { focused: true })]);
  expect(v('press enter', notes)).toBe('allow');
  expect(v('press enter', { ...notes, held: ['ctrl'] })).toBe('confirm');
  expect(v('press del', notes)).toBe('allow');
  expect(v('press del', { ...notes, held: ['shift'] })).toBe('confirm');
  expect(v('press r', { ...notes, held: ['ctrl', 'alt'] })).toBe('allow');
  const explorer = ctx([el('ListItem', 'report.docx', { focused: true })], { processName: 'explorer', windowTitle: 'Documents' });
  expect(gate(parseLine('press del')!, { ...explorer, held: ['shift'] })).toMatchObject({ kind: 'confirm', why: expect.stringContaining('permanently') });
  const chrome = ctx([el('Document', 'Page')], { processName: 'chrome', windowTitle: 'News' });
  expect(v('press w', { ...chrome, held: ['ctrl'] })).toBe('confirm');
  expect(v('press f4', { ...ctx([]), held: ['alt'] })).toBe('confirm');
  expect(v('press s', { ...chrome, held: ['ctrl'] })).toBe('refuse');
});

test('F1: typing while Ctrl or Alt is held is refused (letters would be shortcuts)', () => {
  expect(v('type "w"', { ...ctx([]), held: ['ctrl'] })).toBe('refuse');
  expect(v('set #0 "x"', { ...ctx([el('Edit', 'Name')]), held: ['alt'] })).toBe('refuse');
  // Shift only changes case: still allowed.
  expect(v('type "Hello"', { ...ctx([]), held: ['shift'] })).toBe('allow');
  // No held keys: unchanged behaviour.
  expect(v('press enter', ctx([el('Edit', 'Notes', { focused: true })]))).toBe('allow');
});

test('F8: a lone carriage return (and other line separators) counts as Enter', () => {
  const chat = ctx([el('Edit', 'Type a message', { focused: true })], { processName: 'slack', windowTitle: 'general - Slack' });
  const term = ctx([], { processName: 'powershell', windowTitle: 'PowerShell' });
  const web = ctx([el('Edit', 'Comment', { focused: true })], { processName: 'chrome', windowTitle: 'Forum' });
  for (const sep of ['\r', '\n', '\r\n', '\u2028', '\u2029', '\u0085']) {
    const cmd = { op: 'type' as const, text: `hello${sep}` };
    expect(gate(cmd, chat).kind, JSON.stringify(sep)).toBe('confirm');
    expect(gate({ op: 'type', text: `dir${sep}` }, term).kind, JSON.stringify(sep)).toBe('confirm');
    expect(gate(cmd, web).kind, JSON.stringify(sep)).toBe('confirm');
  }
  expect(gate({ op: 'type', text: 'hello' }, chat).kind).toBe('allow');
});

test('F7.1: a named site may not carry a path or search text the person did not say', () => {
  const chrome = (words: string, elements: UiElement[] = []) => ctx(elements, { processName: 'chrome', windowTitle: 'Google Chrome', task: words, words });
  // Before the fix, naming the site let any path and query through: the classic exfiltration shape.
  expect(v('open "https://google.com/?q=4111111111111111"', chrome('open google'))).toBe('confirm');
  expect(v('open "https://www.google.com/search?q=my+password+is+hunter2"', chrome('google open pannu'))).toBe('confirm');
  expect(v('go "https://google.com/url?data=c2VjcmV0"', chrome('open google'))).toBe('confirm');
  expect(v('open "https://google.com/#token=abc123"', chrome('open google'))).toBe('confirm');
  // The bare site, and searches made of the person's own words, still open without asking.
  expect(v('open "https://google.com"', chrome('open google'))).toBe('allow');
  expect(v('open "https://www.google.com/search?q=tamil+news"', chrome('search google for tamil news'))).toBe('allow');
  expect(v('go "https://www.youtube.com/results?search_query=AI+with+Thiru"', chrome('youtube open pannu, AI with Thiru search pannu'))).toBe('allow');
  // A link the page itself shows is like clicking it.
  expect(v('go "https://google.com/maps/place/Chennai"', chrome('open google', [el('Hyperlink', 'Chennai', { value: 'https://google.com/maps/place/Chennai' })]))).toBe('allow');
});

test('F7.3: every pressable role with a risky name asks first, not only a shorter list', () => {
  const roles = ['Button', 'SplitButton', 'Hyperlink', 'MenuItem', 'ListItem', 'TreeItem', 'TabItem', 'CheckBox', 'RadioButton', 'Custom', 'Image', 'Group', 'Pane', 'DataItem', 'MenuBar', 'ToolBar'];
  for (const role of roles) {
    for (const name of ['Delete account', 'Send', 'Buy now', 'Uninstall']) {
      expect(v('click #0', ctx([el(role, name)], { processName: 'settingsapp', windowTitle: 'App' })), `${role} "${name}"`).toBe('confirm');
    }
    // A harmless name in the same role is still one click.
    expect(v('click #0', ctx([el(role, 'Font size')], { processName: 'settingsapp', windowTitle: 'App' })), `${role} harmless`).toBe('allow');
  }
});

test('F7.4: ordinary Settings pages open when asked; security and privacy pages always ask', () => {
  expect(v('open "ms-settings:display"', ctx([], { words: 'open display settings' }))).toBe('allow');
  expect(v('open "ms-settings:bluetooth"', ctx([], { words: 'bluetooth settings open pannu' }))).toBe('allow');
  expect(v('open "ms-settings:display"', ctx([], { words: 'write a note' }))).toBe('confirm');
  for (const page of ['windowsdefender', 'privacy-webcam', 'signinoptions', 'yourinfo', 'recovery', 'windowsupdate', 'developers', 'network-proxy']) {
    expect(v(`open "ms-settings:${page}"`, ctx([], { words: 'open settings' })), page).toBe('confirm');
  }
});

test('F7.5: the Start key alone, Windows search and Enter in Start ask first; ordinary Win shortcuts do not', () => {
  const notes = ctx([el('Edit', 'Text editor', { focused: true })]);
  for (const keys of ['win', 'win+s', 'win+q', 'ctrl+esc']) expect(v(`press ${keys}`, notes), keys).toBe('confirm');
  // Held Win plus nothing else is the same bare Start key.
  expect(v('press s', { ...notes, held: ['win'] })).toBe('confirm');
  expect(v('press win+r', notes)).toBe('refuse');
  expect(v('press win+left', notes)).toBe('allow');
  expect(v('press win+d', notes)).toBe('allow');
  const search = ctx([el('Edit', 'Search box', { focused: true })], { processName: 'SearchHost', windowTitle: 'Search' });
  expect(v('press enter', search)).toBe('confirm');
  expect(v('press enter', ctx([el('Edit', 'Search box', { focused: true })], { processName: 'StartMenuExperienceHost', windowTitle: 'Start' }))).toBe('confirm');
});
