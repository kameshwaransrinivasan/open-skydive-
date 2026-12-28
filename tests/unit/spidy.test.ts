import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { gate, isGuide, isStop, riskOf } from '../../src/main/agent/decide';
import { parseLine } from '../../src/main/agent/commands';
import { bridgeCall, SpidyBridge } from '../../src/main/spidy/bridge';
import { stripWake } from '../../src/main/spidy/language';
import { isSecret, MemoryStore } from '../../src/main/spidy/memory';
import type { UiElement } from '../../src/shared/types';

const temp = () => mkdtempSync(join(tmpdir(), 'spidy-'));
const el = (role: string, name: string, extra: Partial<UiElement> = {}): UiElement => ({ id: name, role, name, rect: [0, 0, 10, 10], enabled: true, ...extra });
const ctx = (elements: UiElement[], processName = 'notepad', windowTitle = 'Untitled') => ({ guide: false, elements, processName, windowTitle, task: '', private: false });

test('stop in English, Tanglish and Tamil script (typed, or sent over the SPIDY link)', () => {
  for (const t of ['stop', 'Stop Spidy', 'hey spidy stop', 'SPIDY STOP.', 'cancel', 'niruthu', 'Niruthunga.', 'podhum', 'podhum spidy', 'ellaam niruthu', 'stop pannu', 'நிறுத்து', 'போதும்', 'எல்லாம் நிறுத்து', 'ஸ்டாப்', 'stop பண்ணு', 'ஸ்பைடி நிறுத்து', 'stop everything']) expect(isStop(t), t).toBe(true);
  for (const t of ['stop the music in Spotify', 'bus stop la iru', 'niruthu nu type pannu', 'நிறுத்தம் எங்கே', 'stop button enga irukku?']) expect(isStop(t), t).toBe(false);
  // Corrections take back one step; on their own (a segment boundary can leave them alone) they never stop everything.
  for (const t of ['vendaam', 'vendam', 'YouTube vendam', 'வேண்டாம்', 'illai', 'illa', 'wait', 'no', 'Wait, YouTube vendam.']) expect(isStop(t), t).toBe(false);
});
test('show-me requests in Tanglish and Tamil switch to drawing, never clicking', () => {
  for (const t of ['Photoshop-la layer mask enga irukku?', 'File menu enga iruku', 'save button kaattu', 'இது எங்க இருக்கு', 'எப்படி save பண்றது']) expect(isGuide(t), t).toBe(true);
  expect(isGuide('Excel open panni sheet create pannu')).toBe(false);
});
test('sensitive actions are recognised in Tamil script and Tanglish, not only English', () => {
  expect(riskOf('அனுப்பு')).toMatch(/sends/); expect(riskOf('mail anuppu')).toMatch(/sends/); expect(riskOf('send பண்ணு')).toMatch(/sends/);
  expect(riskOf('இதை நீக்கு')).toMatch(/remove/); expect(riskOf('file delete pannu')).toMatch(/remove/); expect(riskOf('azhichidu')).toMatch(/remove/);
  expect(riskOf('பணம் செலுத்து')).toMatch(/money/); expect(riskOf('panam anuppu')).toMatch(/sends|money/); expect(riskOf('order pannu')).toMatch(/money/);
  expect(riskOf('Open the notes')).toBeNull(); expect(riskOf('mail check பண்ணி')).toBeNull();
});
test('the gate pauses before a Tamil-labelled send button and refuses password fields', () => {
  const els = [el('Button', 'அனுப்பு'), el('Edit', 'கடவுச்சொல்', { password: true }), el('Button', 'சேமி')];
  expect(gate({ op: 'click', at: { el: 0 }, button: 'left', count: 1 }, ctx(els, 'chrome', 'Gmail')).kind).toBe('confirm');
  expect(gate({ op: 'type', text: 'x', el: 1 }, ctx(els)).kind).toBe('refuse');
  expect(gate({ op: 'click', at: { el: 2 }, button: 'left', count: 1 }, ctx(els)).kind).toBe('allow');
});
test('a leading wake phrase is dropped from an instruction, and nothing else', () => {
  expect(stripWake('Hey Spidy, open Chrome')).toBe('open Chrome'); expect(stripWake('ஹேய் ஸ்வரிடி என் mail-அ check பண்ணி')).toBe('என் mail-அ check பண்ணி'); expect(stripWake('spidey open notepad')).toBe('open notepad');
  expect(stripWake('Spotify open pannu')).toBe('Spotify open pannu'); expect(stripWake('Spider-Man video play pannu')).toBe('Spider-Man video play pannu');
});
test('memory: add, edit, delete, reset; secrets are refused; survives a restart', () => {
  const d = temp(), m = new MemoryStore(d); m.add('I use Edge, not Chrome', 'person'); m.add('Reply in Tanglish', 'agent');
  expect(new MemoryStore(d).list().map((x) => x.text).sort()).toEqual(['I use Edge, not Chrome', 'Reply in Tanglish']);
  const id = m.list()[0].id; m.edit(id, 'Reply in English'); expect(m.list().some((x) => x.text === 'Reply in English')).toBe(true); m.remove(id); expect(m.list()).toHaveLength(1);
  expect(() => m.add('my password is hunter2', 'agent')).toThrow(/password/); expect(() => m.add('card 4111 1111 1111 1111', 'person')).toThrow(); expect(isSecret('OTP 123456')).toBe(true);
  m.reset(); expect(new MemoryStore(d).list()).toEqual([]); expect(readFileSync(join(d, 'memory.json'), 'utf8')).toBe('[]');
  expect(m.forPrompt()).toBe('');
});
test('the planner can ask to remember', () => { expect(parseLine('remember "Uses Edge"')).toEqual({ op: 'remember', text: 'Uses Edge' }); expect(gate({ op: 'remember', text: 'x' }, ctx([])).kind).toBe('allow'); });

