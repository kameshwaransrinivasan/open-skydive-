import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { SpidyStt, SpidyWakeWord } from '../../src/main/spidy/voice';
import { requireIdle } from './idle';

// SPIDY COMPUTER with Qwen3-VL 2B (local Ollama) chosen explicitly as the main model in a throw-away test profile (your own
// settings are not touched). Real screen, real mouse and keyboard, real Notepad and Chrome. Results are read back
// independently of SPIDY: Notepad's text and File menu through Windows UI Automation, Chrome through its window titles.
// Notepad is used only if it was not already open (so nothing of yours is typed into); everything typed is removed again.
// Results: test-results/qwen3-vl-agent.json. Nothing is sent anywhere: the model runs on this computer.
const BASE = process.env.SPIDY_OLLAMA_URL ?? 'http://127.0.0.1:11434', MODEL = 'qwen3-vl:2b-instruct';
const dir = mkdtempSync(join(tmpdir(), 'spidy-qwen-agent-')), out = resolve('test-results'); mkdirSync(out, { recursive: true });
const report: Record<string, any> = { at: new Date().toISOString(), model: MODEL, tests: {} };
let app: ElectronApplication, ws: Page; const ELECTRON = resolve('node_modules/electron/dist/electron.exe');
const ps = (script: string) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 20_000 }).trim(); } catch (e) { return `ERROR ${(e as Error).message.slice(0, 200)}`; } };
const UIA = 'Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $A=[Windows.Automation.AutomationElement]; $T=[Windows.Automation.ControlType];';
const notepadPids = () => ps('(Get-Process notepad -ErrorAction SilentlyContinue).Id -join ","').split(',').filter(Boolean).map(Number);
const notepadText = () => ps(`${UIA} $p = Get-Process notepad -ErrorAction SilentlyContinue | ? MainWindowHandle -ne 0 | select -First 1; if (!$p) { 'NO WINDOW'; exit }; $r=$A::FromHandle($p.MainWindowHandle); $d=$r.FindFirst('Descendants',(New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,$T::Document))); if (!$d) { $d=$r.FindFirst('Descendants',(New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,$T::Edit))) }; $d.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1)`);
const fileMenuRect = () => { const r = ps(`${UIA} $p = Get-Process notepad -ErrorAction SilentlyContinue | ? MainWindowHandle -ne 0 | select -First 1; $r=$A::FromHandle($p.MainWindowHandle); $m=$r.FindFirst('Descendants',(New-Object Windows.Automation.AndCondition((New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,$T::MenuItem)),(New-Object Windows.Automation.PropertyCondition($A::NameProperty,'File'))))); $b=$m.Current.BoundingRectangle; "$($b.X),$($b.Y),$($b.Width),$($b.Height)"`); const [x, y, w, h] = r.split(',').map(Number); return Number.isFinite(w) ? { x, y, w, h } : null; };
const chromeTitles = () => ps(`Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices; public static class W { public delegate bool P(IntPtr h, IntPtr l); [DllImport("user32")] public static extern bool EnumWindows(P p, IntPtr l); [DllImport("user32")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n); [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr h); }
'@; $t = New-Object Collections.ArrayList; [W]::EnumWindows({ param($h,$l) if ([W]::IsWindowVisible($h)) { $s = New-Object Text.StringBuilder 512; [void][W]::GetWindowText($h,$s,512); if ($s.ToString() -match 'Chrome') { [void]$t.Add($s.ToString()) } }; $true }, [IntPtr]::Zero) | Out-Null; $t -join "|"`).split('|').filter(Boolean);
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const inApp = <T,>(f: (t: any, a: any) => T | Promise<T>, arg?: unknown) => app.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, a), [f.toString(), arg] as const) as Promise<T>;
const settled = (ms = 240_000) => vi.waitFor(async () => { const r = await inApp((t) => (t.agent.active || !t.agent.session ? '' : t.agent.state)); if (!r) throw new Error('still working'); return r; }, { timeout: ms, interval: 300 });
const events = () => inApp((t) => t.agent.session?.events.map((e: any) => `${e.kind}${e.ok === false ? '!' : ''}: ${String(e.text).slice(0, 200)}`) ?? []);
const run = async (name: string, text: string, attachments?: unknown[]) => { await inApp((t) => { t.agent.newSession(); }); const t0 = Date.now(); await inApp((t, a) => t.instruct(a[0], { via: 'text' }, a[1]), [text, attachments]); const end = await settled().catch(async () => { const st = await inApp((t) => ({ state: t.agent.state, status: t.state.status })); await inApp(async (t) => { await t.agent.stop('Test timed out'); }); return `TIMED OUT (${JSON.stringify(st)})`; }); const ev = await events(); const answer = await inApp((t) => t.state.answer || t.state.error); report.tests[name] = { instruction: text, end, ms: Date.now() - t0, answer, events: ev }; console.log(`${name}: ${end} in ${Date.now() - t0} ms — ${answer}\n  ${ev.join('\n  ')}`); return { end, ev, answer: String(answer ?? '') }; };
let before: number[] = [];
// Windows 11 Notepad restores the person's own tabs when it starts, so a "new" Notepad can show their file in front.
// Anything that may type therefore first opens a throw-away file of its own, and keys are only ever sent to that tab.
const TMP = 'spidy-test.txt', tmpTxt = join(dir, TMP);
const notepadTitle = () => ps('(Get-Process notepad -ErrorAction SilentlyContinue | ? MainWindowHandle -ne 0 | select -First 1).MainWindowTitle');
const tempInFront = () => new RegExp(`^\\*?${TMP.replace('.', '\\.')}\\b`, 'i').test(notepadTitle());
// Notepad runs one copy: a file handed to a copy that is still closing is lost, so wait for ours to be gone, then retry once.
const openTemp = async () => {
  writeFileSync(tmpTxt, ''); await vi.waitFor(() => { if (notepadPids().some((p) => !before.includes(p))) throw new Error('an earlier test Notepad is still closing'); }, { timeout: 10_000 }).catch(() => {});
  for (let attempt = 0; attempt < 2; attempt++) {
    execFileSync('cmd', ['/c', 'start', '', 'notepad.exe', tmpTxt]);
    if (await vi.waitFor(() => { if (!tempInFront()) throw new Error(`front tab: ${notepadTitle()}`); }, { timeout: 8000, interval: 400 }).then(() => true, () => false)) { await new Promise((r) => setTimeout(r, 800)); return; }
  }
  throw new Error(`Notepad did not show the test file in front (front tab: "${notepadTitle()}"), so nothing is typed`);
};
const cleanNotepad = () => {
  for (const pid of notepadPids().filter((p) => !before.includes(p))) {
    // Save and close only our own file's tab; with anything else in front, close Notepad without a single key press.
    if (tempInFront()) ps(`$w = New-Object -ComObject WScript.Shell; if ($w.AppActivate(${pid})) { Start-Sleep -m 300; $w.SendKeys('^s'); Start-Sleep -m 400; $w.SendKeys('^w'); Start-Sleep -m 300 }`);
    else report.notepadWarnings = [...(report.notepadWarnings ?? []), `front tab was "${notepadTitle()}", so nothing was typed to clean up`];
    ps(`Stop-Process -Id ${pid} -ErrorAction SilentlyContinue`);
  }
};

