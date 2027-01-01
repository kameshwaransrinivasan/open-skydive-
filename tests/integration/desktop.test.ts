import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { Helper } from '../../src/main/helper';
import { requireIdle } from './idle';
import type { Rect, UiElement, WindowInfo } from '../../src/shared/types';

// REAL mouse and keyboard, against our own fixture window only. Leave the mouse alone while this runs (about 30 seconds).
const bin = (n: string) => resolve('resources/bin', n), file = join(mkdtempSync(join(tmpdir(), 'slip-fx-')), 'state.json');
const h = new Helper(bin('spidy-helper.exe'), { SPIDY_TEST_INPUT: '1' }); let fx: ChildProcess, win: WindowInfo, els: UiElement[], secure: Rect[];
const state = () => JSON.parse(readFileSync(file, 'utf8')); const until = (f: (s: any) => void) => vi.waitFor(() => f(state()), { timeout: 4000, interval: 60 });
const look = async () => { const r = await h.call('elements', { hwnd: win.hwnd }); els = r.elements; secure = r.secure; return r; };
const find = (name: string, role?: string) => { const e = els.find((x) => x.name === name && (!role || x.role === role)); if (!e) throw new Error(`no ${name} in ${els.map((x) => `${x.role}:${x.name}`).join(', ')}`); return e; };
const mid = (r: Rect) => ({ x: Math.round(r[0] + r[2] / 2), y: Math.round(r[1] + r[3] / 2) }); const act = (k: string, p: Record<string, unknown> = {}) => h.act(k, h.epoch, { bound: win.hwnd, speed: 3, ...p });

beforeAll(async () => {
  requireIdle();
  expect((await h.start()).hooks).toBe(true); fx = spawn(bin('spidy-fixture.exe'), [file, 'SPIDY test window']);
  win = await vi.waitFor(async () => { const w = (await h.call<WindowInfo[]>('windows')).find((x) => x.title === 'SPIDY test window'); if (!w) throw new Error('not yet'); return w; }, { timeout: 8000 });
  await vi.waitFor(() => state(), { timeout: 5000 }); await h.act('focusWindow', h.epoch, { hwnd: win.hwnd }); await look();
}, 80_000);
afterAll(() => { fx?.kill(); h.stop(); });

