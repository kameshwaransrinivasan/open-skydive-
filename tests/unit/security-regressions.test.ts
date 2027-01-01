/**
 * Regression tests for the Deep Audit remediation (audited commit 0034dae). Each block names the finding it guards.
 * These are unit tests: they prove the rule, not behaviour on a real desktop.
 */
import { describe, expect, test } from 'vitest';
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

describe('Deep Audit #10: strict local Ollama address', () => {
  test('user info, paths, queries and fragments are refused; localhost is pinned to 127.0.0.1', async () => {
    const { isLocalUrl, localOrigin } = await import('../../src/main/providers/local-url');
    for (const u of ['http://user:pass@127.0.0.1:11434', 'http://127.0.0.1@evil.example:11434', 'http://127.0.0.1:11434/api/x', 'http://127.0.0.1:11434/?q=1', 'http://127.0.0.1:11434/#f', 'http://localhost.evil.example:11434', 'http://0.0.0.0:11434'])
      expect(isLocalUrl(u), u).toBe(false);
    expect(localOrigin('http://localhost:11434')).toBe('http://127.0.0.1:11434');
    expect(localOrigin('http://LOCALHOST:11434/v1/')).toBe('http://127.0.0.1:11434');
    expect(localOrigin('http://[::1]:11434')).toBe('http://[::1]:11434');
  });
});

describe('Deep Audit #10: frame decoder bounds', () => {
  test('a zero-length JPEG segment is refused instead of looping forever', async () => {
    const { decodeJpeg } = await import('../../src/main/agent/frame-pad');
    expect(() => decodeJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0xff, 0xd9]))).toThrow(/segment length/);
    expect(() => decodeJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x40]))).toThrow(/segment length/); // past the end
  });
  test('PNG image data that inflates past its header size is refused (no decompression bomb)', async () => {
    const { decodeFrame } = await import('../../src/main/agent/frame-pad');
    const { deflateSync, crc32 } = await import('node:zlib');
    const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([Buffer.from(t), d])) >>> 0); return Buffer.concat([l, Buffer.from(t), d, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
    const png = (raw: Buffer) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
    expect(decodeFrame({ mediaType: 'image/png', base64: png(Buffer.alloc(14)) } as never)).toMatchObject({ width: 2, height: 2 });
    expect(() => decodeFrame({ mediaType: 'image/png', base64: png(Buffer.alloc(50_000_000)) } as never)).toThrow();
  });
});

describe('Deep Audit #10: memory refuses modern credential formats', () => {
  test('GitHub, GitLab, Slack, AWS, Stripe, JWT, PEM and bearer tokens are recognised; ordinary notes are not', async () => {
    const { isSecret } = await import('../../src/main/spidy/memory');
    const fake = (...p: string[]) => p.join(''); // built at run time so no credential-shaped literal sits in the source
    for (const t of [fake('ghp_', 'a'.repeat(36)), fake('github_pat_', 'A1_'.repeat(10)), fake('glpat-', 'x'.repeat(20)), fake('xox', 'b-', '1'.repeat(12)),
      fake('AK', 'IA', 'ABCDEFGHIJKLMNOP'), fake('sk_', 'live_', 'a'.repeat(24)), fake('eyJ', 'hbGciOiJIUzI1', '.', 'eyJ', 'zdWIiOiIxMjM0', '.sig'),
      fake('-----BEGIN ', 'RSA PRIVATE KEY-----'), fake('Bearer ', 'abcdefghijklmnopqrstuvwx')])
      expect(isSecret(`remember ${t}`), t.slice(0, 8)).toBe(true);
    for (const t of ['I prefer dark mode', 'My manager is Priya', 'Open Chrome at 9 am', 'AKIAH is a word']) expect(isSecret(t), t).toBe(false);
  });
});

describe('Deep Audit #10: no environment overrides in an installed app', () => {
  test('SPIDY_/SLIPSTREAM_ variables (data folder, recordings, test mode) are read only when not packaged', async () => {
    const { readFileSync } = await import('node:fs');
    const main = readFileSync('src/main/main.ts', 'utf8');
    expect(main).toMatch(/const env = \(k: string\) => \(app\.isPackaged \? undefined : process\.env\[`SPIDY_\$\{k\}`\]/);
    expect(main.match(/process\.env\[/g)).toHaveLength(2); // only inside env()
  });
});

describe('Deep Audit #10: sessions and memory are protected at rest', () => {
  test('with a protector, sessions and memory are written encrypted, read back, and old plain files still load', async () => {
    const { mkdtempSync, readFileSync, readdirSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
    const { setProtector, readJson, Store } = await import('../../src/main/store');
    const { MemoryStore } = await import('../../src/main/spidy/memory');
    // Test double for DPAPI (XOR): checks the plumbing, not the cipher; main.ts plugs in Electron safeStorage.
    const x = (b: Buffer) => Buffer.from(b.map((v) => v ^ 0x5a));
    setProtector({ encrypt: (t) => x(Buffer.from(t)), decrypt: (b) => x(b).toString() });
    try {
      const d = mkdtempSync(join(tmpdir(), 'dp-'));
      const m = new MemoryStore(d); m.add('I like the dark theme', 'person');
      const raw = readFileSync(join(d, 'memory.json'), 'utf8'); void readdirSync;
      expect(raw.startsWith('SPIDY-DPAPI-1\n')).toBe(true); expect(raw).not.toContain('dark theme');
      expect(new MemoryStore(d).list().map((i) => i.text)).toEqual(['I like the dark theme']);
      writeFileSync(join(d, 'plain.json'), JSON.stringify({ a: 1 })); expect(readJson(join(d, 'plain.json'))).toEqual({ a: 1 });
      const s = new Store(d, d); s.update({ keepHistory: true } as never);
      s.saveSession({ id: 'abc', title: 'private words', turns: [] } as never);
      expect(readFileSync(join(d, 'settings.json'), 'utf8')).toContain('keepHistory'); // settings stay plain JSON
      const sessFile = join(d, 'sessions', 'abc.json'); expect(readFileSync(sessFile, 'utf8')).not.toContain('private words');
      expect(s.session('abc')).toMatchObject({ title: 'private words' });
      setProtector(null); expect(readJson(sessFile)).toBeNull(); // cannot open without DPAPI: treated as absent
    } finally { setProtector(null); }
  });
});