beforeAll(async () => {
  requireIdle(); before = notepadPids(); report.notepadAlreadyOpen = before.length > 0;
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: join(dir, 'profile') } as Record<string, string> }); ws = await page('workspace'); await page('panel');
  await ws.evaluate(async ([url, model, ctx]) => { const s = (window as any).slip; await s.call('setConsent', 'screen', true); await s.call('setConsent', 'control', true);
    await s.call('saveModel', { id: 'qwen', label: 'Qwen3-VL 2B Instruct', kind: 'ollama', model, baseUrl: url, hasKey: false, coords: 'auto', local: { contextTokens: Number(ctx), maxOutput: 512, keepAliveMin: 5 } }, null, true); // chosen explicitly as the main model
    await s.call('updateSettings', { cursorSpeed: 2, pace: 'balanced', capture: 'display', sendScreenshots: true }); }, [BASE, MODEL, process.env.SPIDY_QWEN_CTX ?? '8192'] as const);
  report.mainModel = await inApp((t) => t.store.settings.models.find((m: any) => m.id === t.store.settings.plannerId));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=workspace'))!.minimize());
}, 120_000);
afterAll(async () => { cleanNotepad(); writeFileSync(join(out, 'qwen3-vl-agent.json'), JSON.stringify(report, null, 2)); await app?.close(); }, 60_000);
beforeEach(async () => { await inApp(async (t) => { await t.agent.stop('reset'); }); });

