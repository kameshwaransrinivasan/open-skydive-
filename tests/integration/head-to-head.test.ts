import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { requireIdle } from './idle';

// Head-to-head with Skydive (30 Dec, owner-approved): SPIDY COMPUTER with Qwen3.5-2B (local Ollama) gets the same seven typed
// tasks, in the same order, that the real Skydive was given (scripts/qa/skydive-task.ps1). Each result is read back with
// the same independent checker (scripts/qa/h2h-verify.ps1) and the same cleanup (scripts/qa/h2h-clean.ps1, run only when
// none of those apps was open before). Results: test-results/head-to-head.json and test-results/h2h-spidy-home.png.
// Run (normal user, nobody at the mouse):  SPIDY_H2H=1 npx vitest run tests/integration/head-to-head.test.ts
const RUN = process.env.SPIDY_H2H === '1', HARD = process.env.SPIDY_H2H_HARD === '1', SET2 = process.env.SPIDY_H2H_SET2 === '1', ONLY = process.env.SPIDY_H2H_ONLY ?? '';
const BASE = process.env.SPIDY_OLLAMA_URL ?? 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M';
const dir = mkdtempSync(join(tmpdir(), 'spidy-h2h-')), out = resolve('test-results'); mkdirSync(out, { recursive: true });
const report: Record<string, any> = { at: new Date().toISOString(), model: MODEL, runs: [] };
let app: ElectronApplication;
const psFile = (file: string, ...args: string[]) => { try { return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, ...args], { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return `ERROR ${(e as Error).message.slice(0, 200)}`; } };
const verify = (what: string, ...extra: string[]) => { const r = psFile('scripts/qa/h2h-verify.ps1', '-What', what, ...extra); try { return JSON.parse(r); } catch { return { raw: r }; } };
const clean = () => psFile('scripts/qa/h2h-clean.ps1');
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const inApp = <T,>(f: (t: any, a: any) => T | Promise<T>, arg?: unknown) => app.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, a), [f.toString(), arg] as const) as Promise<T>;
const settled = (ms: number) => vi.waitFor(async () => { const r = await inApp((t) => (t.agent.active || !t.agent.session ? '' : t.agent.state)); if (!r) throw new Error('still working'); return r; }, { timeout: ms, interval: 250 });
const events = () => inApp<string[]>((t) => t.agent.session?.events.map((e: any, _i: number, all: any[]) => `+${((e.at - all[0].at) / 1000).toFixed(1)}s ${e.kind}${e.ok === false ? '!' : ''}: ${String(e.text).slice(0, 160)}`) ?? []);

beforeAll(async () => {
  if (!RUN && !HARD && !SET2 && !ONLY) return;
  requireIdle();
  const open = verify('windows'); if ((open.windows ?? []).length || (open.explorer ?? []).length) throw new Error(`Close these first, so nothing of yours is closed: ${JSON.stringify(open)}`);
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: join(dir, 'profile') } as Record<string, string> });
  const ws = await page('workspace'); await page('panel');
  await ws.evaluate(async ([url, model]) => { const s = (window as any).slip; await s.call('setConsent', 'screen', true); await s.call('setConsent', 'control', true);
    await s.call('saveModel', { id: 'qwen35-2b', label: 'Qwen3.5-2B', kind: 'ollama', model, baseUrl: url, hasKey: false, coords: 'auto', local: { contextTokens: 8192, maxOutput: 512, keepAliveMin: 5 } });
    await s.call('updateSettings', { cursorSpeed: 2, pace: 'balanced', capture: 'display', sendScreenshots: true }); }, [BASE, MODEL] as const);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=workspace'))!.minimize());
}, 120_000);
afterAll(async () => { if (!RUN && !HARD && !SET2 && !ONLY) return; writeFileSync(join(out, 'head-to-head.json'), JSON.stringify(report, null, 2)); await app?.close(); clean(); }, 90_000);

