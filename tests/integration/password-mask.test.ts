/**
 * Deep Audit #8: password fields are masked in EVERY visible window on the captured display, not only the window in
 * front. Uses the controlled Fixture app (resources/bin/spidy-fixture.exe: a dummy form whose password box holds a fake
 * value) and the real helper's passwords.visible. No mouse or keyboard input; the Fixture is never brought to the front
 * by this test, and it is closed at the end.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { Helper } from '../../src/main/helper';

const helperExe = resolve('resources/bin/spidy-helper.exe'), fixtureExe = resolve('resources/bin/spidy-fixture.exe');
type Rect = [number, number, number, number];
let h: Helper | null = null, fx: ChildProcess | null = null;
afterAll(() => { fx?.kill(); h?.stop?.(); });
const inside = (a: Rect, b: Rect) => a[0] >= b[0] - 2 && a[1] >= b[1] - 2 && a[0] + a[2] <= b[0] + b[2] + 2 && a[1] + a[3] <= b[1] + b[3] + 2;

test.skipIf(!existsSync(helperExe) || !existsSync(fixtureExe))('the password box of a background window is found, and SPIDY\'s own windows can be left out', async () => {
  h = new Helper(helperExe, {}); h.start();
  fx = spawn(fixtureExe, [mkdtempSync(join(tmpdir(), 'spidy-fx-'))], { stdio: 'ignore' });
  let win: { hwnd: number; pid: number; rect: Rect } | undefined;
  for (let i = 0; i < 50 && !win; i++) { await new Promise((r) => setTimeout(r, 200)); win = (await h.call<{ hwnd: number; pid: number; rect: Rect }[]>('windows')).find((w) => w.pid === fx!.pid); }
  expect(win, 'fixture window').toBeTruthy();
  const all = await h.call<{ secure: Rect[]; blind: Rect[]; windows: number; ms: number }>('passwords.visible', { timeoutMs: 6000, perWindowMs: 1500 });
  console.log('passwords.visible', { windows: all.windows, secure: all.secure.length, blind: all.blind.length, ms: all.ms });
  const mine = all.secure.filter((r) => inside(r, win!.rect));
  expect(mine.length, 'the fixture password box, wherever the window is in the stacking order').toBe(1);
  expect(mine[0][2]).toBeGreaterThan(50); expect(mine[0][3]).toBeGreaterThan(8);
  // The foreground window is not required: the fixture may be behind other windows (it is not focused by this test).
  const skipped = await h.call<{ secure: Rect[]; blind: Rect[] }>('passwords.visible', { timeoutMs: 6000, perWindowMs: 1500, skipPids: [fx.pid] });
  expect(skipped.secure.filter((r) => inside(r, win!.rect)).length).toBe(0);
  // A region that does not touch the fixture leaves it out; one that does, keeps it.
  const away = await h.call<{ secure: Rect[] }>('passwords.visible', { region: [win!.rect[0] + win!.rect[2] + 5000, 0, 100, 100], timeoutMs: 3000 });
  expect(away.secure.filter((r) => inside(r, win!.rect)).length).toBe(0);
  const over = await h.call<{ secure: Rect[] }>('passwords.visible', { region: win!.rect, timeoutMs: 6000, perWindowMs: 1500 });
  expect(over.secure.filter((r) => inside(r, win!.rect)).length).toBe(1);
}, 60_000);
