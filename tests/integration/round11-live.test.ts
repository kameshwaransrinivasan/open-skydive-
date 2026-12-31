import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, expect, test, vi } from 'vitest';
import { requireIdle } from './idle';
import { eraseMark, underline } from '../../src/shared/marks';
import type { Drawing } from '../../src/shared/types';

// Round 11, for real (owner-approved 31 Dec): a 10-second screen recording, ink and erase on the real overlay, and a real
// crash of SPIDY in the middle of a task followed by reopening and Continue. Throw-away profile and recordings folder;
// the only app the agent opens is Calculator, and only Calculator windows SPIDY opened are closed again.
// Run: set SPIDY_R11=1 && npx vitest run tests/integration/round11-live.test.ts --no-file-parallelism
const on = process.env.SPIDY_R11 === '1';
const BASE = 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M';
const dir = mkdtempSync(join(tmpdir(), 'spidy-r11-')), profile = join(dir, 'profile'), recs = join(dir, 'recordings');
const out = resolve('test-results'); mkdirSync(out, { recursive: true });
const report: Record<string, unknown> = { at: new Date().toISOString() };
let app: ElectronApplication | null = null;
const ps = (s: string) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', s], { encoding: 'utf8', timeout: 20_000 }).trim(); } catch (e) { return `ERROR ${(e as Error).message.slice(0, 200)}`; } };
const calcPids = () => ps('(Get-Process CalculatorApp -ErrorAction SilentlyContinue).Id -join ","').split(',').filter(Boolean).map(Number);
const calcBefore = calcPids();
const inApp = <T,>(f: (t: any, a: any) => T | Promise<T>, arg?: unknown) => app!.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, a), [f.toString(), arg] as const) as Promise<T>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function launch(setup: boolean) {
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: profile, SPIDY_RECORDINGS: recs } as Record<string, string> });
  await vi.waitFor(() => { if (!app!.windows().some((w) => w.url().includes('view=panel'))) throw new Error('not yet'); }, { timeout: 30_000 });
  await vi.waitFor(async () => { if (!(await inApp((t) => !!t))) throw new Error('not yet'); }, { timeout: 30_000 });
  if (setup) await inApp(async (t, a) => {
    await t.api.setConsent('screen', true); await t.api.setConsent('control', true);
    await t.api.saveModel({ id: 'qwen35-2b', label: 'Qwen3.5-2B', kind: 'ollama', model: a[1], baseUrl: a[0], hasKey: false, coords: 'auto', local: { contextTokens: 8192, maxOutput: 512, keepAliveMin: 5 } });
    await t.api.updateSettings({ cursorSpeed: 2, pace: 'balanced', capture: 'display', sendScreenshots: true });
  }, [BASE, MODEL]);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=workspace'))?.minimize());
}
afterAll(async () => {
  writeFileSync(join(out, 'round11-live.json'), JSON.stringify(report, null, 2));
  await app?.close().catch(() => {});
  for (const p of calcPids().filter((p) => !calcBefore.includes(p))) ps(`Stop-Process -Id ${p} -ErrorAction SilentlyContinue`);
}, 60_000);