test('sees the controls, and never the password', async () => { find('Apply', 'Button'); find('Send message', 'Button'); expect(secure).toHaveLength(1); const p = els.find((e) => e.password)!; expect(p).toBeTruthy(); expect(p.value).toBeUndefined(); expect(JSON.stringify(els)).not.toContain('fixture-secret'); });
// The click pad exposes no control of its own, so its place is worked out from the Notes box below it.
const pad = (px: number, py: number) => { const n = find('Notes').rect, k = n[2] / 510; return { x: Math.round(n[0] + px * k), y: Math.round(n[1] + (py - 125) * k) }; };
test('left, double and right click', async () => {
  await act('click', mid(find('Apply').rect)); await until((s) => expect(s.applied).toBe(1));
  await act('click', pad(60, 40)); await until((s) => { expect(Math.abs(s.lastClick[0] - 60)).toBeLessThan(4); expect(Math.abs(s.lastClick[1] - 40)).toBeLessThan(4); });
  await new Promise((r) => setTimeout(r, 600)); await act('click', { ...pad(120, 60), count: 2 }); await until((s) => expect(s.doubles).toBe(1));
  await act('click', { ...pad(120, 60), button: 'right' }); await until((s) => expect(s.rights).toBe(1));
});
test('M1: with swapped mouse buttons, SPIDY\'s left click is still the logical left click', async () => {
  // test.swap makes the helper believe "swap primary and secondary buttons" is on. This PC's buttons are not swapped, so
  // the physical button SPIDY now sends (the right one) must arrive as a right click; in real swapped mode it would be a left one.
  const r0 = state().rights, a0 = state().applied;
  await h.call('test.swap', { on: true });
  try { await act('click', pad(140, 70)); await until((s) => expect(s.rights).toBe(r0 + 1)); expect(state().applied).toBe(a0); }
  finally { await h.call('test.swap', { on: false }); }
  await act('click', mid(find('Apply').rect)); await until((s) => expect(s.applied).toBe(a0 + 1));
});
test('M3: a long drag ends exactly where it was asked, five times', async () => {
  for (const [x, y] of [[230, 40], [40, 100], [180, 110], [90, 20], [210, 95]]) {
    const a = pad(30 + (x % 7), 30), b = pad(x, y); await act('drag', { ...a, x2: b.x, y2: b.y });
    await until((s) => { expect(Math.abs(s.drag[2] - x)).toBeLessThan(3); expect(Math.abs(s.drag[3] - y)).toBeLessThan(3); });
  }
});
test('drags from one place to another', async () => { const a = pad(30, 30), b = pad(200, 90); await act('drag', { ...a, x2: b.x, y2: b.y }); await until((s) => { expect(Math.abs(s.drag[2] - 200)).toBeLessThan(4); expect(Math.abs(s.drag[3] - 90)).toBeLessThan(4); }); });
test('types unicode text at human speed and it lands exactly', async () => { const e = els.find((x) => x.role === 'Edit' && !x.password && x.name !== 'Notes')!; await act('click', mid(e.rect)); const r = await act('type', { text: 'Zoë & Ravi ₹42' }); expect(r).toMatchObject({ typed: 14 }); await until((s) => expect(s.name).toBe('Zoë & Ravi ₹42')); });
test('sets a field through accessibility and reads it back', async () => { const e = els.find((x) => x.role === 'Edit' && !x.password && x.name !== 'Notes')!; expect(await act('setValue', { element: e.id, text: 'direct' })).toBe('direct'); await until((s) => expect(s.name).toBe('direct')); });
test('shortcut', async () => { await act('press', { keys: 'ctrl+shift+k' }); await until((s) => expect(s.shortcut).toBe(true)); });
test('scrolls the list', async () => { const l = els.find((x) => x.role === 'ListItem')!; await act('scroll', { ...mid(l.rect), dx: 0, dy: 600 }); await until((s) => expect(s.scrollTop).toBeGreaterThan(0)); });
test('refuses to type into or change a password field', async () => { const p = els.find((e) => e.password)!; await expect(act('setValue', { element: p.id, text: 'x' })).rejects.toMatchObject({ code: 'secure_field' }); await act('click', mid(p.rect)).catch(() => {}); await expect(act('type', { text: 'leak' })).rejects.toMatchObject({ code: 'secure_field' }); expect(state().passwordChanged).toBeFalsy(); });
test('a click outside the allowed window is refused', async () => { const [x, y, w] = win.rect; await expect(act('click', { x: x + w + 120, y: y + 40 })).rejects.toMatchObject({ code: 'off_target' }); });
test('GB-04: SPIDY never clicks, types or presses into its own windows', async () => {
  // The fixture plays the part of the SPIDY panel (its confirmation button would be "Apply").
  await h.act('focusWindow', h.epoch, { hwnd: win.hwnd }); const n = state().applied;
  await h.call('input.keepFocus', { on: false, pids: [fx.pid] });
  try {
    await expect(act('click', mid(find('Apply').rect))).rejects.toMatchObject({ code: 'own_window' });
    await expect(h.act('click', h.epoch, { ...mid(find('Apply').rect), bound: 0, speed: 3 })).rejects.toMatchObject({ code: 'own_window' });
    await expect(act('type', { text: 'x' })).rejects.toMatchObject({ code: 'own_window' });
    await expect(act('press', { keys: 'enter' })).rejects.toMatchObject({ code: 'own_window' });
    await new Promise((r) => setTimeout(r, 200)); expect(state().applied).toBe(n);
  } finally { await h.call('input.keepFocus', { on: false, pids: [] }); }
  await act('click', mid(find('Apply').rect)); await until((s) => expect(s.applied).toBe(n + 1));
});
test('GB-06: nothing is typed while the person holds a key', async () => {
  const e = els.find((x) => x.role === 'Edit' && !x.password && x.name !== 'Notes')!; await act('click', mid(e.rect));
  const before = state().name, hold = h.call('test.person', { kind: 'holdKey', keys: 'q' }); await new Promise((r) => setTimeout(r, 150));
  await expect(act('type', { text: 'zz' })).rejects.toMatchObject({ code: 'key_held' }); await hold; await new Promise((r) => setTimeout(r, 150));
  expect(state().name).not.toContain('zz'); void before;
  // The takeover above moved the epoch; once the key is up, typing works again.
  await act('click', mid(e.rect)); await act('press', { keys: 'ctrl+a' }); expect(await act('type', { text: 'ok' })).toMatchObject({ typed: 2 }); await until((s) => expect(s.name).toBe('ok'));
});
test('GB-01: a click whose pointer cannot reach the target is not made', async () => {
  const [x, y] = win.rect, n = state().applied; await h.act('focusWindow', h.epoch, { hwnd: win.hwnd });
  await h.call('test.pin', { x: x + 8, y: y + 8, ms: 1500 }); // another program holds the cursor in the corner
  // Either the pointer never got there (refused, nothing applied), or it got there between two pins and the click, which
  // carries its own position (GB-01b), landed exactly on Apply. A click anywhere else is never acceptable.
  const r = await act('click', mid(find('Apply').rect)).then(() => 'clicked', (e) => e.code as string);
  expect(['pointer_not_at_target', 'clicked']).toContain(r); await new Promise((res) => setTimeout(res, 1700));
  expect(state().applied).toBe(r === 'clicked' ? n + 1 : n); const m = state().applied;
  await act('click', mid(find('Apply').rect)); await until((s) => expect(s.applied).toBe(m + 1)); // once free, clicks work
});
test('GB-02: input the hooks never confirm stops the step and reinstalls the hooks', async () => {
  const lost = vi.fn(); h.on('hooks_lost', lost); const [x, y] = win.rect;
  await h.call('test.dropAck', { on: true });
  try { await expect(act('move', { x: x + 40, y: y + 40 })).rejects.toMatchObject({ code: 'not_acknowledged' }); }
  finally { await h.call('test.dropAck', { on: false }); }
  await vi.waitFor(() => expect(lost).toHaveBeenCalled(), { timeout: 2000 });
  await new Promise((r) => setTimeout(r, 2000)); // let the reinstall and any watchdog stop settle
  expect((await h.call('timing')).hooks).toBe(true);
  const n = state().applied; await act('click', mid(find('Apply').rect)); await until((s) => expect(s.applied).toBe(n + 1));
});
test('GB-12: SPIDY reads integrity levels and never clicks or types into a window that runs above it', async () => {
  const lv = await h.call<{ own: number; pid: number }>('test.integrity', { pid: fx.pid });
  expect(lv.own).toBeGreaterThanOrEqual(0x2000); expect(lv.pid).toBe(lv.own); // the test window runs like SPIDY
  const { execSync } = await import('node:child_process');
  const had = execSync('tasklist /FI "IMAGENAME eq Taskmgr.exe" /NH').toString().includes('Taskmgr.exe');
  if (had) return; // the person's own Task Manager is open: leave it alone
  spawn('cmd.exe', ['/c', 'start', '""', 'taskmgr.exe'], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).on('error', () => {}).unref(); // Windows starts it elevated for an administrator; detached so no pipe is held
  try {
    let tm: WindowInfo | undefined;
    await vi.waitFor(async () => { tm = (await h.call<WindowInfo[]>('windows')).find((w) => /taskmgr\.exe$/i.test(w.exe ?? '') && w.rect[2] > 100); expect(tm).toBeTruthy(); }, { timeout: 15000, interval: 300 });
    const tl = await h.call<{ pid: number }>('test.integrity', { pid: tm!.pid });
    if (!(tl.pid > lv.own)) return; // SPIDY itself is elevated here: nothing to refuse
    await h.act('focusWindow', h.epoch, { hwnd: tm!.hwnd }).catch(() => {}); await new Promise((r) => setTimeout(r, 400));
    const [x, y, w] = tm!.rect;
    await expect(h.act('click', h.epoch, { x: x + Math.round(w / 2), y: y + 60, speed: 3 })).rejects.toMatchObject({ code: 'elevated_window' });
  } finally { try { execSync('taskkill /IM Taskmgr.exe /F', { stdio: 'ignore' }); } catch { /* elevated: may need the person */ } }
});
test('an action planned before a stop never runs', async () => { const old = h.epoch, n = state().applied; await h.cancel('test'); await expect(h.act('click', old, { ...mid(find('Apply').rect), bound: win.hwnd })).rejects.toMatchObject({ code: 'cancelled' }); await new Promise((r) => setTimeout(r, 200)); expect(state().applied).toBe(n); });
test('a tag SPIDY already used cannot be replayed to hide input (fresh tag per call, as Skydive)', async () => {
  const [x, y] = win.rect; await act('move', { x: x + 60, y: y + 60 }); const t1 = await h.call<string>('test.lastTag');
  await act('move', { x: x + 90, y: y + 70 }); const t2 = await h.call<string>('test.lastTag');
  expect(t1).not.toBe(t2); expect(t1).toMatch(/^53[0-9a-f]{14}$/); // 56 random bits (Deep Audit F9)
  const seen = vi.fn(); h.on('user_input', seen);
  try { await h.call('test.forge', { extra: t1, dx: 40 }); await vi.waitFor(() => expect(seen).toHaveBeenCalled(), { timeout: 1500 }); }
  finally { h.off?.('user_input', seen); }
});
test('the person moving the mouse takes over within a moment', async () => { const seen = vi.fn(); h.on('user_input', seen); const [x, y, w, t] = win.rect; await h.act('move', h.epoch, { x: x + 20, y: y + 20, speed: 4 }); const before = h.epoch, at = Date.now(), run = act('move', { x: x + w - 20, y: y + t - 20, speed: 0.15 }).then(() => 'finished', (e) => e.code); await new Promise((r) => setTimeout(r, 120)); await h.call('test.person', { kind: 'move' }); expect(await run).toBe('cancelled'); expect(Date.now() - at).toBeLessThan(700); expect(h.epoch).toBeGreaterThan(before); expect(seen).toHaveBeenCalled(); });
test('Keep Focus: typing into SPIDY\'s own window is not a takeover; typing anywhere else still is', async () => {
  const [x, y, w, t] = win.rect, slow = () => act('move', { x: x + w - 30, y: y + t - 30, speed: 0.2 }).then(() => 'finished', (e) => e.code);
  await h.act('focusWindow', h.epoch, { hwnd: win.hwnd }); await h.act('move', h.epoch, { x: x + 30, y: y + 30, speed: 4 });
  await h.call('input.keepFocus', { on: true, pids: [fx.pid] }); // the fixture plays the part of the SPIDY panel
  let run = slow(); await new Promise((r) => setTimeout(r, 120)); await h.call('test.person', { kind: 'keys', keys: 'shift' }); expect(await run).toBe('finished');
  await h.call('input.keepFocus', { on: false, pids: [] }); await h.act('move', h.epoch, { x: x + 30, y: y + 30, speed: 4 });
  run = slow(); await new Promise((r) => setTimeout(r, 120)); await h.call('test.person', { kind: 'keys', keys: 'shift' }); expect(await run).toBe('cancelled');
});
test('a held mouse button is let go on stop', async () => { const [x, y] = win.rect; await h.act('move', h.epoch, { x: x + 300, y: y + 300, speed: 4 }); await act('hold', { key: 'mouse' }); const r = await h.call('cancel', { reason: 'test' }); expect(r.released).toContain('mouse left'); await until((s) => expect(s.mouseDown).toBeFalsy()); });
test('Esc twice is noticed; once is not', async () => { const esc = vi.fn(); h.on('esc_esc', esc); await h.call('test.person', { kind: 'keys', keys: 'esc' }); await new Promise((r) => setTimeout(r, 1200)); expect(esc).not.toHaveBeenCalled(); await h.call('test.person', { kind: 'holdKey', keys: 'esc' }); await new Promise((r) => setTimeout(r, 1200)); expect(esc).not.toHaveBeenCalled(); await h.call('test.person', { kind: 'keys', keys: 'esc' }); await new Promise((r) => setTimeout(r, 150)); await h.call('test.person', { kind: 'keys', keys: 'esc' }); await vi.waitFor(() => expect(esc).toHaveBeenCalledTimes(1), { timeout: 1000 }); });

