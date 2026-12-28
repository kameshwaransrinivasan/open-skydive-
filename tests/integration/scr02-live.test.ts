import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { freemem, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { difference, type Desktop, type Observation } from '../../src/main/agent/desktop';
import { VisualObserver, type ObserverSource } from '../../src/main/agent/observer';
import { Orchestrator, type RunOptions } from '../../src/main/agent/orchestrator';
import { turnVideo, type VideoSourceFrame } from '../../src/main/agent/video';
import { Helper } from '../../src/main/helper';
import { createAdapter, type Adapter, type ChatRequest } from '../../src/main/providers';
import type { ModelConfig, Rect, RunState, UiElement, WindowInfo } from '../../src/shared/types';
import { requireIdle } from './idle';

/**
 * SCR-02 Live Screen Video, in the RUNNING agent, on this laptop: the real Orchestrator (src/main/agent/orchestrator.ts)
 * with the real VisualObserver ring (agent/observer.ts), the real native helper (real mouse and keyboard, our own fixture
 * window only), a real screen capture, and the REAL local Qwen3.5-2B (Ollama, qwen3.5:2b-q4_K_M) through the production
 * adapter. Ollama has no video input, so "video" = ordered, timestamped still frames with measured change notes
 * (agent/video.ts turnVideo; docs/LIVE_VIDEO_REPORT.md).
 *
 * The 8 acceptance points, each recorded in test-results/scr02-live.json with its evidence:
 *  1. capture continues during a task (capture files written and observer frames kept while the task runs);
 *  2. frames reach Qwen (a wrapping adapter counts the requests really forwarded to Ollama and the pictures in each);
 *  3. order is preserved (captions t-Xs strictly decreasing, frame k/n in order, the current frame last);
 *  4. a real screen change is detected (the fixture window is moved with SetWindowPos while the task runs; the next turn's
 *     segment carries "window ... moved by (+dx, +dy) px");
 *  5. Qwen's reply references the change using the previous frame (a direct question on a segment built from the ring);
 *  6. the next action uses the updated state (the step after the move runs against the window where it is NOW);
 *  7. Stop interrupts processing (Stop during a multi-frame Qwen request: the stream closes, no input afterwards, ring cleared);
 *  8. the only network destination is 127.0.0.1:11434 (every socket connect and fetch in this process, plus the OS view).
 *
 * Screen capture: Electron's capture stream is not available under vitest, so a PowerShell loop (DPI aware) captures the
 * primary screen 2.5 times a second into a temp folder (768-px JPEG + the 96x54 luma signature), deleted afterwards. The
 * pictures go only to the local Ollama. Text that could show the owner's other windows is redacted before it is recorded.
 *
 * Leave the computer alone while it runs (about 3-6 minutes with a warm model). Take the GPU lock; nothing else on the GPU.
 * Run (PowerShell):
 *   $env:SPIDY_SCR02='1'; npx vitest run tests/integration/scr02-live.test.ts --no-file-parallelism; Remove-Item Env:SPIDY_SCR02
 */
const RUN = process.env.SPIDY_SCR02 === '1';
const BASE = 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M', TITLE = 'SPIDY test window';
const MODEL_CFG: ModelConfig = { id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: MODEL, baseUrl: BASE, hasKey: false, coords: 'norm1000' };
const reachable = RUN && (() => { try { const r = spawnSync('curl', ['-s', '-m', '3', `${BASE}/api/tags`], { encoding: 'utf8' }); return r.status === 0 && r.stdout.includes(MODEL); } catch { return false; } })();
const bin = (n: string) => resolve('resources/bin', n), dir = mkdtempSync(join(tmpdir(), 'spidy-scr02-')), cap = join(dir, 'frames'), stateFile = join(dir, 'state.json');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const report: Record<string, any> = { at: new Date().toISOString(), model: MODEL, points: {} as Record<string, { pass: boolean; evidence: unknown }> };
const point = (n: number, name: string, pass: boolean, evidence: unknown) => { report.points[`${n} ${name}`] = { pass, evidence }; };
const ramFreeMB = () => Math.round(freemem() / 1048576);
/** Any quoted text that is not about our fixture window is replaced: captions name the window in front, which could be the owner's. */
const redact = (s: string) => s.replace(/"([^"]*)"/g, (m, q: string) => (q.includes(TITLE) || /^(?:Name|Notes|Apply|hello[\w ]*)$/i.test(q) ? m : '"[other]"')).slice(0, 600);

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
const osView: { at: string; rows: string[] }[] = [];
/** The OS's own list of TCP connections owned by this process and by the capture process (not awaited inside a request). */
function snapshotOs(label: string, pids: number[]) {
  const ps = spawn('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -OwningProcess ${pids.join(',')} -ErrorAction SilentlyContinue | Where-Object { $_.State -ne 'Listen' } | ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort) $($_.State)" }`]);
  let out = ''; ps.stdout.on('data', (d) => (out += d)); return new Promise<void>((ok) => ps.on('close', () => { osView.push({ at: label, rows: out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) }); ok(); }));
}

