import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { requireIdle } from './idle';

// Mouse comparison with Skydive (L05, 30 Dec): SPIDY COMPUTER with Qwen3.5-2B (local Ollama) is told "Open Paint and draw a
// rectangle" in a throw-away profile. The result is read back independently of SPIDY: a picture of the Paint canvas is
// checked for a long horizontal and a long vertical dark line. Runs only when no Paint window is open (nothing of yours is
// drawn on); the test's Paint is closed with "Don't save". Results: test-results/paint-agent.json. Run (normal user, nobody
// at the mouse):  SPIDY_PAINT=1 npx vitest run tests/integration/paint-agent.test.ts
const RUN = process.env.SPIDY_PAINT === '1';
const BASE = process.env.SPIDY_OLLAMA_URL ?? 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M';
const dir = mkdtempSync(join(tmpdir(), 'spidy-paint-agent-')), out = resolve('test-results'); mkdirSync(out, { recursive: true });
const report: Record<string, any> = { at: new Date().toISOString(), model: MODEL, runs: [] };
let app: ElectronApplication;
const ps = (script: string) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { return `ERROR ${(e as Error).message.slice(0, 200)}`; } };
const paintPids = () => ps('(Get-Process mspaint -ErrorAction SilentlyContinue).Id -join ","').split(',').filter(Boolean).map(Number);
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const inApp = <T,>(f: (t: any, a: any) => T | Promise<T>, arg?: unknown) => app.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, a), [f.toString(), arg] as const) as Promise<T>;
const settled = (ms = 240_000) => vi.waitFor(async () => { const r = await inApp((t) => (t.agent.active || !t.agent.session ? '' : t.agent.state)); if (!r) throw new Error('still working'); return r; }, { timeout: ms, interval: 300 });
const events = () => inApp<string[]>((t) => t.agent.session?.events.map((e: any) => `${e.kind}${e.ok === false ? '!' : ''}: ${String(e.text).slice(0, 200)}`) ?? []);

/** Picture of the Paint canvas area (the window minus its toolbars and status bar), saved to `file`. */
const snap = (pid: number, file: string) => ps(`Add-Type -AssemblyName System.Drawing
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r); public struct RECT { public int L, T, R, B; }' -Name P -Namespace Q
$p = Get-Process -Id ${pid}; $rc = New-Object Q.P+RECT; [void][Q.P]::GetWindowRect($p.MainWindowHandle, [ref]$rc)
$x = $rc.L + 20; $y = $rc.T + 200; $w = ($rc.R - $rc.L) - 60; $h = ($rc.B - $rc.T) - 280
$b = New-Object Drawing.Bitmap $w, $h; $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($x, $y, 0, 0, $b.Size); $b.Save('${file}'); "$w,$h"`);
/** Longest run, in any row and any column, of pixels that were light before and are dark now: newly drawn lines only. */
const newLines = (beforeFile: string, afterFile: string) => {
  const r = ps(`Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing;
public static class L { public static string Run(string fa, string fb) {
  var a = new Bitmap(fa); var b = new Bitmap(fb); int w = Math.Min(a.Width, b.Width), h = Math.Min(a.Height, b.Height);
  var d = new bool[w, h];
  for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) { Color p = a.GetPixel(i, j), q = b.GetPixel(i, j); d[i, j] = p.R + p.G + p.B > 600 && q.R + q.G + q.B < 300; }
  int mr = 0, mc = 0;
  for (int j = 0; j < h; j++) { int run = 0; for (int i = 0; i < w; i++) { run = d[i, j] ? run + 1 : 0; if (run > mr) mr = run; } }
  for (int i = 0; i < w; i++) { int run = 0; for (int j = 0; j < h; j++) { run = d[i, j] ? run + 1 : 0; if (run > mc) mc = run; } }
  // Coloured share of the canvas itself (the box around the light or coloured pixels), not of the window: Paint remembers its
  // window size, and a large window around the same picture must not score lower (31 Dec: 150 for a fully coloured house).
  // On this measure the fully coloured house scored 493 and an outline-only drawing scores near 0: the test asks for 300.
  int x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) { Color q = b.GetPixel(i, j); int mx = Math.Max(q.R, Math.Max(q.G, q.B)), mn = Math.Min(q.R, Math.Min(q.G, q.B)); if (q.R + q.G + q.B > 450 || mx - mn > 40) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; } }
  long col = 0, area = x1 >= x0 && y1 >= y0 ? (long)(x1 - x0 + 1) * (y1 - y0 + 1) : 1;
  for (int j = Math.Max(0, y0); j <= y1; j++) for (int i = Math.Max(0, x0); i <= x1; i++) { Color q = b.GetPixel(i, j); int mx = Math.Max(q.R, Math.Max(q.G, q.B)), mn = Math.Min(q.R, Math.Min(q.G, q.B)); if (mx - mn > 40) col++; }
  return mr + "," + mc + "," + (1000L * col / area); } }
'@
[L]::Run('${beforeFile}', '${afterFile}')`);
  const [row, col, colour] = r.split(',').map(Number); return { row: row || 0, col: col || 0, colourPermille: colour || 0, raw: r.slice(0, 120) };
};
const closePaint = (pids: number[]) => { for (const pid of pids) ps(`Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; $A=[Windows.Automation.AutomationElement]; $p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if(!$p){exit}; [void]$p.CloseMainWindow(); Start-Sleep -m 1500; $w=$A::RootElement.FindFirst('Children',(New-Object Windows.Automation.PropertyCondition($A::ProcessIdProperty,${pid}))); if($w){ $b=$w.FindAll('Descendants',(New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty,[Windows.Automation.ControlType]::Button))) | ? { $_.Current.Name -match '^Don.t save$' } | Select -First 1; if($b){ $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() } }`); };

