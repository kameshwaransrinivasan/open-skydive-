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
const h = new Helper(bin('spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' }); let fx: ChildProcess, win: WindowInfo, els: UiElement[], secure: Rect[];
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
test('drags from one place to another', async () => { const a = pad(30, 30), b = pad(200, 90); await act('drag', { ...a, x2: b.x, y2: b.y }); await until((s) => { expect(Math.abs(s.drag[2] - 200)).toBeLessThan(4); expect(Math.abs(s.drag[3] - 90)).toBeLessThan(4); }); });
test('types unicode text at human speed and it lands exactly', async () => { const e = els.find((x) => x.role === 'Edit' && !x.password && x.name !== 'Notes')!; await act('click', mid(e.rect)); const r = await act('type', { text: 'Zoë & Ravi ₹42' }); expect(r).toMatchObject({ typed: 14 }); await until((s) => expect(s.name).toBe('Zoë & Ravi ₹42')); });
test('sets a field through accessibility and reads it back', async () => { const e = els.find((x) => x.role === 'Edit' && !x.password && x.name !== 'Notes')!; expect(await act('setValue', { element: e.id, text: 'direct' })).toBe('direct'); await until((s) => expect(s.name).toBe('direct')); });
test('shortcut', async () => { await act('press', { keys: 'ctrl+shift+k' }); await until((s) => expect(s.shortcut).toBe(true)); });
test('scrolls the list', async () => { const l = els.find((x) => x.role === 'ListItem')!; await act('scroll', { ...mid(l.rect), dx: 0, dy: 600 }); await until((s) => expect(s.scrollTop).toBeGreaterThan(0)); });
test('refuses to type into or change a password field', async () => { const p = els.find((e) => e.password)!; await expect(act('setValue', { element: p.id, text: 'x' })).rejects.toMatchObject({ code: 'secure_field' }); await act('click', mid(p.rect)).catch(() => {}); await expect(act('type', { text: 'leak' })).rejects.toMatchObject({ code: 'secure_field' }); expect(state().passwordChanged).toBeFalsy(); });
test('a click outside the allowed window is refused', async () => { const [x, y, w] = win.rect; await expect(act('click', { x: x + w + 120, y: y + 40 })).rejects.toMatchObject({ code: 'off_target' }); });
test('an action planned before a stop never runs', async () => { const old = h.epoch, n = state().applied; await h.cancel('test'); await expect(h.act('click', old, { ...mid(find('Apply').rect), bound: win.hwnd })).rejects.toMatchObject({ code: 'cancelled' }); await new Promise((r) => setTimeout(r, 200)); expect(state().applied).toBe(n); });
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