// ---------- the screen: a continuous capture loop ----------
let capProc: ChildProcess | null = null, screenW = 0, screenH = 0, frameW = 768, frameH = 432;
function startCapture() {
  mkdirSync(cap, { recursive: true }); const script = join(dir, 'cap.ps1');
  writeFileSync(script, `param([string]$Out,[int]$Ms=400,[int]$Seconds=900)
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware()
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $w=768; $h=[int][Math]::Round($b.Height*768/$b.Width)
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
const fixture = () => JSON.parse(readFileSync(stateFile, 'utf8'));
/** Password-field masking for the test capture: the rectangles are written to mask.txt; the loop paints them black. */
let maskKey = '', maskAt = 0;
const keyOf = (r: Rect[]) => r.map((x) => x.join(' ')).join('\n');
const maskCovers = (secure: Rect[], frameAt: number) => keyOf(secure) === maskKey && frameAt > maskAt + 50;
async function masked(secure: Rect[], f: { at: number; jpeg: string; signature: number[] }): Promise<boolean> {
  if (keyOf(secure) !== maskKey) { writeFileSync(join(cap, 'mask.txt'), keyOf(secure)); maskKey = keyOf(secure); maskAt = Date.now(); }
  for (let i = 0; i < 20 && !maskCovers(secure, f.at); i++) { await sleep(100); const n = newest(); if (n) Object.assign(f, n); }
  return maskCovers(secure, f.at);
}
class ScreenDesk implements Desktop {
  acts: { at: number; kind: string; x?: number; y?: number; text?: string }[] = []; looks: { at: number; activeTitle: string; activeRect: Rect | null; frameAt: number }[] = [];
  mask: { hwnd: number; secure: Rect[]; signature: number[] } | null = null;
  get epoch() { return h.epoch; }
  async observe(o: { image: boolean }): Promise<Observation> {
    const windows = await h.call<WindowInfo[]>('windows'), active = windows.find((w) => w.foreground) ?? windows.find((w) => !w.minimized) ?? null;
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
      still: async (secure) => { const f = newest(); if (!f) throw new Error('no stream'); return { jpeg: secure !== null && (secure.length === 0 || maskCovers(secure, f.at)) ? f.jpeg : null, width: frameW, height: frameH, at: f.at, signature: f.signature }; },
    };
  }
}
/** Moves a window without activating it and without touching the mouse or keyboard (SetWindowPos). */
function moveWindow(hwnd: number, x: number, y: number) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class W { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f); }'; [void][W]::SetProcessDPIAware(); [W]::SetWindowPos([IntPtr]${hwnd}, [IntPtr]::Zero, ${x}, ${y}, 0, 0, 0x0015)`], { encoding: 'utf8', timeout: 20_000 });
  if (r.stdout.trim() !== 'True') throw new Error(`SetWindowPos failed: ${r.stdout} ${r.stderr}`);
}
const rectOf = async () => (await h.call<WindowInfo[]>('windows')).find((w) => w.hwnd === win.hwnd)!.rect;