beforeAll(async () => {
  if (!RUN) return;
  requireIdle();
  if (paintPids().length) throw new Error('A Paint window is open: close it first, so nothing of yours is drawn on.');
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: join(dir, 'profile') } as Record<string, string> });
  const ws = await page('workspace'); await page('panel');
  await ws.evaluate(async ([url, model]) => { const s = (window as any).slip; await s.call('setConsent', 'screen', true); await s.call('setConsent', 'control', true);
    await s.call('saveModel', { id: 'qwen35-2b', label: 'Qwen3.5-2B', kind: 'ollama', model, baseUrl: url, hasKey: false, coords: 'auto', local: { contextTokens: 8192, maxOutput: 512, keepAliveMin: 5 } });
    await s.call('updateSettings', { cursorSpeed: 2, pace: 'balanced', capture: 'display', sendScreenshots: true }); }, [BASE, MODEL] as const);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=workspace'))!.minimize());
}, 120_000);
afterAll(async () => { if (!RUN) return; closePaint(paintPids()); writeFileSync(join(out, 'paint-agent.json'), JSON.stringify(report, null, 2)); await app?.close(); }, 60_000);

// The same task as Skydive's L05 ("draw a home") and a plain rectangle; each in its own new Paint, closed with "Don't save".
// The home is the full coloured scene (drawing.ts): at least a fifth of the canvas picture must be coloured (sky, grass, walls…).
test.skipIf(!RUN).each([['Open Paint and draw a rectangle', 60, 40, 0], ['Open Paint and draw a home', 60, 40, 300]])('mouse: "%s" — new lines really on the canvas', async (task, minRow, minCol, minColour) => {
  spawn('cmd.exe', ['/c', 'start', '""', 'mspaint.exe'], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).on('error', () => {}).unref();
  const pid = await vi.waitFor(() => { const p = paintPids()[0]; if (!p || ps(`(Get-Process -Id ${p}).MainWindowHandle`) === '0') throw new Error('no Paint yet'); return p; }, { timeout: 20_000, interval: 500 });
  await new Promise((r) => setTimeout(r, 2500));
  const bf = join(dir, 'before.png'), af = join(dir, 'after.png'); snap(pid, bf);
  await inApp((t) => { t.agent.newSession(); }); const t0 = Date.now();
  await inApp((t, a) => t.instruct(a, { via: 'text' }), task);
  const end = await settled().catch(async () => { await inApp(async (t) => { await t.agent.stop('Test timed out'); }); return 'TIMED OUT'; });
  const ledger = await inApp<string[]>((t) => (t.agent.ledger?.records ?? []).map((r: any) => `${r.id} ${r.kind} ${r.state} ${r.key ?? ''} | ${String(r.detail ?? '').slice(0, 120)}`));
  console.log(`ledger:\n  ${ledger.join('\n  ')}`);
  const ms = Date.now() - t0, ev = await events(), answer = await inApp((t) => t.state.answer || t.state.error);
  await new Promise((r) => setTimeout(r, 800));
  snap(pid, af); const lines = newLines(bf, af);
  const run = { task, end, ms, answer, lines, drags: ev.filter((e) => /^action: Drag/.test(e)).length, events: ev };
  report.runs.push(run); console.log(`${task}: ${end} in ${ms} ms — ${answer}\n  new lines ${JSON.stringify(lines)}\n  ${ev.join('\n  ')}`);
  writeFileSync(join(out, `paint-agent-${report.runs.length}.png`), readFileSync(af));
  closePaint([pid]); await new Promise((r) => setTimeout(r, 1500));
  expect(lines.row).toBeGreaterThan(minRow); expect(lines.col).toBeGreaterThan(minCol); expect(lines.colourPermille).toBeGreaterThanOrEqual(minColour);
}, 300_000);
