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
