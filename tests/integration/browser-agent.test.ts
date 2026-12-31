import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { requireIdle } from './idle';

// Browser comparison with Skydive (round 8, 30 Dec): SPIDY COMPUTER with Qwen3.5-2B (local Ollama) works the tabs and pages
// of a real Chrome by the person's words: a new tab with a site, switching tabs by name, closing and reopening a tab, going
// to a site and back, finding text on the page. Chrome runs with a throw-away profile, and the suite refuses to start while
// any browser window is open, so none of your tabs is touched. Results are read back independently of SPIDY: Chrome's tabs
// (names and which one is selected) through Windows UI Automation. Results: test-results/browser-agent.json.
// Run (normal user, nobody at the mouse):  SPIDY_BROWSER=1 npx vitest run tests/integration/browser-agent.test.ts
const RUN = process.env.SPIDY_BROWSER === '1';
const BASE = process.env.SPIDY_OLLAMA_URL ?? 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const dir = mkdtempSync(join(tmpdir(), 'spidy-browser-agent-')), out = resolve('test-results'); mkdirSync(out, { recursive: true });
const report: Record<string, any> = { at: new Date().toISOString(), model: MODEL, runs: [] };
let app: ElectronApplication;
const ps = (script: string) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return `ERROR ${(e as Error).message.slice(0, 200)}`; } };
const browserWindows = () => ps(`(Get-Process chrome,msedge,firefox,brave,opera,vivaldi -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0).Count`);
/** Chrome's tabs: names (without Chrome's "- Memory usage …" suffix) and the selected one. */
const tabs = () => {
  const r = ps(`Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$p = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1; if (!$p) { exit }
$e = [Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
$c = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::TabItem)
$e.FindAll('Descendants', $c) | ForEach-Object { $s = $_.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected; ($(if ($s) { '*' } else { '' }) + $_.Current.Name) }`);
  const names = r.split(/\r?\n/).filter(Boolean).map((s) => s.replace(/\s+-\s+(?:Memory usage|Audio playing|Network).*$/i, '').trim());
  return { names: names.map((s) => s.replace(/^\*/, '')), selected: names.find((s) => s.startsWith('*'))?.slice(1) ?? '' };
};
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const inApp = <T,>(f: (t: any, a: any) => T | Promise<T>, arg?: unknown) => app.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, a), [f.toString(), arg] as const) as Promise<T>;
const settled = (ms = 150_000) => vi.waitFor(async () => { const r = await inApp((t) => (t.agent.active || !t.agent.session ? '' : t.agent.state)); if (!r) throw new Error('still working'); return r; }, { timeout: ms, interval: 300 });
const events = () => inApp<string[]>((t) => t.agent.session?.events.map((e: any) => `${e.kind}${e.ok === false ? '!' : ''}: ${String(e.text).slice(0, 200)}`) ?? []);

beforeAll(async () => {
  if (!RUN) return;
  requireIdle();
  if (browserWindows() !== '0') throw new Error('A browser window is open: close every browser window first, so none of your tabs is touched.');
  spawn(CHROME, [`--user-data-dir=${join(dir, 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--new-window', 'https://example.com'], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  await vi.waitFor(() => { if (!/example domain/i.test(tabs().selected)) throw new Error('no Chrome yet'); }, { timeout: 30_000, interval: 500 });
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: join(dir, 'profile') } as Record<string, string> });
  const ws = await page('workspace'); await page('panel');
  await ws.evaluate(async ([url, model]) => { const s = (window as any).slip; await s.call('setConsent', 'screen', true); await s.call('setConsent', 'control', true);
    await s.call('saveModel', { id: 'qwen35-2b', label: 'Qwen3.5-2B', kind: 'ollama', model, baseUrl: url, hasKey: false, coords: 'auto', local: { contextTokens: 8192, maxOutput: 512, keepAliveMin: 5 } });
    await s.call('updateSettings', { cursorSpeed: 2, pace: 'balanced', capture: 'display', sendScreenshots: true }); }, [BASE, MODEL] as const);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=workspace'))!.minimize());
  // The test Chrome in front, as a person's browser would be when they speak to it.
  ps(`Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);' -Name F -Namespace Q; [void][Q.F]::SetForegroundWindow((Get-Process chrome | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1).MainWindowHandle)`);
  await new Promise((r) => setTimeout(r, 1000));
}, 120_000);
afterAll(async () => {
  if (!RUN) return;
  writeFileSync(join(out, 'browser-agent.json'), JSON.stringify(report, null, 2));
  await app?.close();
  ps(`Get-Process chrome -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | ForEach-Object { [void]$_.CloseMainWindow() }`);
}, 60_000);

const run = async (task: string) => {
  await inApp((t) => { t.agent.newSession(); }); const t0 = Date.now(), before = tabs();
  await inApp((t, a) => t.instruct(a, { via: 'text' }), task);
  const end = await settled().catch(async () => { await inApp(async (t) => { await t.agent.stop('Test timed out'); }); return 'TIMED OUT'; });
  await new Promise((r) => setTimeout(r, 1500));
  const ms = Date.now() - t0, ev = await events(), answer = await inApp((t) => t.state.answer || t.state.error), after = tabs();
  report.runs.push({ task, end, ms, answer, before, after, events: ev });
  console.log(`${task}: ${end} in ${ms} ms — ${answer}\n  tabs before ${JSON.stringify(before)}\n  tabs after  ${JSON.stringify(after)}\n  ${ev.join('\n  ')}`);
  return { end, after, answer: String(answer ?? '') };
};

// One Chrome, one sequence: each step starts from where the last one left the browser, as a person's would.
test.skipIf(!RUN)('browser: tabs and pages by the person\'s words, in a real Chrome', async () => {
  // Each step ends as done; where Windows shows the result (tabs, title), the answer is confirmed, not "could not confirm".
  const sure = (r: { end: string; answer: string }) => { expect(r.end).toBe('done'); expect(r.answer).not.toMatch(/could not confirm/i); };
  let r = await run('Open Wikipedia in a new tab');
  expect(r.after.names.length).toBe(2); expect(r.after.selected).toMatch(/wikipedia/i); sure(r);
  r = await run('Switch to the Example Domain tab');
  expect(r.after.selected).toMatch(/example domain/i); sure(r);
  r = await run('Close this tab');
  expect(r.after.names.length).toBe(1); expect(r.after.selected).toMatch(/wikipedia/i); sure(r);
  r = await run('Reopen the closed tab');
  expect(r.after.names.length).toBe(2); expect(r.after.selected).toMatch(/example domain/i); sure(r);
  r = await run('Go to github.com');
  expect(r.after.selected).toMatch(/github/i); sure(r);
  r = await run('Go back');
  expect(r.after.selected).toMatch(/example domain/i); sure(r);
  r = await run('Find domain on this page');
  expect(r.end).toBe('done'); expect(r.answer).toMatch(/domain/i);
  // A reload leaves the same page: nothing on screen proves it, so the answer may say it was not confirmed.
  r = await run('Refresh the page');
  expect(r.end).toBe('done'); expect(r.after.selected).toMatch(/example domain/i); expect(r.answer).toMatch(/reload/i);
}, 900_000);