let bridge: SpidyBridge | null = null; afterEach(async () => { await bridge?.stop(); bridge = null; });
test('SPIDY link: a real named pipe; the token is required; requests reach the same instruct path', async () => {
  const d = temp(), got: string[] = [], pipe = `\\\\.\\pipe\\spidy-test-${process.pid}-${Date.now()}`;
  bridge = new SpidyBridge(d, { instruct: (t) => got.push(t), stop: () => got.push('STOP'), status: () => ({ run: 'idle' }), show: () => got.push('SHOW') }, pipe); await bridge.start();
  const token = readFileSync(join(d, 'spidy-link.token'), 'utf8').trim(); expect(token).toMatch(/^[0-9a-f]{64}$/);
  expect(await bridgeCall(token, 'status', {}, pipe)).toEqual({ run: 'idle' });
  expect(await bridgeCall(token, 'instruct', { text: 'Open Notepad' }, pipe)).toBe('accepted'); expect(await bridgeCall(token, 'stop', {}, pipe)).toBe('stopped');
  await expect(bridgeCall('wrong', 'instruct', { text: 'Delete everything' }, pipe)).rejects.toThrow(/Not authorised/);
  await expect(bridgeCall(token, 'format', {}, pipe)).rejects.toThrow(/Unknown/);
  expect(got).toEqual(['Open Notepad', 'STOP']); expect(bridge.info()).toMatchObject({ requests: 4, refused: 1, running: true });
});

test('a sidecar can run at a set OS priority (the STT recognizer runs above normal so the voice stays responsive under load)', async () => {
  const { JsonlProcess } = await import('../../src/main/spidy/sidecar');
  const { constants, getPriority } = await import('node:os');
  const p = new JsonlProcess('probe', process.execPath, ['-e', 'setTimeout(() => {}, 5000)']); p.priority = constants.priority.PRIORITY_ABOVE_NORMAL; p.start();
  try { expect(getPriority(p.pid!)).toBe(constants.priority.PRIORITY_ABOVE_NORMAL); } finally { await p.stop(500); }
});