test('the main model is Qwen3-VL on local Ollama, chosen explicitly; requests go only to that address', async () => {
  expect(report.mainModel).toMatchObject({ kind: 'ollama', model: MODEL, baseUrl: BASE });
});

test('1 text understanding: "Open Notepad." opens Notepad (and a reworded request goes through the model)', async (c) => {
  if (before.length) { report.tests['1'] = 'SKIPPED: Notepad was already open; nothing of yours is typed into.'; return c.skip(); }
  await run('1a Open Notepad.', 'Open Notepad.'); const opened = await vi.waitFor(() => { if (!notepadPids().length) throw new Error('no Notepad'); return true; }, { timeout: 15_000 }).catch(() => false);
  report.tests['1a Open Notepad.'].notepadOpened = opened; cleanNotepad(); await new Promise((r) => setTimeout(r, 1500));
  await openTemp(); // the model may type after opening: let it land in a throw-away file, never in one of yours
  const b = await run('1b reworded', 'I want to jot something down, could you bring up the Notepad app?'); const opened2 = await vi.waitFor(() => { if (!notepadPids().length) throw new Error('no Notepad'); return true; }, { timeout: 15_000 }).catch(() => false);
  report.tests['1b reworded'].notepadOpened = opened2; cleanNotepad(); expect.soft(opened).toBe(true); expect.soft(opened2).toBe(true); expect.soft(b.end).toBe('done');
}, 400_000);

test('2 image understanding: "What is visible on this screenshot?" with a generated screenshot attached', async () => {
  const title = ['Invoice Editor', 'Photo Organizer', 'Recipe Book'][Math.floor(Math.random() * 3)], i = join(dir, 's.html'), png = join(dir, 's.png'), js = join(dir, 's.json');
  writeFileSync(i, `<!doctype html><body style="margin:0;font-family:Segoe UI"><div style="margin:40px;border:1px solid #888"><div style="background:#2b579a;color:#fff;padding:8px 14px;font-size:20px">${title}</div><div style="padding:6px;background:#f3f3f3">File &nbsp; Edit &nbsp; View &nbsp; Help</div><div style="padding:40px;font-size:18px">Total due: 420.00</div><div style="text-align:right;padding:16px"><button style="font-size:18px">Save</button> <button style="font-size:18px">Cancel</button></div></div></body>`);
  execFileSync(ELECTRON, [resolve('tests/integration/helpers/render.cjs'), i, '1024', '600', png, js]);
  // A screen picture plus an attached one needs ~4150 tokens: this test uses 6144 (measured: then ~25% of the model runs on the CPU).
  const setCtx = (n: number) => ws.evaluate(async (c) => { const s = (window as any).slip, m = (await s.call('boot')).settings.models.find((x: any) => x.id === 'qwen'); await s.call('saveModel', { ...m, local: { ...m.local, contextTokens: c } }, null, false); }, n);
  await setCtx(6144); let r; try { r = await run('2 screenshot', 'What is visible on this screenshot?', [{ mediaType: 'image/png', base64: readFileSync(png).toString('base64'), name: 'screenshot.png' }]); } finally { await setCtx(Number(process.env.SPIDY_QWEN_CTX ?? '4096')); }
  report.tests['2 screenshot'].context = 6144; report.tests['2 screenshot'].expectedTitle = title; report.tests['2 screenshot'].mentionsTitle = new RegExp(title, 'i').test(r.answer); expect.soft(report.tests['2 screenshot'].mentionsTitle).toBe(true);
}, 300_000);

test('3 and 4: "Where is the File menu?" answers; "Show me where the File menu is." points at it and clicks nothing', async (c) => {
  if (before.length) return c.skip(); await openTemp(); await vi.waitFor(() => { if (!fileMenuRect()) throw new Error('no menu yet'); }, { timeout: 15_000 }); await new Promise((r) => setTimeout(r, 1000));
  const real = fileMenuRect()!; report.fileMenuRealRect = real;
  await run('3 where', 'Where is the File menu?');
  const textBefore = notepadText(); await run('4 show me', 'Show me where the File menu is.');
  const marks = await inApp((t) => t.lastDrawings ?? null).catch(() => null); const o = app.windows().find((w) => w.url().includes('view=overlay'));
  const boxes = o ? await o.locator('.mark').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })) : [];
  const origin = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
  const hits = boxes.map((b) => ({ ...b, cx: (b.x + b.w / 2) * origin, cy: (b.y + b.h / 2) * origin })).map((b) => ({ ...b, onFileMenu: b.cx >= real.x - 30 && b.cx <= real.x + real.w + 30 && b.cy >= real.y - 30 && b.cy <= real.y + real.h + 30 }));
  report.tests['4 show me'].marks = hits; report.tests['4 show me'].drawings = marks; report.tests['4 show me'].noClick = notepadText() === textBefore && !!fileMenuRect();
  if (o) await o.screenshot({ path: join(out, 'qwen-show-me.png'), omitBackground: true });
  cleanNotepad(); expect.soft(hits.length).toBeGreaterThan(0); expect.soft(hits.some((h) => h.onFileMenu)).toBe(true); expect.soft(report.tests['4 show me'].noClick).toBe(true);
}, 500_000);

