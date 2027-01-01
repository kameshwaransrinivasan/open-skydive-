import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { gate, isGuide, isStop, riskOf } from '../../src/main/agent/decide';
import { parseLine } from '../../src/main/agent/commands';
import { bridgeCall, readLink, SpidyBridge, type LinkPort } from '../../src/main/spidy/bridge';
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

/**
 * A stand-in for the native helper's link.* commands, over a plain Node pipe. It is NOT the secured pipe: the DACL,
 * first-instance, connection-limit and idle rules are proven on the real helper in tests/integration/spidy-link.test.ts.
 */
class FakePort extends EventEmitter implements LinkPort {
  server: Server | null = null; socks = new Map<number, Socket>(); n = 0; starts: string[] = [];
  async call<T>(m: string, p: Record<string, unknown> = {}): Promise<T> {
    if (m === 'link.start') {
      this.starts.push(String(p.name));
      await new Promise<void>((ok) => { this.server = createServer((s) => { const id = ++this.n; this.socks.set(id, s); let buf = ''; s.setEncoding('utf8'); s.on('error', () => {}); s.on('data', (d: string) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); this.emit('link', { conn: id, line: l }); } }); }); this.server.listen(`\\\\.\\pipe\\${String(p.name)}`, ok); });
      return true as T;
    }
    if (m === 'link.send') { this.socks.get(Number(p.conn))?.write(`${String(p.line)}\n`); return true as T; }
    if (m === 'link.stop') { for (const s of this.socks.values()) s.destroy(); await new Promise<void>((ok) => (this.server ? this.server.close(() => ok()) : ok())); this.server = null; return true as T; }
    throw new Error(`unexpected ${m}`);
  }
}
let bridge: SpidyBridge | null = null; afterEach(async () => { await bridge?.stop(); bridge = null; });
test('SPIDY link: token required; requests reach the same instruct path; name and token are new each session (audit F5)', async () => {
  const d = temp(), got: string[] = [], port = new FakePort(), locked: string[] = [];
  writeFileSync(join(d, 'spidy-link.token'), 'a'.repeat(64)); // a fixed token left by an older version
  bridge = new SpidyBridge(d, { instruct: (t) => got.push(t), stop: () => got.push('STOP'), status: () => ({ run: 'idle' }), show: () => got.push('SHOW') }, port, { protect: (f) => locked.push(f) });
  await bridge.start();
  expect(existsSync(join(d, 'spidy-link.token'))).toBe(false);
  const link = readLink(d)!; expect(link.token).toMatch(/^[0-9a-f]{64}$/); expect(link.pipe).toMatch(/^\\\\\.\\pipe\\spidy-computer-[0-9a-f]{32}$/);
  expect(link.pipe).not.toBe('\\\\.\\pipe\\spidy-computer');
  expect(locked).toEqual([join(d, 'spidy-link.json')]); // the token file is locked to this user before the token is written
  expect(await bridgeCall(link.token, 'status', {}, link.pipe)).toEqual({ run: 'idle' });
  expect(await bridgeCall(link.token, 'instruct', { text: 'Open Notepad' }, link.pipe)).toBe('accepted'); expect(await bridgeCall(link.token, 'stop', {}, link.pipe)).toBe('stopped');
  await expect(bridgeCall('wrong', 'instruct', { text: 'Delete everything' }, link.pipe)).rejects.toThrow(/Not authorised/);
  await expect(bridgeCall(link.token, 'format', {}, link.pipe)).rejects.toThrow(/Unknown/);
  expect(got).toEqual(['Open Notepad', 'STOP']); expect(bridge.info()).toMatchObject({ requests: 4, refused: 1, running: true });
  // Stop deletes the token file; the next session has a different pipe and token, and the old token is refused.
  await bridge.stop(); expect(existsSync(join(d, 'spidy-link.json'))).toBe(false);
  await bridge.start(); const next = readLink(d)!;
  expect(next.pipe).not.toBe(link.pipe); expect(next.token).not.toBe(link.token); expect(port.starts).toHaveLength(2);
  await expect(bridgeCall(link.token, 'status', {}, next.pipe)).rejects.toThrow(/Not authorised/);
  // A helper restart ("ready") reopens the link with a fresh name.
  port.emit('ready', {}); await new Promise((r) => setTimeout(r, 50)); await port.call('link.stop'); // old server closed by the test double
  expect(port.starts).toHaveLength(3);
});
test('SPIDY link: if the token file cannot be locked, the link does not start', async () => {
  const d = temp(), port = new FakePort();
  bridge = new SpidyBridge(d, { instruct: () => 0, stop: () => 0, status: () => 0, show: () => 0 }, port, { protect: () => { throw new Error('icacls refused'); } });
  await expect(bridge.start()).rejects.toThrow(/could not protect/);
  expect(bridge.info().running).toBe(false); expect(existsSync(join(d, 'spidy-link.json'))).toBe(false);
});

test('a sidecar can run at a set OS priority (the STT recognizer runs above normal so the voice stays responsive under load)', async () => {
  const { JsonlProcess } = await import('../../src/main/spidy/sidecar');
  const { constants, getPriority } = await import('node:os');
  const p = new JsonlProcess('probe', process.execPath, ['-e', 'setTimeout(() => {}, 5000)']); p.priority = constants.priority.PRIORITY_ABOVE_NORMAL; p.start();
  try { expect(getPriority(p.pid!)).toBe(constants.priority.PRIORITY_ABOVE_NORMAL); } finally { await p.stop(500); }
});
