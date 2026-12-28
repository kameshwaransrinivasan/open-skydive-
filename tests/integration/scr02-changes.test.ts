import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { freemem, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { difference, type Desktop, type Observation } from '../../src/main/agent/desktop';
import { VisualObserver, type ObserverSource } from '../../src/main/agent/observer';
import { Orchestrator, type RunOptions } from '../../src/main/agent/orchestrator';
import { Helper } from '../../src/main/helper';
import { frontWindow, waitForWindow } from '../../src/main/windows/locate';
import { createAdapter, type Adapter, type ChatRequest } from '../../src/main/providers';
import type { ModelConfig, Rect, RunState, UiElement, WindowInfo } from '../../src/shared/types';
import { requireIdle } from './idle';


/**
 * SCR-02 screen-change interpretation in the RUNNING agent (AGENT 3; docs/FINAL_SCREEN_CHANGE_REPORT.md).
 * Timestamped screenshots through the local Ollama, not video. For each change type the test puts the screen in a state,
 * starts an agent task, and while the agent's first plan is being asked for it changes the screen as a person would
 * (resize, scroll, another app in front, minimize, restore, a dialog, a context menu, typed content). It then steers once.
 * The production pipeline must take it from there: observer ring → turnVideo change detection → changes.ts detectChange →
 * earlier + current frames → interpretChange (Qwen, one question per frame) → the measured check → the planning request.
 * The test reads agent.changeLog() and the planning request really forwarded to Ollama; it never calls changes.ts itself.
 * Read-only for safety: the agent's own input actions are refused in this test (its planned action is recorded instead),
 * because after a minimize or an app switch the window in front can be the owner's.
 *   $env:SPIDY_CHANGES='1'; npx vitest run tests/integration/scr02-changes.test.ts --no-file-parallelism
 */
const RUN = process.env.SPIDY_CHANGES === '1';
const BASE = 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M', TITLE = 'SPIDY test window';
const MODEL_CFG: ModelConfig = { id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: MODEL, baseUrl: BASE, hasKey: false, coords: 'norm1000' };
const reachable = RUN && (() => { try { const r = spawnSync('curl', ['-s', '-m', '3', `${BASE}/api/tags`], { encoding: 'utf8' }); return r.status === 0 && r.stdout.includes(MODEL); } catch { return false; } })();
const bin = (n: string) => resolve('resources/bin', n), dir = mkdtempSync(join(tmpdir(), 'spidy-changes-')), cap = join(dir, 'frames'), stateFile = join(dir, 'state.json');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ramFreeMB = () => Math.round(freemem() / 1048576);
const vramMB = () => { const r = spawnSync('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { encoding: 'utf8' }); return Number(r.stdout.trim()) || null; };
/** Any quoted text that is not about our fixture window is replaced: captions name the window in front, which could be the owner's. */
const redact = (s: string, max = 600) => s.replace(/"([^"]*)"/g, (m, q: string) => (q.includes(TITLE) || /^(?:Name|Notes|Apply|hello[\w ]*)$/i.test(q) ? m : '"[other]"')).slice(0, max);

// ---------- network: every destination this process connects to ----------
const destinations: string[] = [];
const origConnect = net.Socket.prototype.connect, origFetch = globalThis.fetch;
function watchNetwork() {
  net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
    const a0 = args[0], a = Array.isArray(a0) ? a0[0] : a0; const o = typeof a === 'object' && a !== null ? a : { port: a, host: typeof args[1] === 'string' ? args[1] : undefined };
    if (!o.path) destinations.push(`${o.host ?? 'localhost'}:${o.port}`); // a named pipe / unix socket is not network
    return (origConnect as any).apply(this, args);
  } as any;
  globalThis.fetch = ((input: any, init?: any) => { try { const u = new URL(typeof input === 'string' ? input : input.url ?? String(input)); destinations.push(`fetch ${u.hostname}:${u.port || (u.protocol === 'https:' ? 443 : 80)}`); } catch { destinations.push(`fetch ${String(input)}`); } return origFetch(input, init); }) as typeof fetch;
}

// ---------- the screen: a continuous capture loop ----------
let capProc: ChildProcess | null = null, screenW = 0, screenH = 0, frameW = 768, frameH = 432;
function startCapture() {
  mkdirSync(cap, { recursive: true }); const script = join(dir, 'cap.ps1');
  writeFileSync(script, `param([string]$Out,[int]$Ms=400,[int]$Seconds=900)
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware()
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $w=1024; $h=[int][Math]::Round($b.Height*1024/$b.Width)
Set-Content -Path "$Out\\bounds.txt" -Value "$($b.Width) $($b.Height) $w $h"
$c=[Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}; $p=New-Object Drawing.Imaging.EncoderParameters 1; $p.Param[0]=New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality),82L
$end=(Get-Date).AddSeconds($Seconds); $i=0
while((Get-Date) -lt $end){ $t0=Get-Date; $i++
 $full=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($full); $g.CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); if(Test-Path "$Out\\mask.txt"){ foreach($l in Get-Content "$Out\\mask.txt"){ $q=$l -split " "; if($q.Count -eq 4){ $g.FillRectangle([Drawing.Brushes]::Black,[int]$q[0],[int]$q[1],[int]$q[2],[int]$q[3]) } } }; $g.Dispose()
 $stamp=[int64]([DateTimeOffset]::Now.ToUnixTimeMilliseconds())
 $s=New-Object Drawing.Bitmap $w,$h; $g=[Drawing.Graphics]::FromImage($s); $g.DrawImage($full,0,0,$w,$h); $g.Dispose()
 $t=New-Object Drawing.Bitmap 96,54; $g=[Drawing.Graphics]::FromImage($t); $g.DrawImage($full,0,0,96,54); $g.Dispose(); $full.Dispose()
 $r=$t.LockBits((New-Object Drawing.Rectangle 0,0,96,54),'ReadOnly','Format24bppRgb'); $raw=New-Object byte[] ($r.Stride*54); [Runtime.InteropServices.Marshal]::Copy($r.Scan0,$raw,0,$raw.Length); $t.UnlockBits($r); $t.Dispose()
 $o=New-Object byte[] (96*54); for($y=0;$y -lt 54;$y++){ for($x=0;$x -lt 96;$x++){ $k=$y*$r.Stride+$x*3; $o[$y*96+$x]=[byte](0.114*$raw[$k]+0.587*$raw[$k+1]+0.299*$raw[$k+2]) } }
 $n="{0}\\f{1:D6}_{2}" -f $Out,$i,$stamp
 [IO.File]::WriteAllBytes("$n.sig",$o); $s.Save("$n.tmp",$c,$p); $s.Dispose(); Move-Item "$n.tmp" "$n.jpg"
 $left=$Ms-((Get-Date)-$t0).TotalMilliseconds; if($left -gt 0){ Start-Sleep -Milliseconds $left } }
`);
  capProc = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Out', cap], { stdio: 'ignore' });
}
let written = 0; const seenFiles = new Set<string>();
/** The newest captured frame. Older files are deleted as we go (at most ~20 stay on disk, in the temp folder). */
function newest(): { at: number; jpeg: string; signature: number[] } | null {
  const jpgs = readdirSync(cap).filter((f) => f.endsWith('.jpg')).sort(); for (const f of jpgs) if (!seenFiles.has(f)) { seenFiles.add(f); written++; }
  for (const f of jpgs.slice(0, -20)) { try { unlinkSync(join(cap, f)); unlinkSync(join(cap, f.replace('.jpg', '.sig'))); } catch { /* still being written */ } }
  const f = jpgs.at(-1); if (!f) return null; const sig = join(cap, f.replace('.jpg', '.sig'));
  try { return { at: +f.match(/_(\d+)\.jpg$/)![1], jpeg: readFileSync(join(cap, f)).toString('base64'), signature: existsSync(sig) ? [...readFileSync(sig)] : [] }; } catch { return null; }
}

// ---------- the computer: the real helper + the capture, behind the Desktop and ObserverSource interfaces ----------
const h = new Helper(bin('spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' }); let fx: ChildProcess, win: WindowInfo;
/** Password-field masking for the test capture: the rectangles are written to mask.txt; the loop paints them black. */
let maskKey = '', maskAt = 0; const masks: { at: number; rects: Rect[] }[] = [];
const keyOf = (r: Rect[]) => r.map((x) => x.join(' ')).join('\n');
const maskCovers = (secure: Rect[], frameAt: number) => keyOf(secure) === maskKey && frameAt > maskAt + 50;
async function masked(secure: Rect[], f: { at: number; jpeg: string; signature: number[] }): Promise<boolean> {
  if (keyOf(secure) !== maskKey) { writeFileSync(join(cap, 'mask.txt'), keyOf(secure)); maskKey = keyOf(secure); maskAt = Date.now(); masks.push({ at: maskAt, rects: secure.map((r) => [...r] as Rect) }); }
  for (let i = 0; i < 20 && !maskCovers(secure, f.at); i++) { await sleep(100); const n = newest(); if (n) Object.assign(f, n); }
  return maskCovers(secure, f.at);
}
class ScreenDesk implements Desktop {
  acts: { at: number; kind: string; x?: number; y?: number; text?: string }[] = []; looks: { at: number; activeTitle: string; activeRect: Rect | null; frameAt: number }[] = [];
  mask: { hwnd: number; secure: Rect[]; signature: number[] } | null = null;
  get epoch() { return h.epoch; }
  async observe(o: { image: boolean }): Promise<Observation> {
    const windows = await h.call<WindowInfo[]>('windows'), active = frontWindow(windows); // the same rule as the app (windows/locate.ts)
    const snap = active ? await h.call<{ elements: UiElement[]; secure: Rect[]; truncated: boolean }>('elements', { hwnd: active.hwnd }).catch(() => null) : null;
    const f = newest(); if (!f) throw new Error('no captured frame yet');
    // As LiveDesktop: no picture when the password fields cannot be known, and none at all when a password field is on screen
    // (this capture cannot black them out).
    // Password fields: the capture loop blacks out the rectangles in mask.txt (as LiveDesktop does), and a frame is sent only if it was taken after that mask was in place.
    const image = o.image && !!snap && (snap.secure.length === 0 || await masked(snap.secure, f));
    this.mask = active && snap ? { hwnd: active.hwnd, secure: snap.secure, signature: f.signature } : null;
    this.looks.push({ at: Date.now(), activeTitle: active?.title === TITLE ? TITLE : '[other]', activeRect: active?.title === TITLE ? active.rect : null, frameAt: f.at });
    return { frame: { at: f.at, jpeg: image ? f.jpeg : null, width: frameW, height: frameH, region: [0, 0, screenW, screenH], signature: f.signature, marked: [] }, windows, active, elements: snap?.elements ?? [], truncated: snap?.truncated ?? false };
  }
  async settle(since: number[], maxMs: number, signal?: AbortSignal) {
    const start = Date.now(); let last: number[] = [], sig = since, calm = 0; await sleep(120);
    while (!signal?.aborted) { const f = newest(); if (f) { sig = f.signature; if (last.length && difference(last, sig) < 0.004) calm++; else calm = 0; last = sig; } if (calm >= 2 || Date.now() - start > maxMs) break; await sleep(150); }
    return { changed: difference(since, sig), signature: sig };
  }
  act<T>(kind: string, epoch: number, p: Record<string, unknown> = {}): Promise<T> {
    if (kind === 'rect') return h.call<T>('elementRect', p);
    this.acts.push({ at: Date.now(), kind, ...(typeof p.x === 'number' ? { x: p.x as number, y: p.y as number } : {}), ...(typeof p.text === 'string' ? { text: (p.text as string).slice(0, 40) } : {}) });
    return h.act<T>(kind, epoch, p);
  }
  async open() { return { ok: false, detail: 'opening apps is not part of this test; the window is already open' }; }
  windows() { return h.call<WindowInfo[]>('windows'); }
  focused() { return h.call('focused'); }
  cancel(reason: string) { return h.cancel(reason); }
  overlay() {}
  source(): ObserverSource {
    return {
      peek: async () => { const f = newest(); if (!f) throw new Error('no stream'); return f.signature; },
      windows: () => h.call<WindowInfo[]>('windows'),
      snapshot: (hwnd) => h.call<{ elements: UiElement[]; secure: Rect[] }>('elements', { hwnd }, 3000, { lane: 'background' }).catch(() => null),
      knownMask: () => this.mask,
      still: async (secure) => { const f = newest(); if (!f) throw new Error('no stream'); return { jpeg: secure !== null && (secure.length === 0 || await masked(secure, f)) ? f.jpeg : null, width: frameW, height: frameH, at: f.at, signature: f.signature }; },
    };
  }
}

// ---------- the model: the production adapter, wrapped to count what really reaches Ollama ----------
interface Sent { n: number; at: number; kind: 'plan' | 'check' | 'direct' | 'compare'; forwarded: boolean; images: number; messages: number; priorCaptions: string[]; lead: string; reply: string; endedAt: number; aborted: boolean }
const sent: Sent[] = [];
function counting(inner: Adapter, on: { before?: (req: ChatRequest, s: Sent) => Promise<void>; forwarded?: (req: ChatRequest, s: Sent) => void } = {}): Adapter {
  return {
    config: inner.config, listModels: () => inner.listModels(), capabilities: () => inner.capabilities(),
    async *stream(req) {
      const kind = req.system.startsWith('You compare two screenshots') || req.system.startsWith('You find windows in screenshots') || req.system.startsWith('You look at one screenshot') ? 'compare' : req.system.startsWith('You check whether a computer task is finished') ? 'check' : req.system.startsWith('Direct.') ? 'direct' : 'plan';
      const lastText = (req.messages.at(-1) as { text?: string })?.text ?? '';
      const s: Sent = { n: sent.length + 1, at: Date.now(), kind, forwarded: false, images: req.messages.reduce((t, m) => t + (m.role === 'user' ? m.images?.length ?? 0 : 0), 0), messages: req.messages.length, priorCaptions: req.messages.slice(0, -1).map((m) => redact((m as { text: string }).text.split('\n').at(-1) ?? '')), lead: redact(lastText.split('\n\n')[0], 6000), reply: '', endedAt: 0, aborted: false };
      sent.push(s);
      try {
        await on.before?.(req, s); if (req.signal?.aborted) { s.aborted = true; return; }
        s.forwarded = true; on.forwarded?.(req, s);
        for await (const c of inner.stream(req)) { if (c.type === 'text') s.reply += c.text; yield c; }
      } finally { s.endedAt = Date.now(); if (req.signal?.aborted) s.aborted = true; s.reply = redact(s.reply); }
    },
  };
}
const OPTS: RunOptions = { cursorSpeed: 1.5, pauseMs: 0, sendScreenshots: true, custom: '', appHwnd: null, resumeAfterMs: 800, autoResume: true, maxTurns: 5 };
function agentWith(desk: ScreenDesk, observer: VisualObserver, planner: Adapter) {
  const states: RunState[] = [];
  const agent = new Orchestrator(desk, {
    planner: async () => planner, options: async () => ({ ...OPTS }),
    // As main.ts: the observer samples while a task runs and stops when it ends.
    state: (s) => { states.push(s); if (['done', 'failed', 'stopped', 'idle'].includes(s)) observer.setMode('idle'); else if (observer.state === 'idle') observer.setMode('waiting'); },
    answer: () => {}, saved: () => {}, confirm: async () => false,
  });
  agent.observer = observer; return { agent, states };
}
async function refocus() { await h.cancel('scr02'); await h.act('focusWindow', h.epoch, { hwnd: win.hwnd }); await sleep(300); }


const INPUT = new Set(['click', 'drag', 'scroll', 'type', 'press', 'hold', 'move', 'invoke', 'setValue', 'focusElement', 'focusWindow', 'select', 'toggle', 'expand']);
class ReadOnlyDesk extends ScreenDesk {
  refused: string[] = [];
  act<T>(kind: string, epoch: number, p: Record<string, unknown> = {}): Promise<T> {
    if (INPUT.has(kind)) { this.refused.push(kind); return Promise.reject(Object.assign(new Error('input is refused in this read-only test'), { code: 'blocked' })); }
    return super.act<T>(kind, epoch, p);
  }
}
const ps = (cmd: string) => spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class W { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }'; [void][W]::SetProcessDPIAware(); ${cmd}`], { encoding: 'utf8', timeout: 20_000 });
const resizeWindow = (hwnd: number, x: number, y: number, w: number, hh: number) => ps(`[W]::SetWindowPos([IntPtr]${hwnd}, [IntPtr]::Zero, ${x}, ${y}, ${w}, ${hh}, 0x0014)`);
const showWindow = (hwnd: number, cmd: number) => ps(`[W]::ShowWindow([IntPtr]${hwnd}, ${cmd})`);
const closeWindow = (hwnd: number) => ps(`[W]::PostMessage([IntPtr]${hwnd}, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)`);
const winOf = async (pred: (w: WindowInfo) => boolean) => (await h.call<WindowInfo[]>('windows')).find(pred) ?? null;

interface Scenario { name: string; expect: string; setup?: () => Promise<void>; change: () => Promise<void>; cleanup?: () => Promise<void> }
let fx2: ChildProcess | null = null, dlgProc: ChildProcess | null = null, win2: WindowInfo | null = null;
const results: any[] = [];

afterAll(async () => {
  try { fx?.kill(); fx2?.kill(); dlgProc?.kill(); } catch { /* gone */ } try { h.stop(); } catch { /* gone */ } try { capProc?.kill(); } catch { /* gone */ }
  globalThis.fetch = origFetch; net.Socket.prototype.connect = origConnect;
  await sleep(600); rmSync(dir, { recursive: true, force: true });
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/scr02-changes.json', JSON.stringify({ at: new Date().toISOString(), model: MODEL, results, destinations: [...new Set(destinations)], ramFreeMBEnd: ramFreeMB(), vramMB: vramMB() }, null, 2));
});

describe.runIf(reachable)('SCR-02 screen changes in the running agent (real Qwen3.5-2B, real screen)', () => {
  let desk: ReadOnlyDesk;
  beforeAll(async () => {
    requireIdle(); watchNetwork();
    expect((await h.start()).hooks).toBe(true);
    fx = spawn(bin('spidy-fixture.exe'), [stateFile, TITLE]);
    const found = await waitForWindow(() => h.call<WindowInfo[]>('windows'), { pid: fx.pid!, exe: 'spidy-fixture.exe', title: TITLE, titleRequired: true }, { timeoutMs: 10_000, stableMs: 300 });
    if (!found.ok) throw new Error(`fixture window: ${found.error}`); win = found.window;
    // A second, different app (Character Map, a classic Win32 tool holding no user data) for the app switch. Parked
    // off-screen; it comes on screen only for the app switch, partly over the fixture.
    fx2 = spawn('C:\\Windows\\System32\\charmap.exe', [], { stdio: 'ignore' });
    const f2 = await waitForWindow(() => h.call<WindowInfo[]>('windows'), { pid: fx2.pid!, exe: 'charmap.exe', title: 'Character Map', titleRequired: true }, { timeoutMs: 10_000, stableMs: 300 });
    if (!f2.ok) throw new Error(`Character Map: ${f2.error}`); win2 = f2.window;
    ps(`[W]::SetWindowPos([IntPtr]${win2.hwnd}, [IntPtr]::Zero, -4000, 260, 0, 0, 0x0015)`);
    resizeWindow(win.hwnd, 120, 90, 560, 470); await refocus();
    startCapture();
    await vi.waitFor(() => { if (!existsSync(join(cap, 'bounds.txt')) || !newest()) throw new Error('not yet'); }, { timeout: 15_000, interval: 200 });
    [screenW, screenH, frameW, frameH] = readFileSync(join(cap, 'bounds.txt'), 'utf8').trim().split(/\s+/).map(Number);
    desk = new ReadOnlyDesk();
    for await (const _ of createAdapter(MODEL_CFG).stream({ system: 'Say OK.', messages: [{ role: 'user', text: 'OK?' }], maxTokens: 4 })) { /* warm */ }
  }, 900_000);

  // The Items list itself is not a reported element (ListBox → only its ListItems are); its visible items are.
  const listPoint = async () => { const els = (await h.call<{ elements: UiElement[] }>('elements', { hwnd: win.hwnd })).elements, l = els.find((e) => e.role === 'ListItem' && /^Item \d+$/.test(e.name)); return l ? { x: l.rect[0] + (l.rect[2] >> 1), y: l.rect[1] + (l.rect[3] >> 1) } : null; };
  const notesPoint = async () => { const els = (await h.call<{ elements: UiElement[] }>('elements', { hwnd: win.hwnd })).elements, n = els.find((e) => (e.role === 'Edit' || e.role === 'Document') && e.name === 'Notes'); /* a multiline TextBox is reported as a Document */ return n ? { x: n.rect[0] + 40, y: n.rect[1] + 30, id: n.id } : null; };
  const scenarios: Scenario[] = [
    { name: 'resize', expect: 'resize', setup: async () => { resizeWindow(win.hwnd, 120, 90, 560, 470); await refocus(); }, change: async () => { resizeWindow(win.hwnd, 120, 90, 820, 640); } },
    { name: 'scroll', expect: 'scroll', setup: async () => { resizeWindow(win.hwnd, 120, 90, 560, 470); await refocus(); const p = await listPoint(); if (p) await h.act('scroll', h.epoch, { x: p.x, y: p.y, dx: 0, dy: -2400, speed: 3 }); await sleep(300); }, change: async () => { const p = await listPoint(); if (!p) throw new Error('list not found'); await h.act('scroll', h.epoch, { x: p.x, y: p.y, dx: 0, dy: 120, speed: 3 }); } }, /* one wheel notch (3 lines): items stay partly in view */
    { name: 'app switch', expect: 'app_switch', setup: async () => { ps(`[W]::SetWindowPos([IntPtr]${win2!.hwnd}, [IntPtr]::Zero, 330, 250, 0, 0, 0x0015)`); await refocus(); }, change: async () => { await h.act('focusWindow', h.epoch, { hwnd: win2!.hwnd }); }, cleanup: async () => { ps(`[W]::SetWindowPos([IntPtr]${win2!.hwnd}, [IntPtr]::Zero, -4000, 260, 0, 0, 0x0015)`); await refocus(); } },
    { name: 'minimize', expect: 'minimize_restore', setup: async () => { await refocus(); }, change: async () => { showWindow(win.hwnd, 6); }, cleanup: async () => { showWindow(win.hwnd, 9); await refocus(); } },
    { name: 'restore', expect: 'minimize_restore', setup: async () => { showWindow(win.hwnd, 6); await sleep(500); }, change: async () => { showWindow(win.hwnd, 9); await refocus(); } },
    { name: 'dialog', expect: 'dialog', setup: async () => { await refocus(); }, change: async () => {
      dlgProc = spawn('powershell', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show('This is a test message from SPIDY.', 'SPIDY test dialog')"], { stdio: 'ignore' });
      const d = await vi.waitFor(async () => { const w = await winOf((x) => x.title === 'SPIDY test dialog'); if (!w) throw new Error('not yet'); return w; }, { timeout: 15_000, interval: 200 });
      await h.act('focusWindow', h.epoch, { hwnd: d.hwnd }).catch(() => {}); }, cleanup: async () => { const d = await winOf((x) => x.title === 'SPIDY test dialog'); if (d) closeWindow(d.hwnd); try { dlgProc?.kill(); } catch { /* gone */ } dlgProc = null; await sleep(500); await refocus(); } },
    { name: 'context menu', expect: 'menu', setup: async () => { await refocus(); }, change: async () => { const n = await notesPoint(); if (!n) throw new Error('notes not found'); await h.act('click', h.epoch, { x: n.x, y: n.y, button: 'right', speed: 3 }); }, cleanup: async () => { await h.act('press', h.epoch, { keys: 'escape' }).catch(() => {}); await sleep(300); } },
    { name: 'content update', expect: 'content_update', setup: async () => { await refocus(); const n = await notesPoint(); if (!n) throw new Error('notes not found'); await h.act('click', h.epoch, { x: n.x, y: n.y, speed: 3, bound: win.hwnd }); await h.act('press', h.epoch, { keys: 'ctrl+a', bound: win.hwnd }); await h.act('press', h.epoch, { keys: 'delete', bound: win.hwnd }); }, change: async () => { await h.act('type', h.epoch, { text: 'Shopping list: milk, bread, eggs, rice, tomatoes, onions', delayMs: 4, bound: win.hwnd }); } },
  ];

  // Diagnostic (SPIDY_CHANGES_DIAG=1): the measured look state before/after each in-window change, no model involved.
  test.runIf(process.env.SPIDY_CHANGES_DIAG === '1')('diagnostic: look states', async () => {
    const { lookState, detectChange } = await import('../../src/main/agent/changes');
    const look = async () => { const o = await desk.observe({ image: true }); return { o, s: lookState({ windows: o.windows ?? [], active: o.active ?? null, elements: o.elements ?? [] }) }; };
    for (const sc of scenarios.filter((x) => ['scroll', 'context menu', 'content update'].includes(x.name))) {
      await sc.setup?.(); await sleep(800); const a = await look(); await sc.change(); await sleep(1200); const b = await look();
      const ev = detectChange(a.s, b.s, { before: a.o.frame.signature, after: b.o.frame.signature }, { width: screenW, height: screenH });
      console.log('DIAG', sc.name, JSON.stringify({ hwnd: [a.s.hwnd, b.s.hwnd], title: [a.s.title, b.s.title], content: [a.s.content, b.s.content], menu: [a.s.menuOpen, b.s.menuOpen], anchors: [a.s.anchors.slice(0, 4), b.s.anchors.slice(0, 4)], nEls: [a.o.elements?.length, b.o.elements?.length], roles: [...new Set((b.o.elements ?? []).map((e) => e.role))], edits: (b.o.elements ?? []).filter((e) => e.role === 'Edit').map((e) => ({ n: e.name, v: (e.value ?? '').length, pw: !!e.password })), sigDiff: difference(a.o.frame.signature, b.o.frame.signature), image: [!!a.o.frame.jpeg, !!b.o.frame.jpeg], ev: ev && { type: ev.type, detail: ev.detail } }));
      await sc.cleanup?.();
    }
  }, 300_000);

  for (const sc of scenarios) test(`change: ${sc.name}`, async () => {
    await sc.setup?.(); await sleep(600);
    const observer = new VisualObserver(desk.source()); let changedAt = 0, caught: { lead: string; at: number; reply: string } | null = null, steered = false;
    let agent!: Orchestrator;
    const planner = counting(createAdapter(MODEL_CFG), {
      before: async (_req, s) => {
        if (s.kind !== 'plan' || steered) return;
        steered = true;
        await vi.waitFor(() => { if (!observer.list().some((f) => f.jpeg)) throw new Error('not yet'); }, { timeout: 10_000, interval: 100 }).catch(() => {});
        const seqBefore = observer.lastSeq(); changedAt = Date.now(); await sc.change();
        await vi.waitFor(() => { if (!observer.list().some((f) => f.seq > seqBefore && f.jpeg)) throw new Error('not yet'); }, { timeout: 8000, interval: 100 }).catch(() => {});
        await sleep(400);
        void agent.instruct('Continue. Look at the screen now and tell me what changed.', { via: 'text' }); await sleep(50);
      },
      // The first planning request after the change: recorded with the plan Qwen gives, then the task is stopped.
      forwarded: (_req, s) => { if (s.kind === 'plan' && steered && !caught && s.at > changedAt) caught = { lead: s.lead, at: s.at, reply: '' }; },
    });
    ({ agent } = agentWith(desk, observer, planner));
    const watch = setInterval(() => { const s = sent.filter((x) => x.kind === 'plan' && x.forwarded && x.at > changedAt && x.endedAt).at(0); if (caught && s) { caught.reply = s.reply; void agent.stop('case done'); } }, 100);
    await agent.instruct('Watch the screen. Do nothing yet; wait for my next message.', { via: 'text' });
    await vi.waitFor(() => { if (agent.active) throw new Error('running'); }, { timeout: 90_000, interval: 100 }).catch(() => {});
    clearInterval(watch); if (agent.active) await agent.stop('timeout');
    const log = agent.changeLog().filter((e) => e.at >= changedAt), ev = log.find((e) => e.type === sc.expect) ?? null, c = caught as { lead: string; at: number; reply: string } | null;
    const inPlan = !!ev && !!c && c.lead.includes('Your comparison of the earlier frame') && (ev.verdict === 'agrees' ? /agrees with the (change|move) measured/.test(c.lead) : /did not give a reliable answer/.test(c.lead));
    const ordered = !!ev && ev.earlier.at < ev.current.at && (!c || ev.current.at <= c.at);
    const pass = !!ev && ev.verdict === 'agrees' && ordered && inPlan;
    results.push({ scenario: sc.name, expected: sc.expect, pass, detectedTypes: log.map((e) => e.type), event: ev && { type: ev.type, measured: redact(`"${ev.measured}"`), verdict: ev.verdict, first: ev.first, corrected: ev.corrected, interpretation: ev.interpretation, answers: ev.answers?.map((a) => a.value), elements: ev.elements, earlierAt: ev.earlier.at, currentAt: ev.current.at, requests: ev.requests, ms: ev.ms, told: ev.told },
      planRequestAt: c?.at ?? null, planLead: c ? c.lead.split('\n').filter((l) => /Your comparison|measured|changed|scrolled|dialog|menu/.test(l)).slice(0, 4) : [], plannedAction: c ? (c.reply.split('\n').find((l) => l.trim()) ?? '').slice(0, 120) : null, agentInputRefused: desk.refused.length });
    desk.refused = [];
    await sc.cleanup?.();
    expect(ev, `${sc.name}: no ${sc.expect} event; detected ${JSON.stringify(log.map((e) => e.type))}`).not.toBeNull();
    expect(pass, JSON.stringify(results.at(-1)).slice(0, 1500)).toBe(true);
  }, 300_000);
});