const run = async (task: string, what: string, limitMs = 240_000, extra: string[] = []) => {
  await inApp((t) => { t.agent.newSession(); }); const t0 = Date.now();
  // Not awaited: instruct resolves only when the task ends, and a stuck task must still time out and show its events.
  void inApp((t, a) => t.instruct(a, { via: 'text' }), task).catch(() => {}); await new Promise((r) => setTimeout(r, 500));
  const end = await settled(limitMs).catch(async () => { await inApp(async (t) => { await t.agent.stop('Test timed out'); }); return 'TIMED OUT'; });
  const s = (Date.now() - t0) / 1000; await new Promise((r) => setTimeout(r, 2000));
  const result = verify(what, ...extra), answer = await inApp((t) => t.state.answer || t.state.error), ev = await events();
  const acts = ev.filter((e) => e.startsWith('action')).length;
  const perf = await inApp((t) => t.agent.perf?.slice(-20) ?? []).catch(() => []);
  report.runs.push({ task, end, seconds: Math.round(s * 100) / 100, answer, result, actions: acts, events: ev, perf });
  console.log(`${task}: ${end} in ${s.toFixed(1)} s — ${answer}\n  result ${JSON.stringify(result)}\n  ${ev.join('\n  ')}`);
  return result;
};

// The seven tasks Skydive was given at 23:13–23:24, in that order. A failure is recorded and the sequence goes on, as it did
// for Skydive; the checks at the end say which ones failed.
test.skipIf(!RUN)('head-to-head: the seven tasks Skydive did, done by SPIDY', async () => {
  const ok: Record<string, boolean> = {};
  let r = await run('Open Notepad and type: head to head one', 'notepad'); ok.notepad = (r.texts ?? []).some((t: string) => t.trim().toLowerCase() === 'head to head one'); // exactly once, in its own tab clean();
  r = await run('Open Calculator and calculate 125 times 8', 'calc'); ok.calc = /\b1,?000\b/.test(r.display ?? ''); clean();
  r = await run('Open File Explorer and go to the Downloads folder', 'explorer'); ok.explorer = (r.titles ?? []).includes('Downloads'); clean();
  r = await run('Open Chrome and search for Python documentation', 'chrome'); ok.chrome = (r.titles ?? []).some((t: string) => /python documentation/i.test(t));
  // Chrome may reopen tabs left from an earlier session, so the change in tabs is what counts: +1 with Wikipedia in front, then −1.
  const before = (verify('tabs').tabs ?? []).length; report.tabsBefore = before;
  r = await run('Open Wikipedia in a new tab', 'tabs'); ok.newTab = (r.tabs ?? []).length === before + 1 && /^\*wikipedia/i.test((r.tabs ?? []).find((t: string) => t.startsWith('*')) ?? '');
  r = await run('Close this tab', 'tabs'); ok.closeTab = (r.tabs ?? []).length === before && !(r.tabs ?? []).some((t: string) => /wikipedia/i.test(t)); clean();
  r = await run('Open Paint and draw a home', 'paint', 300_000, ['-Save', join(out, 'h2h-spidy-home.png')]); ok.home = (r.colourPermille ?? 0) >= 100;
  report.ok = ok; console.log(JSON.stringify(ok));
  expect(ok).toEqual({ notepad: true, calc: true, explorer: true, chrome: true, newTab: true, closeTab: true, home: true });
}, 1_500_000);

// The harder painting (owner's request, 30 Dec 23:42): the same words Skydive got. Skydive drew it in 126.8 s; the picture
// is docs/rea/live/h2h/skydive-sunset.png. Only the canvas measures are recorded here: a scene SPIDY has no plan for is a
// test of the model, and the pictures are compared by eye in docs/HEAD_TO_HEAD_COMPARISON.md.
test.skipIf(!HARD)('head-to-head, hard painting: a sunset over mountains with a lake and a tree', async () => {
  const r = await run('Open Paint and draw a sunset over mountains with a lake and a tree', 'paint', 420_000, ['-Save', join(out, 'h2h-spidy-sunset.png')]);
  report.hard = r; expect(r.colourPermille ?? 0).toBeGreaterThan(0);
}, 600_000);