// ---------- the model: the production adapter, wrapped to count what really reaches Ollama ----------
interface Sent { n: number; at: number; kind: 'plan' | 'check' | 'direct'; forwarded: boolean; images: number; messages: number; priorCaptions: string[]; lead: string; reply: string; endedAt: number; aborted: boolean }
const sent: Sent[] = [];
function counting(inner: Adapter, on: { before?: (req: ChatRequest, s: Sent) => Promise<void>; forwarded?: (req: ChatRequest, s: Sent) => void } = {}): Adapter {
  return {
    config: inner.config, listModels: () => inner.listModels(), capabilities: () => inner.capabilities(),
    async *stream(req) {
      const kind = req.system.startsWith('You check whether a computer task is finished') ? 'check' : req.system.startsWith('Direct.') ? 'direct' : 'plan';
      const lastText = (req.messages.at(-1) as { text?: string })?.text ?? '';
      const s: Sent = { n: sent.length + 1, at: Date.now(), kind, forwarded: false, images: req.messages.reduce((t, m) => t + (m.role === 'user' ? m.images?.length ?? 0 : 0), 0), messages: req.messages.length, priorCaptions: req.messages.slice(0, -1).map((m) => redact((m as { text: string }).text.split('\n').at(-1) ?? '')), lead: redact(lastText.split('\n\n')[0]), reply: '', endedAt: 0, aborted: false };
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
const tVals = (caps: string[]) => caps.map((c) => Number(c.match(/\[t-([\d.]+)s\]/)?.[1] ?? NaN));
async function refocus() { await h.cancel('scr02'); await h.act('focusWindow', h.epoch, { hwnd: win.hwnd }); await sleep(300); }
async function clearName() {
  const els = (await h.call<{ elements: UiElement[] }>('elements', { hwnd: win.hwnd })).elements, f = els.find((e) => e.role === 'Edit' && !e.password && e.name !== 'Notes');
  if (f) await h.act('setValue', h.epoch, { element: f.id, text: '' });
}

afterAll(async () => {
  globalThis.fetch = origFetch; net.Socket.prototype.connect = origConnect;
  try { fx?.kill(); } catch { /* gone */ } try { h.stop(); } catch { /* gone */ } try { capProc?.kill(); } catch { /* gone */ }
  await sleep(600); rmSync(dir, { recursive: true, force: true });
  report.sent = sent; report.ramFreeMBEnd = ramFreeMB(); report.allPass = Object.values(report.points).length === 8 && Object.values(report.points).every((p: any) => p.pass);
  mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/scr02-live.json', JSON.stringify(report, null, 2));
});

describe.runIf(reachable)('SCR-02 live screen video in the running agent (real Qwen3.5-2B, real screen, real input)', () => {
  let desk: ScreenDesk;
  beforeAll(async () => {
    requireIdle(); watchNetwork(); report.ramFreeMBStart = ramFreeMB();
    expect((await h.start()).hooks).toBe(true);
    fx = spawn(bin('spidy-fixture.exe'), [stateFile, TITLE]);
    win = await vi.waitFor(async () => { const w = (await h.call<WindowInfo[]>('windows')).find((x) => x.title === TITLE); if (!w) throw new Error('not yet'); return w; }, { timeout: 10_000 });
    await vi.waitFor(() => fixture(), { timeout: 5000 });
    moveWindow(win.hwnd, 80, 80); await refocus();
    startCapture();
    await vi.waitFor(() => { if (!existsSync(join(cap, 'bounds.txt')) || !newest()) throw new Error('not yet'); }, { timeout: 15_000, interval: 200 });
    [screenW, screenH, frameW, frameH] = readFileSync(join(cap, 'bounds.txt'), 'utf8').trim().split(/\s+/).map(Number);
    desk = new ScreenDesk();
    // Warm the model (a cold load is not what is measured here).
    const t = Date.now(); for await (const _ of createAdapter(MODEL_CFG).stream({ system: 'Say OK.', messages: [{ role: 'user', text: 'OK?' }], maxTokens: 4 })) { /* drain */ } report.warmupMs = Date.now() - t;
  }, 900_000);

  test('points 1-4 and 6: a task runs while the screen is captured; the fixture moves under it; the next turn gets an ordered segment with the change; the next step acts on the moved window', async () => {
    await refocus(); await clearName();
    const observer = new VisualObserver(desk.source()), rect0 = await rectOf(); let moved = null as { at: number; rect: Rect } | null; let midStats: unknown = null;
    const planner = counting(createAdapter(MODEL_CFG), {
      before: async (req, s) => {
        if (s.kind !== 'plan' || moved) return;
        // While the first plan is being asked for: wait until the observer holds a picture of the screen as it is, move the
        // window (a real screen change), wait until the observer has kept a frame of the moved window, then steer by text. The
        // steering drops this first plan (it was for the old screen) before it reaches Qwen.
        await vi.waitFor(() => { if (!observer.list().some((f) => f.jpeg)) throw new Error('not yet'); }, { timeout: 10_000, interval: 100 }).catch(() => {});
        const seqBefore = observer.lastSeq();
        moveWindow(win.hwnd, rect0[0] + 260, rect0[1] + 140); const r = await rectOf(); moved = { at: Date.now(), rect: r };
        await vi.waitFor(() => { if (!observer.list().some((f) => f.seq > seqBefore && f.jpeg && f.rect?.[0] === r[0])) throw new Error('not yet'); }, { timeout: 8000, interval: 100 }).catch(() => {});
        midStats = observer.stats(); void snapshotOs('during task', [process.pid, capProc!.pid!]);
        void agent.instruct('Yes, the Name field of the SPIDY test window. Type hello there.', { via: 'text' });
        await sleep(50);
      },
    });
    const { agent, states } = agentWith(desk, observer, planner);
    const writtenBefore = written, keptBefore = observer.stats().kept;
    await agent.instruct('Type hello into the Name field.', { via: 'text' }); const endStats = { written: written - writtenBefore };
    const plans = sent.filter((s) => s.kind === 'plan' && s.forwarded), seg = plans.find((s) => s.images >= 2);
    report.task = { states, plans: plans.length, framesSent: agent.framesSent, rect0, moved, looks: desk.looks, acts: desk.acts, name: fixture().name ?? '', midStats, endStats, keptBefore };

    // 1. Capture continued during the task: frames were written by the capture and kept by the observer while it ran.
    point(1, 'capture continues during a task', endStats.written >= 3 && !!midStats && (midStats as any).kept >= 1 && (midStats as any).peeks >= 2, { captureFramesWrittenDuringTask: endStats.written, observerMidTask: midStats });
    // 2. Frames reached Qwen: requests really forwarded to Ollama, with their picture counts.
    point(2, 'frames reach Qwen', plans.some((p) => p.images >= 1) && !!seg, { forwardedPlanRequests: plans.map((p) => ({ n: p.n, images: p.images, messages: p.messages })), framesSentPerTurn: agent.framesSent });
    // 3. Order: earlier frames oldest first (t-X strictly decreasing), indexed 1..n-1, then the current one as frame n/n.
    const t = seg ? tVals(seg.priorCaptions) : [], idx = seg ? seg.priorCaptions.map((c) => c.match(/frame (\d+)\/(\d+)/)?.slice(1).map(Number)) : [];
    const ordered = !!seg && t.length >= 1 && t.every((v, i) => i === 0 || v < t[i - 1]) && idx.every((m, i) => !!m && m[0] === i + 1 && m[1] === seg.images) && new RegExp(`frame ${seg.images}/${seg.images}: the screen now`).test(seg.lead);
    point(3, 'order preserved', ordered, { priorCaptions: seg?.priorCaptions, lead: seg?.lead });
    // 4. The real change was detected and measured.
    const dx = moved ? moved.rect[0] - rect0[0] : 0, dy = moved ? moved.rect[1] - rect0[1] : 0;
    point(4, 'real screen change detected', !!seg && /moved by \(\+\d+, \+\d+\) px|app in front changed|content in .* changed/.test(seg.lead), { expectedMove: [dx, dy], lead: seg?.lead, timeline: observer.timeline(10).map(redact) });
    // 6. The next step used the updated state: the turn after the move looked at the window where it is now, and its
    // actions landed there (a click inside the moved rectangle, or the text typed into the moved window's field).
    const after = desk.looks.filter((l) => moved && l.at > moved.at && l.activeRect), lookOk = after.some((l) => l.activeRect![0] === moved!.rect[0] && l.activeRect![1] === moved!.rect[1]);
    const r = moved?.rect, clicks = desk.acts.filter((a) => moved && a.at > moved.at && a.x !== undefined), inside = clicks.every((c) => r && c.x! >= r[0] && c.x! < r[0] + r[2] && c.y! >= r[1] && c.y! < r[1] + r[3]);
    const typed = /hello/i.test(String(fixture().name ?? ''));
    point(6, 'next action uses the updated state', lookOk && inside && (clicks.length > 0 || typed), { lookedAtMovedWindow: lookOk, clicksAfterMove: clicks, allClicksInsideMovedWindow: inside, nameField: String(fixture().name ?? '').slice(0, 40) });
    expect(sent.some((s) => s.kind === 'plan')).toBe(true);
    for (const n of [1, 2, 3, 4, 6]) expect(report.points[Object.keys(report.points).find((k) => k.startsWith(`${n} `))!].pass, `point ${n}`).toBe(true);
  }, 600_000);

  test('point 5: Qwen answers about the change from the previous frame (segment built from the observer ring)', async () => {
    await refocus(); const observer = new VisualObserver(desk.source()); observer.setMode('waiting');
    await sleep(1500); await desk.observe({ image: true }); await observer.beginAction('look', 'Look'); // a fresh read first, so the before-frame may carry a picture
    const before = observer.list().at(-1)!, r0 = await rectOf();
    moveWindow(win.hwnd, Math.max(0, r0[0] - 240), Math.max(0, r0[1] - 120)); const r1 = await rectOf();
    await sleep(1200); await observer.endAction('look');
    const ring = observer.recentChanged(24) as VideoSourceFrame[], cur = ring.at(-1)!;
    const v = await turnVideo({ ring: ring.slice(0, -1), current: cur, previous: { seq: before.seq, at: before.at, signature: before.signature, title: before.title, hwnd: before.hwnd, rect: before.rect }, screen: { width: screenW, height: screenH } }, null);
    observer.dispose();
    expect(v?.changed).toBe(true);
    const q = 'Did the "SPIDY test window" move between the earlier frame and the screen now? Reply YES or NO, then the directions it moved (left, right, up, down).';
    const a = counting(createAdapter(MODEL_CFG)); let reply = '';
    for await (const c of a.stream({ system: 'Direct. You watch a Windows computer screen through still frames taken in time order. Answer briefly.', messages: [...v!.prior, { role: 'user', text: `${v!.lead}\n\n${q}`, images: [v!.segment?.frames.at(-1)?.image ?? { mediaType: 'image/jpeg', base64: cur.jpeg! }] }], maxTokens: 40 })) if (c.type === 'text') reply += c.text;
    const dirOk = (r1[0] < r0[0] ? /left/i : /right/i).test(reply) || (r1[1] < r0[1] ? /up/i : /down/i).test(reply);
    point(5, 'Qwen reply references the change using previous context', /^\W*yes\b/i.test(reply.trim()) && dirOk, { move: [r1[0] - r0[0], r1[1] - r0[1]], lead: redact(v!.lead), frames: v!.frames, reply: redact(reply.trim()) });
    expect(report.points['5 Qwen reply references the change using previous context'].pass).toBe(true);
  }, 300_000);

  test('point 7: Stop during a multi-frame Qwen request interrupts it; nothing runs afterwards; the ring is cleared', async () => {
    await refocus(); await clearName();
    const observer = new VisualObserver(desk.source()), rect0 = await rectOf(); let moved = false, stopAt = 0, stopDone = 0, streamEnd = 0;
    let agent!: Orchestrator;
    const planner = counting(createAdapter(MODEL_CFG), {
      before: async (_req, s) => {
        if (s.kind !== 'plan' || moved) return; moved = true;
        await vi.waitFor(() => { if (!observer.list().some((f) => f.jpeg)) throw new Error('not yet'); }, { timeout: 10_000, interval: 100 }).catch(() => {});
        const seqBefore = observer.lastSeq(); moveWindow(win.hwnd, rect0[0] + 200, rect0[1] + 100);
        await vi.waitFor(() => { if (!observer.list().some((f) => f.seq > seqBefore && f.jpeg)) throw new Error('not yet'); }, { timeout: 8000, interval: 100 }).catch(() => {});
        void agent.instruct('Yes, the Name field. Type hello there.', { via: 'text' }); await sleep(50);
      },
      forwarded: (_req, s) => { if (s.images >= 2 && !stopAt) setTimeout(() => { stopAt = Date.now(); void agent.stop('Stopped').then(() => { stopDone = Date.now(); }); }, 400); },
    });
    ({ agent } = agentWith(desk, observer, planner));
    await agent.instruct('Type hello into the Name field.', { via: 'text' });
    await vi.waitFor(() => { if (stopAt && !stopDone) throw new Error('stopping'); }, { timeout: 5000, interval: 20 });
    const seg = sent.filter((s) => s.kind === 'plan' && s.forwarded && s.images >= 2).at(-1); streamEnd = seg?.endedAt ?? 0;
    const actsAfter = desk.acts.filter((a) => stopAt && a.at > stopAt).length; await sleep(1500);
    const actsLater = desk.acts.filter((a) => stopAt && a.at > stopAt).length;
    const ev = { stopAt: !!stopAt, stopResolvedMs: stopDone - stopAt, streamClosedMsAfterStop: streamEnd - stopAt, requestAborted: seg?.aborted, actsAfterStop: actsLater, state: agent.state, ledgerClosed: agent.ledger.closed, ringFramesAfter: observer.list().length, observerMode: observer.state };
    point(7, 'Stop interrupts processing', !!stopAt && agent.state === 'stopped' && streamEnd - stopAt < 1000 && actsAfter === 0 && actsLater === 0 && agent.ledger.closed && observer.list().length === 0, ev);
    expect(report.points['7 Stop interrupts processing'].pass, JSON.stringify(ev)).toBe(true);
  }, 600_000);

  test('point 8: the only network destination is the local Ollama at 127.0.0.1:11434', async () => {
    await snapshotOs('end', [process.pid, ...(capProc?.pid ? [capProc.pid] : [])]);
    const uniq = [...new Set(destinations)], ok = (d: string) => /^(?:fetch )?(?:127\.0\.0\.1|localhost|::1):11434$/.test(d);
    const osRows = osView.flatMap((v) => v.rows), osOk = osRows.every((r) => /^(?:127\.0\.0\.1|::1):11434 /.test(r));
    point(8, 'only network destination is 127.0.0.1:11434', uniq.length > 0 && uniq.every(ok) && osOk, { destinations: uniq, os: osView });
    expect(report.points['8 only network destination is 127.0.0.1:11434'].pass, JSON.stringify({ uniq, osView })).toBe(true);
  }, 60_000);
});
