/**
 * Deep Audit F5: the SPIDY link pipe, on the real native helper (no mouse, keyboard or windows are used).
 * Needs resources/bin/spidy-helper.exe (node scripts/build-native.mjs).
 */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { connect, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Helper } from '../../src/main/helper';
import { bridgeCall, currentSid, readLink, SpidyBridge } from '../../src/main/spidy/bridge';

const exe = resolve('resources/bin/spidy-helper.exe');
const run = existsSync(exe) && process.platform === 'win32';
let h: Helper, bridge: SpidyBridge, dir: string; const got: string[] = [];
const ps = (cmd: string) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', windowsHide: true }).trim();
const open = (pipe: string) => new Promise<Socket>((ok, no) => { const c = connect(pipe); c.once('connect', () => ok(c)); c.once('error', no); });
const closed = (c: Socket, ms: number) => new Promise<string>((ok) => { let data = ''; c.setEncoding('utf8'); c.on('data', (d: string) => { data += d; }); c.on('error', () => {}); const t = setTimeout(() => ok(`open ${data}`), ms); c.once('close', () => { clearTimeout(t); ok(`closed ${data}`); }); });

beforeAll(async () => {
  if (!run) return;
  dir = mkdtempSync(join(tmpdir(), 'spidy-link-'));
  h = new Helper(exe, {}); await h.start();
  bridge = new SpidyBridge(dir, { instruct: (t) => got.push(t), stop: () => got.push('STOP'), status: () => ({ run: 'idle' }), show: () => got.push('SHOW') }, h, { idleMs: 1500 });
  await bridge.start();
});
afterAll(async () => { await bridge?.stop(); h?.stop(); });

test.skipIf(!run)('requests with the token work through the helper-owned pipe; wrong tokens are refused', async () => {
  const link = readLink(dir)!;
  expect(link.pipe).toMatch(/^\\\\\.\\pipe\\spidy-computer-[0-9a-f]{32}$/);
  expect(await bridgeCall(link.token, 'status', {}, link.pipe)).toEqual({ run: 'idle' });
  expect(await bridgeCall(link.token, 'instruct', { text: 'Open Notepad' }, link.pipe)).toBe('accepted');
  await expect(bridgeCall('0'.repeat(64), 'stop', {}, link.pipe)).rejects.toThrow(/Not authorised/);
  expect(got).toEqual(['Open Notepad']);
  // The old fixed name is not served.
  await expect(open('\\\\.\\pipe\\spidy-computer')).rejects.toThrow();
});

test.skipIf(!run)('the pipe DACL is protected and grants access to this user only', () => {
  const link = readLink(dir)!, sid = currentSid();
  const sddl = ps(`[System.IO.File]::GetAccessControl('${link.pipe}').GetSecurityDescriptorSddlForm('All')`); // Get-Acl cannot read pipes
  expect(sddl).toContain('D:P');
  const aces = sddl.slice(sddl.indexOf('D:P') + 3).match(/\([^)]*\)/g) ?? [];
  expect(aces).toHaveLength(1);
  expect(aces[0]).toMatch(new RegExp(`^\\(A;;(?:GA|FA|0x1f01ff);;;${sid}\\)$`));
  expect(sddl).not.toMatch(/;;;(?:WD|AN|BU|AU|IU)\)/); // no Everyone, Anonymous, Users, Authenticated users, Interactive
});

test.skipIf(!run)('the token file has inheritance removed and only this user on its ACL', () => {
  const out = execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), [bridge.linkFile], { encoding: 'utf8' });
  const sid = currentSid(), user = ps('[System.Security.Principal.WindowsIdentity]::GetCurrent().Name');
  const entries = out.split(/\r?\n/).map((l) => l.replace(bridge.linkFile, '').trim()).filter((l) => /:\(/.test(l));
  expect(entries).toHaveLength(1);
  expect(entries[0].startsWith(`${user}:`) || entries[0].startsWith(`${sid}:`)).toBe(true);
  expect(entries[0]).toContain('(F)'); expect(entries[0]).not.toContain('(I)'); // not inherited
});

test.skipIf(!run)('a squatted pipe name makes the link refuse to start (first instance)', async () => {
  const name = `spidy-computer-${randomBytes(16).toString('hex')}`;
  const squat = createServer(() => {}); await new Promise<void>((ok) => squat.listen(`\\\\.\\pipe\\${name}`, ok));
  const other = new Helper(exe, {}); await other.start();
  try { await expect(other.call('link.start', { name })).rejects.toMatchObject({ code: 'link_taken' }); }
  finally { other.stop(); squat.close(); }
  await expect(h.call('link.start', { name: 'spidy-computer' })).rejects.toMatchObject({ code: 'bad_request' });
});

test.skipIf(!run)('at most 4 clients at once: the fifth is told busy and dropped', async () => {
  const link = readLink(dir)!;
  const four = await Promise.all([0, 1, 2, 3].map(() => open(link.pipe)));
  await new Promise((r) => setTimeout(r, 150));
  const fifth = await open(link.pipe);
  expect(await closed(fifth, 1000)).toMatch(/^closed .*"busy"/);
  for (const c of four) c.destroy();
  await new Promise((r) => setTimeout(r, 200));
  expect(await bridgeCall(link.token, 'status', {}, link.pipe)).toEqual({ run: 'idle' }); // slots come back
});

test.skipIf(!run)('an idle client is disconnected; an over-long line is dropped', async () => {
  const link = readLink(dir)!;
  const idle = await open(link.pipe); const t0 = Date.now();
  expect(await closed(idle, 4000)).toMatch(/^closed/); expect(Date.now() - t0).toBeGreaterThan(1200);
  const big = await open(link.pipe); const res = closed(big, 3000); big.write('x'.repeat(70_000));
  expect(await res).toMatch(/^closed/);
  const info = await h.call<Record<string, number>>('link.info');
  expect(info.idle).toBeGreaterThanOrEqual(1); expect(info.tooLong).toBeGreaterThanOrEqual(1); expect(info.busy).toBeGreaterThanOrEqual(1);
});