test.skipIf(!on)('R11-5 screen recording: 10 s of the real screen become a WebM file, on request only', async () => {
  requireIdle(); await launch(true);
  await inApp((t) => t.instruct('record the screen'));
  expect(await inApp((t) => t.recorder.active)).toBe(true);
  await sleep(10_000);
  await inApp((t) => t.instruct('stop recording'));
  const answer = await inApp((t) => t.state.answer as string);
  const files = readdirSync(recs).filter((f) => f.endsWith('.webm')); expect(files).toHaveLength(1);
  const f = join(recs, files[0]), size = statSync(f).size, head = readFileSync(f).subarray(0, 4).toString('hex');
  let probe = ''; try { probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height:format=duration', '-of', 'compact', f], { encoding: 'utf8', timeout: 20_000 }).trim(); } catch (e) { probe = `ffprobe unavailable or failed: ${(e as Error).message.slice(0, 120)}`; }
  report.recording = { file: files[0], size, head, answer, probe };
  expect(head).toBe('1a45dfa3'); // EBML (WebM/Matroska) header
  expect(size).toBeGreaterThan(20_000);
  expect(answer).toMatch(/Screen recording saved/);
  expect(await inApp((t) => t.recorder.active)).toBe(false);
}, 120_000);

test.skipIf(!on)('R11-4 ink and erase: an underline is drawn on the real overlay and erased again', async () => {
  const d = await app!.evaluate(({ screen }) => { const p = screen.getPrimaryDisplay(); return { w: p.size.width, h: p.size.height, s: p.scaleFactor }; });
  const rect: [number, number, number, number] = [Math.round(d.w * d.s * 0.4), Math.round(d.h * d.s * 0.45), 300, 30];
  const marks: Drawing[] = [{ id: 'u1', kind: 'line', points: underline(rect, [rect[0] + 150, rect[1] + 15]), color: '#ff3b30', el: 'ctl-7' }, { id: 'b1', kind: 'box', rect: [rect[0], rect[1] - 200, 120, 60], label: 'Keep' }];
  // Count strong red pixels the overlay itself renders (overlays are excluded from screen capture on purpose).
  const red = () => app!.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('view=overlay') && x.isVisible()); if (!w) return -1;
    const img = await w.webContents.capturePage(), bmp = img.toBitmap(); let n = 0;
    for (let i = 0; i < bmp.length; i += 4) if (bmp[i + 2] > 200 && bmp[i + 1] < 90 && bmp[i] < 90 && bmp[i + 3] > 200) n++; // BGRA
    return n;
  });
  await inApp((t, m) => t.paint({ drawings: m }), marks); await sleep(600);
  const withInk = await red();
  expect(eraseMark(marks, { label: 'nothing' }, () => undefined)).toBe(marks); // no match: nothing erased
  const afterErase = eraseMark(marks, { el: 7 }, (n) => (n === 7 ? 'ctl-7' : undefined)); // `erase #7`
  expect(afterErase.map((x) => x.id)).toEqual(['b1']);
  await inApp((t, m) => t.paint({ drawings: m }), afterErase); await sleep(600);
  const withoutInk = await red();
  await inApp((t) => t.paint({ drawings: [] }));
  report.ink = { withInk, withoutInk };
  expect(withInk).toBeGreaterThan(200);
  expect(withoutInk).toBeLessThan(withInk / 4);
}, 60_000);

test.skipIf(!on)('R11-1 crash mid-task, reopen, Continue: the task is marked interrupted and finishes on request', async () => {
  const pid = app!.process().pid!;
  const task = 'Open Calculator and calculate 12 times 34';
  void inApp((t, a) => t.instruct(a), task);
  // Kill as soon as the task has really started (first action, or 25 s at most).
  await vi.waitFor(async () => { const n = await inApp((t) => (t.agent.session?.events ?? []).filter((e: any) => e.kind === 'action').length); if (!n) throw new Error('no action yet'); }, { timeout: 25_000, interval: 100 }).catch(() => {});
  const before = await inApp((t) => ({ state: t.agent.session?.state, events: (t.agent.session?.events ?? []).map((e: any) => `${e.kind}: ${String(e.text).slice(0, 100)}`) }));
  execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' }); app = null; await sleep(2000);
  await launch(false);
  const found = await inApp((t) => { const s = t.store.sessions()[0]; return { id: s?.id, state: s?.state, last: s?.events.at(-1)?.text, answer: t.state.answer }; });
  report.crash = { killedAt: before, found };
  expect(found.state).toBe('paused');
  expect(found.last).toMatch(/closed while this task was running/);
  expect(found.answer).toMatch(/still running when SPIDY COMPUTER closed/);
  const t0 = Date.now();
  await inApp((t, id) => t.api.continueSession(id), found.id);
  const end = await vi.waitFor(async () => { const r = await inApp((t) => (t.agent.active || !t.agent.session ? '' : t.agent.state)); if (!r) throw new Error('working'); return r; }, { timeout: 240_000, interval: 300 });
  const events = await inApp((t) => t.agent.session.events.map((e: any) => `${e.kind}${e.ok === false ? '!' : ''}: ${String(e.text).slice(0, 160)}`));
  const display = ps('Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $A=[Windows.Automation.AutomationElement]; $w=$A::RootElement.FindFirst("Children",(New-Object Windows.Automation.PropertyCondition($A::NameProperty,"Calculator"))); if (!$w) { "NO WINDOW"; exit }; $d=$w.FindFirst("Descendants",(New-Object Windows.Automation.PropertyCondition($A::AutomationIdProperty,"CalculatorResults"))); if ($d) { $d.Current.Name } else { "NO DISPLAY" }');
  report.resume = { end, seconds: (Date.now() - t0) / 1000, events, display };
  expect(events.some((e: string) => e.includes('Resuming the interrupted task'))).toBe(true);
  expect(end).toBe('done');
  expect(display).toMatch(/408/);
}, 360_000);