// Window understanding, Skydive parity (REA 30 Dec: GetGUIThreadInfo focus check while typing; "Input desktop unavailable").
test('W2: typing stops when the cursor moves to another field mid-text; nothing spills into that field', async () => {
  const name = find('Name', 'Edit'); await act('setValue', { element: name.id, text: '' }); await act('click', mid(name.rect));
  await expect(act('type', { text: 'abhopXYZ', delayMs: 40 })).rejects.toMatchObject({ code: 'focus_changed', message: expect.stringMatching(/another field/) });
  await until((s) => expect(s.name).toBe('abhop'));
  expect(String(state().notes ?? '')).not.toContain('XYZ');
});
test('W1: on the lock screen or a UAC prompt no input is sent; a release still goes', async () => {
  const before = state().applied ?? 0;
  expect(await h.call('test.desktop', { name: 'Winlogon' })).toBe('Winlogon');
  try {
    await expect(act('click', mid(find('Apply').rect))).rejects.toMatchObject({ code: 'desktop_unavailable' });
    await expect(act('press', { keys: 'ctrl+shift+k' })).rejects.toMatchObject({ code: 'desktop_unavailable' });
    await expect(act('release')).resolves.toBeDefined();
  } finally { expect(await h.call('test.desktop', { name: '' })).toBe('Default'); }
  await new Promise((r) => setTimeout(r, 300)); expect(state().applied ?? 0).toBe(before);
  expect(await h.call('desktop')).toBe('Default');
});
test('W5: every window says whether it hides itself from screen capture', async () => {
  const w = (await h.call<WindowInfo[]>('windows')).find((x) => x.hwnd === win.hwnd)!; expect(w.captureHidden).toBe(false);
});