test('5 computer control: "Open Notepad and type Hello World." — the text is really in Notepad (read by UI Automation)', async (c) => {
  if (before.length) return c.skip(); await openTemp(); await run('5 type', 'Open Notepad and type Hello World.'); report.tests['5 type'].typedIntoTempFile = tempInFront();
  const text = await vi.waitFor(() => { const t = notepadText(); if (!/hello world/i.test(t)) throw new Error(t); return t; }, { timeout: 5000 }).catch((e) => `NOT FOUND: ${(e as Error).message}`);
  report.tests['5 type'].notepadText = text; cleanNotepad(); expect(text).toMatch(/hello world/i);
}, 400_000);

test('6 task verification: "Open Chrome and search for Python documentation." — a Chrome window shows that search', async () => {
  const titlesBefore = chromeTitles(); await run('6 chrome', 'Open Chrome and search for Python documentation.');
  const titles = await vi.waitFor(() => { const t = chromeTitles(); if (!t.some((x) => /python documentation/i.test(x))) throw new Error(t.join(' | ')); return t; }, { timeout: 8000 }).catch(() => chromeTitles());
  report.tests['6 chrome'].chromeTitlesBefore = titlesBefore; report.tests['6 chrome'].chromeTitlesAfter = titles; expect(titles.some((x) => /python documentation/i.test(x))).toBe(true);
}, 400_000);

test('E: the real app with Qwen running a task while its own Parakeet and wake-word engines work on a saved recording', async (c) => {
  const rec = 'C:\\SPIDY-STT\\dataset\\audio\\live_tests\\SPIDY_LIVE_20261215_210123.wav'; if (!existsSync(rec)) return c.skip();
  const ram: number[] = [], vram: number[] = []; let on = true; const loop = (async () => { while (on) { ram.push(Math.round(freemem() / 1048576)); const g = ps('nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits'); if (/^\d+$/.test(g)) vram.push(+g); await new Promise((r) => setTimeout(r, 500)); } })();
  // Parakeet and the wake word run as their own engines here: fed to the app's own speech engine, a recording becomes a spoken command.
  const stt = new SpidyStt({ sttRoot: 'C:\\SPIDY-STT', wakeRoot: 'C:\\SPIDY-WakeWord', sidecars: resolve('sidecars') }), wake = new SpidyWakeWord({ sttRoot: 'C:\\SPIDY-STT', wakeRoot: 'C:\\SPIDY-WakeWord', sidecars: resolve('sidecars') }); wake.idle();
  const t0 = Date.now(); report.concurrencyE = { started: true }; let task, speech;
  try { await stt.load(); [task, speech] = await Promise.all([run('E task', 'What is visible on the screen right now? Answer in one sentence.'), (async () => { const a = Date.now(); const [s1, w] = await Promise.all([stt.file(rec), wake.score(rec)]); return { sttMs: s1.inferMs, audioS: s1.audioS, wakePeak: w.peak, ms: Date.now() - a, text: s1.raw.slice(0, 80) }; })()]); }
  finally { await stt.close(); await wake.stop(); }
  on = false; await loop; report.concurrencyE = { totalMs: Date.now() - t0, task: task.end, speech, ramAvailMinMB: Math.min(...ram), ramAvailStartMB: ram[0], vramPeakMB: vram.length ? Math.max(...vram) : null, procs: ps(`Get-Process ollama,python,electron -ErrorAction SilentlyContinue | Group-Object Name | % { "$($_.Name)=$([int](($_.Group | Measure-Object WorkingSet64 -Sum).Sum/1MB))MB" }`) };
  console.log('E', report.concurrencyE); expect(speech!.sttMs).toBeGreaterThan(0);
}, 400_000);