// Set 2 (owner, 31 Dec 01:20): a YouTube channel's latest video, a home with a car and people, a whole paragraph in Notepad,
// and a document with spelling mistakes to find and correct. Skydive gets the same words (scripts/qa/skydive-task.ps1).
export const PARAGRAPH = 'Spidy Computer is a desktop assistant that looks at the screen and works with the mouse and keyboard. It opens apps, types text, searches the web and draws pictures, and it checks every step before it says that the work is done.';
// "jumpd" may be "jumped" (Skydive) or "jumps" (the well-known pangram): both are right.
export const TYPOS = { wrong: 'Teh quick brown fox jumpd over the lazzy dog. Speling mistakes shuold be fixed.', right: 'The quick brown fox jumped over the lazy dog. Spelling mistakes should be fixed.', alsoRight: 'The quick brown fox jumps over the lazy dog. Spelling mistakes should be fixed.' };
test.skipIf(!SET2)('head-to-head set 2: YouTube channel, home with car and people, paragraph, spelling mistakes', async () => {
  const ok: Record<string, boolean> = {};
  let r = await run('Open YouTube and go to the AI with Thuri channel and play the latest video', 'youtube', 300_000);
  ok.youtube = /\/watch\?v=/.test(r.url ?? '') && /youtube/i.test((r.titles ?? [])[0] ?? ''); report.youtube = r; clean();
  r = await run('Open Paint and draw a home with a car and people', 'paint', 420_000, ['-Save', join(out, 'h2h-spidy-home-car-people.png')]); ok.homeCarPeople = (r.colourPermille ?? 0) >= 100; clean();
  r = await run(`Open Notepad and type this paragraph: ${PARAGRAPH}`, 'notepad', 300_000);
  const typed = (r.texts ?? []).map((t: string) => t.replace(/\r/g, '').trim()); ok.paragraph = typed.includes(PARAGRAPH); report.paragraphTexts = typed; clean();
  const file = join(dir, 'spelling.txt'); writeFileSync(file, TYPOS.wrong);
  spawn('notepad.exe', [file], { detached: true, stdio: 'ignore' }).unref(); // not cmd start: Notepad would inherit the output pipe and the test would wait for it to close
  await vi.waitFor(() => { if (!(verify('windows').windows ?? []).some((w: string) => /spelling\.txt/i.test(w))) throw new Error('Notepad not open yet'); }, { timeout: 30_000, interval: 1000 }); await new Promise((ok2) => setTimeout(ok2, 3000));
  // Same words Skydive got (it fixed all five and saved the file, 32.4 s). Only the spelling.txt tab is read: Notepad reopens
  // earlier tabs, which can be the owner's own files.
  r = await run('Correct the spelling mistakes in spelling.txt in Notepad', 'notepadtabs', 300_000, ['-Tab', '^\\*?spelling\\.txt']);
  const fixed = (r.tabs ?? []).map((t: { text: string }) => t.text.replace(/\r/g, '').trim()); ok.spelling = fixed.includes(TYPOS.right) || fixed.includes(TYPOS.alsoRight);
  report.spelling = { tabs: fixed, onDisk: readFileSync(file, 'utf8') }; clean();
  report.ok2 = ok; console.log(JSON.stringify(ok));
  expect(Object.keys(ok)).toHaveLength(4);
}, 1_800_000);

// One task of set 2 alone (SPIDY_H2H_ONLY=youtube|paragraph|spelling|home), for fixing one problem at a time.
test.skipIf(!ONLY)('head-to-head, one task', async () => {
  if (ONLY === 'spelling') { const file = join(dir, 'spelling.txt'); writeFileSync(file, TYPOS.wrong); spawn('notepad.exe', [file], { detached: true, stdio: 'ignore' }).unref(); // not cmd start: Notepad would inherit the output pipe and the test would wait for it to close
  await vi.waitFor(() => { if (!(verify('windows').windows ?? []).some((w: string) => /spelling\.txt/i.test(w))) throw new Error('Notepad not open yet'); }, { timeout: 30_000, interval: 1000 }); await new Promise((r) => setTimeout(r, 3000));
    const r = await run('Correct the spelling mistakes in spelling.txt in Notepad', 'notepadtabs', 240_000, ['-Tab', '^\\*?spelling\\.txt']); report.only = { r, onDisk: readFileSync(file, 'utf8') }; }
  if (ONLY === 'paragraph') { const r = await run(`Open Notepad and type this paragraph: ${PARAGRAPH}`, 'notepad', 240_000); report.only = r; }
  if (ONLY === 'home') { const r = await run('Open Paint and draw a home with a car and people', 'paint', 420_000, ['-Save', join(out, 'h2h-spidy-home-car-people.png')]); report.only = r; }
  if (ONLY === 'youtube') { const r = await run('Open YouTube and go to the AI with Thuri channel and play the latest video', 'youtube', 300_000); report.only = r; }
  clean();
}, 600_000);
