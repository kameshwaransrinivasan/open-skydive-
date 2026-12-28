import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AdaptiveSampler, buildSegment, segmentMessages, type VideoSegment, type VideoSourceFrame } from '../../src/main/agent/video';
import { createAdapter, ProviderError, type ChatMessage } from '../../src/main/providers';
import type { ModelConfig } from '../../src/shared/types';

// SCR-02 live screen "video" on the REAL local Qwen3.5-2B (Ollama, qwen3.5:2b-q4_K_M) through the production adapter.
// Ollama has no video input, so every request carries an ordered segment of still frames (agent/video.ts).
// Frames: (a) desktop scenes rendered offscreen with Electron, where the true order of changes is known (Scenario 5:
// window moved, page scrolled, app switched); (b) the REAL screen captured continuously by a PowerShell loop at 2 per
// second into a temp folder that is deleted afterwards. Real-screen answers are never logged (they may show the owner's
// private windows); only timings, token counts and frame selection are recorded.
// Results: test-results/qwen-video.json, summarised in docs/LIVE_VIDEO_REPORT.md.
// Run: npx vitest run tests/integration/qwen-video.test.ts   (SPIDY_VIDEO_STT=1 adds the run beside the Parakeet sidecar)
const BASE = 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M', REPS = Number(process.env.SPIDY_VIDEO_REPS ?? 3);
const cfg = (): ModelConfig => ({ id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: MODEL, baseUrl: BASE, hasKey: false, coords: 'norm1000' });
const report: Record<string, any> = { at: new Date().toISOString(), model: MODEL };
const out = resolve('test-results'), dir = mkdtempSync(join(tmpdir(), 'spidy-qwen-video-'));
const reachable = (() => { try { const r = spawnSync('curl', ['-s', '-m', '3', `${BASE}/api/tags`], { encoding: 'utf8' }); return r.status === 0 && r.stdout.includes(MODEL); } catch { return false; } })();
const vram = () => { try { const [u, t] = execFileSync('nvidia-smi', ['--query-gpu=memory.used,memory.total', '--format=csv,noheader,nounits'], { encoding: 'utf8' }).trim().split(',').map((x) => +x); return { usedMB: u, totalMB: t }; } catch { return null; } };
const ps = async () => ((await (await fetch(`${BASE}/api/ps`)).json()).models ?? []).map((m: any) => ({ name: m.name, sizeMB: Math.round(m.size / 1048576), vramMB: Math.round(m.size_vram / 1048576), ctx: m.context_length }));
const ramFreeMB = () => Math.round(freemem() / 1048576);
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

// ---------- rendered desktop scenes (1024×576 layout, rendered at any width with CSS zoom) ----------
const ELECTRON = resolve('node_modules/electron/dist/electron.exe');
function render(name: string, html: string, w: number): { jpeg: string; width: number; height: number; sig: number[] } {
  const h = Math.round((w * 576) / 1024), f = join(dir, `${name}-${w}.html`), png = join(dir, `${name}-${w}.png`), jpg = join(dir, `${name}-${w}.jpg`);
  writeFileSync(f, `<!doctype html><html><body style="margin:0;width:1024px;height:576px;overflow:hidden;zoom:${w / 1024};font:14px Segoe UI,Arial">${html}</body></html>`);
  // Electron can fail to paint when RAM is nearly exhausted (seen on this laptop): one retry, then a clear error.
  for (let i = 0; i < 2 && !existsSync(png); i++) { try { execFileSync(ELECTRON, [resolve('tests/integration/helpers/render.cjs'), f, String(w), String(h), png, join(dir, `${name}-${w}.json`)], { timeout: 40_000 }); } catch (e) { if (i) throw e; } }
  if (!existsSync(png)) throw new Error(`render of ${name} at ${w} px produced no picture`);
  // JPEG at quality 82 (the app's capture quality) and the 96×54 luma signature the observer uses.
  const ps1 = `Add-Type -AssemblyName System.Drawing; $i=[Drawing.Image]::FromFile('${png}'); $c=[Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}; $p=New-Object Drawing.Imaging.EncoderParameters 1; $p.Param[0]=New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality),82L; $i.Save('${jpg}',$c,$p); $s=New-Object Drawing.Bitmap 96,54; $g=[Drawing.Graphics]::FromImage($s); $g.DrawImage($i,0,0,96,54); $g.Dispose(); $o=New-Object byte[] (96*54); for($y=0;$y -lt 54;$y++){for($x=0;$x -lt 96;$x++){$q=$s.GetPixel($x,$y); $o[$y*96+$x]=[byte](0.299*$q.R+0.587*$q.G+0.114*$q.B)}}; [IO.File]::WriteAllBytes('${jpg}.sig',$o); $i.Dispose(); $s.Dispose()`;
  execFileSync('powershell', ['-NoProfile', '-Command', ps1], { timeout: 30_000 });
  return { jpeg: readFileSync(jpg).toString('base64'), width: w, height: h, sig: [...readFileSync(`${jpg}.sig`)] };
}
const desk = (inner: string) => `<div style="position:absolute;inset:0;background:linear-gradient(135deg,#1d4e89,#2b7a78)">${inner}<div style="position:absolute;left:0;right:0;bottom:0;height:36px;background:#1f1f1f;color:#ddd;padding:9px 14px;box-sizing:border-box">⊞ &nbsp; Search &nbsp;&nbsp; Notepad &nbsp;&nbsp; Chrome &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; 10:42</div></div>`;
const notepad = (x: number, y: number) => `<div style="position:absolute;left:${x}px;top:${y}px;width:420px;height:270px;background:#fff;border:1px solid #888;box-shadow:0 6px 20px #0006"><div style="background:#f0f0f0;padding:7px 10px;border-bottom:1px solid #ccc">shopping.txt - Notepad</div><div style="padding:4px 10px;color:#333;border-bottom:1px solid #eee">File &nbsp; Edit &nbsp; View</div><div style="padding:10px;font:15px Consolas,monospace;line-height:22px">Shopping list<br>- rice 5 kg<br>- tomatoes<br>- milk 2 L<br>- coffee powder</div></div>`;
const PARAS = ['History', 'Geography', 'Climate', 'Economy', 'Transport', 'Culture', 'Education', 'Sports'].map((t, i) => `<h2 style="margin:14px 0 6px;font-size:22px">${t}</h2><p style="margin:0;line-height:21px;color:#333">${t} of Chennai: section ${i + 1}. The city on the Coromandel Coast is the capital of Tamil Nadu. This paragraph is placeholder text that fills the page so that scrolling moves real content up the screen.</p>`).join('');
const chrome = (scroll: number) => `<div style="position:absolute;left:0;top:0;right:0;bottom:36px;background:#fff"><div style="background:#dee1e6;padding:6px 10px">Chennai - Wikipedia - Google Chrome</div><div style="background:#fff;padding:6px 10px;border-bottom:1px solid #ddd"><span style="background:#f1f3f4;border-radius:14px;padding:4px 14px;display:inline-block;width:600px">en.wikipedia.org/wiki/Chennai</span></div><div style="position:absolute;left:0;right:14px;top:70px;bottom:0;overflow:hidden"><div style="position:absolute;left:40px;right:40px;top:${-scroll}px"><h1 style="font:32px Georgia,serif;margin:10px 0;border-bottom:1px solid #aaa">Chennai</h1><p style="line-height:21px">Chennai is the capital city of Tamil Nadu, India.</p>${PARAS}</div></div><div style="position:absolute;right:2px;top:${80 + scroll / 3}px;width:10px;height:120px;background:#999;border-radius:5px"></div></div>`;
const SCENES = {
  npLeft: desk(notepad(60, 50)), npRight: desk(notepad(520, 230)), crTop: desk(chrome(0)), crDown: desk(chrome(260)), crDown2: desk(chrome(520)), npLeft2: desk(notepad(300, 120)),
} as const;
type Scene = keyof typeof SCENES;
// Ground truth sequences (Scenario 5): each step is the change between consecutive frames.
const SEQS: { name: string; frames: Scene[]; steps: ('MOVED' | 'SCROLLED' | 'SWITCHED')[] }[] = [
  { name: 'move, switch, scroll', frames: ['npLeft', 'npRight', 'crTop', 'crDown'], steps: ['MOVED', 'SWITCHED', 'SCROLLED'] },
  { name: 'scroll, switch, move', frames: ['crTop', 'crDown', 'npLeft', 'npRight'], steps: ['SCROLLED', 'SWITCHED', 'MOVED'] },
  { name: 'switch, scroll', frames: ['npRight', 'crTop', 'crDown'], steps: ['SWITCHED', 'SCROLLED'] },
];
const pics: Record<string, ReturnType<typeof render>> = {};
const pic = (s: Scene, w: number) => (pics[`${s}-${w}`] ??= render(s, SCENES[s], w));
/** Rendered frames as observer frames, `gap` ms apart, the last one 300 ms ago. */
const asFrames = (scenes: Scene[], w: number, now: number, gap = 1500): VideoSourceFrame[] => scenes.map((s, i) => { const p = pic(s, w); return { seq: i + 1, at: now - 300 - (scenes.length - 1 - i) * gap, jpeg: p.jpeg, width: p.width, height: p.height, signature: p.sig, title: s.startsWith('np') ? 'shopping.txt - Notepad' : 'Chennai - Wikipedia - Google Chrome', hwnd: s.startsWith('np') ? 101 : 202, rect: RECTS[s] }; });
// Window rectangles as the helper's window list would report them, in the 1024x576 screen space of the scenes.
const RECTS: Record<Scene, [number, number, number, number]> = { npLeft: [60, 50, 422, 272], npRight: [520, 230, 422, 272], npLeft2: [300, 120, 422, 272], crTop: [0, 0, 1024, 540], crDown: [0, 0, 1024, 540], crDown2: [0, 0, 1024, 540] };

/** One request through the production adapter; returns timings from Ollama and the reply. */
async function ask(messages: ChatMessage[], o: { maxTokens?: number; signal?: AbortSignal; nonce?: boolean } = {}) {
  const a = createAdapter(cfg()), t = Date.now(); let text = '', first = 0, timing: any = {}, input = 0, outTok = 0;
  // A different first line each time defeats Ollama's prompt cache, so every request pays for its pictures like a live one.
  const system = `${o.nonce === false ? '' : `Request ${Math.random().toString(36).slice(2, 8)}. `}You watch a Windows computer screen through still frames taken in time order. Answer briefly.`;
  for await (const c of a.stream({ system, messages, maxTokens: o.maxTokens ?? 120, signal: o.signal })) {
    if (c.type === 'text') { first ||= Date.now() - t; text += c.text; } if (c.type === 'usage') { timing = c.timing ?? {}; input = c.usage.input; outTok = c.usage.output; }
  }
  return { ms: Date.now() - t, firstMs: first, text, promptTokens: input, outTokens: outTok, ...timing };
}
const STEP_Q = (n: number) => `Compare each frame with the one before it. Copy these ${n - 1} lines and replace X on each with exactly one of WINDOW MOVED, PAGE SCROLLED, APP SWITCHED, NO CHANGE:\n${Array.from({ length: n - 1 }, (_, i) => `${i + 1}->${i + 2}: X`).join('\n')}\nWINDOW MOVED = the same window is now at another place on the screen. PAGE SCROLLED = the same page now shows content further down. APP SWITCHED = a different application is now in front. Write only those lines.`;
function grade(text: string, steps: string[]) {
  const got = steps.map((_, i) => { const m = text.match(new RegExp(`(?:${i + 1}|${'ABCDEFG'[i]})\\s*-+>\\s*(?:${i + 2}|${'ABCDEFG'[i + 1]})\\s*:?\\s*(WINDOW MOVED|PAGE SCROLLED|APP SWITCHED|NO CHANGE)`, 'i')); return m ? m[1].toUpperCase().split(' ')[1] : null; });
  const per = got.map((g, i) => g === steps[i]); return { got, perStep: per, allCorrect: per.every(Boolean) };
}

afterAll(() => { mkdirSync(out, { recursive: true }); writeFileSync(join(out, process.env.SPIDY_VIDEO_OUT ?? 'qwen-video.json'), JSON.stringify(report, null, 2)); if (!process.env.SPIDY_VIDEO_KEEP) rmSync(dir, { recursive: true, force: true }); else console.log('frames kept in', dir); });

describe.skipIf(!reachable)('live screen video (ordered timestamped frames) on Qwen3.5-2B', () => {
  beforeAll(async () => {
    report.before = { vram: vram(), ramFreeMB: ramFreeMB(), loaded: await ps() };
    const t = Date.now(); await ask([{ role: 'user', text: 'Say OK.' }], { maxTokens: 5 }); report.warmupMs = Date.now() - t;
    report.loaded = { vram: vram(), ramFreeMB: ramFreeMB(), ps: await ps() };
  }, 600_000);

  test('Scenario 5 ordering accuracy: window moved, page scrolled, app switched (768 px): pictures only vs pictures + measured change facts', async () => {
    const rows: any[] = [], MODES = [['pixels', 'interleaved'], ['pixels', 'single'], ['facts', 'interleaved']] as const;
    for (let rep = 0; rep < REPS; rep++) for (const s of SEQS) for (const [kind, layout] of MODES) {
      const now = Date.now(), seg = (await buildSegment(asFrames(s.frames, 768, now), { now, maxFrames: 6, tokenBudget: 4000, facts: kind === 'facts', screen: { width: 1024, height: 576 } }))!;
      const r = await ask(segmentMessages(seg, STEP_Q(seg.frames.length), layout), { maxTokens: 80 }), g = grade(r.text, s.steps);
      rows.push({ rep, seq: s.name, mode: `${kind}/${layout}`, frames: seg.frames.length, expected: s.steps.join(','), got: g.got.join(','), allCorrect: g.allCorrect, stepsCorrect: g.perStep.filter(Boolean).length, steps: s.steps.length, ms: r.ms, promptTokens: r.promptTokens, captions: seg.frames.map((f) => f.caption), reply: r.text.trim().slice(0, 160) });
    }
    const sum = (m: string) => { const x = rows.filter((r) => r.mode === m); return { requests: x.length, allCorrect: x.filter((r) => r.allCorrect).length, steps: `${x.reduce((t, r) => t + r.stepsCorrect, 0)}/${x.reduce((t, r) => t + r.steps, 0)}`, medianMs: median(x.map((r) => r.ms)) }; };
    report.ordering = { summary: Object.fromEntries(MODES.map(([k, l]) => [`${k}/${l}`, sum(`${k}/${l}`)])), rows }; console.log(JSON.stringify(report.ordering.summary));
    expect(rows.length).toBe(REPS * SEQS.length * MODES.length);
  }, 1_800_000);

  test('Scenario 5 free description: does it say what changed, in the right order?', async () => {
    const rows: any[] = [];
    for (let rep = 0; rep < REPS; rep++) for (const s of SEQS.slice(0, 2)) {
      const now = Date.now(), seg = (await buildSegment(asFrames(s.frames, 768, now), { now, maxFrames: 6, tokenBudget: 4000 }))!;
      const r = await ask(segmentMessages(seg, 'Describe in order what happened on the screen across these frames, one short line per change.'), { maxTokens: 150 });
      const words: Record<string, RegExp> = { MOVED: /mov|drag|reposition|relocat|position/i, SCROLLED: /scroll/i, SWITCHED: /switch|replac|brought|another app|different app|(chrome|browser|web ?page|wikipedia|notepad|window)[^.,;]*(open|appear|front|on top)|(open|appear)[^.,;]*(chrome|browser|web ?page|wikipedia|notepad)/i };
      // Each change is searched for after the previous one was found, so "in order" means: mentioned, and in this order.
      let from = 0; const pos = s.steps.map((k) => { if (from < 0) return -1; const m = r.text.slice(from).search(words[k]); from = m < 0 ? -1 : from + m + 1; return m < 0 ? -1 : from - 1; });
      const any = s.steps.every((k) => words[k].test(r.text)), inOrder = pos.every((p) => p >= 0);
      rows.push({ rep, seq: s.name, mentionsAll: any, inOrder, ms: r.ms, reply: r.text.trim().slice(0, 300) });
    }
    report.freeform = { mentionedAll: rows.filter((r) => r.mentionsAll).length, inOrder: rows.filter((r) => r.inOrder).length, n: rows.length, rows };
    expect(rows.length).toBe(REPS * 2);
  }, 1_800_000);

  test('latency, tokens and VRAM vs frames per request (1,2,3,4,6) and resolution (1024, 768, 512)', async () => {
    const order: Scene[] = ['npLeft', 'npRight', 'npLeft2', 'crTop', 'crDown', 'crDown2'], rows: any[] = [];
    for (const w of [1024, 768, 512]) for (const n of [1, 2, 3, 4, 6]) {
      const runs: any[] = [];
      for (let i = 0; i < 3; i++) {
        const now = Date.now(), seg = (await buildSegment(asFrames(order.slice(6 - n), w, now, 800), { now, maxFrames: n, minChange: 0, tokenBudget: 100_000 }))!;
        const r = await ask(segmentMessages(seg, 'In one short sentence: what is in front on the last frame?'), { maxTokens: 30 }); runs.push({ ...r, frames: seg.frames.length, segTokens: seg.tokens });
      }
      rows.push({ width: w, frames: n, sent: runs[0].frames, promptTokens: runs[0].promptTokens, segTokens: runs[0].segTokens, promptMsMedian: median(runs.map((r) => r.promptMs)), firstTextMsMedian: median(runs.map((r) => r.firstMs)), totalMsMedian: median(runs.map((r) => r.ms)), totalMs: runs.map((r) => r.ms), vram: vram(), ramFreeMB: ramFreeMB() });
    }
    report.latency = rows; console.table(rows.map(({ vram: v, totalMs, ...r }) => ({ ...r, vramMB: v?.usedMB })));
    expect(rows.length).toBe(15);
  }, 1_800_000);

  test('real screen: continuous 2 per second capture → change-filtered segments → sustained model rate (60 s)', async () => {
    const cap = join(dir, 'live'); mkdirSync(cap);
    const script = join(dir, 'cap.ps1');
    // Captures the primary screen every 500 ms: a 768-px JPEG and the 96×54 luma signature. Files go to the temp folder only.
    writeFileSync(script, `param([string]$Out,[int]$Ms=500,[int]$Seconds=75)
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $w=768; $h=[int][Math]::Round($b.Height*768/$b.Width)
$c=[Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}; $p=New-Object Drawing.Imaging.EncoderParameters 1; $p.Param[0]=New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality),82L
$end=(Get-Date).AddSeconds($Seconds); $i=0
while((Get-Date) -lt $end){ $t0=Get-Date; $i++
 $full=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($full); $g.CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $g.Dispose()
 $s=New-Object Drawing.Bitmap $w,$h; $g=[Drawing.Graphics]::FromImage($s); $g.DrawImage($full,0,0,$w,$h); $g.Dispose()
 $t=New-Object Drawing.Bitmap 96,54; $g=[Drawing.Graphics]::FromImage($t); $g.DrawImage($full,0,0,96,54); $g.Dispose(); $full.Dispose()
 $r=$t.LockBits((New-Object Drawing.Rectangle 0,0,96,54),'ReadOnly','Format24bppRgb'); $raw=New-Object byte[] ($r.Stride*54); [Runtime.InteropServices.Marshal]::Copy($r.Scan0,$raw,0,$raw.Length); $t.UnlockBits($r); $t.Dispose()
 $o=New-Object byte[] (96*54); for($y=0;$y -lt 54;$y++){ for($x=0;$x -lt 96;$x++){ $k=$y*$r.Stride+$x*3; $o[$y*96+$x]=[byte](0.114*$raw[$k]+0.587*$raw[$k+1]+0.299*$raw[$k+2]) } }
 $stamp=[int64]([DateTimeOffset]::Now.ToUnixTimeMilliseconds()); $n="{0}\\f{1:D5}_{2}" -f $Out,$i,$stamp
 $s.Save("$n.tmp",$c,$p); $s.Dispose(); [IO.File]::WriteAllBytes("$n.sig",$o); Move-Item "$n.tmp" "$n.jpg"
 $left=$Ms-((Get-Date)-$t0).TotalMilliseconds; if($left -gt 0){ Start-Sleep -Milliseconds $left } }
`);
    const proc: ChildProcess = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Out', cap], { stdio: 'ignore' });
    try {
      const frames = (): VideoSourceFrame[] => readdirSync(cap).filter((f) => f.endsWith('.jpg')).sort().map((f) => { const [, seq, at] = f.match(/f(\d+)_(\d+)\.jpg/)!; const sig = join(cap, f.replace('.jpg', '.sig')); return { seq: +seq, at: +at, jpeg: readFileSync(join(cap, f)).toString('base64'), width: 768, height: 432, signature: existsSync(sig) ? [...readFileSync(sig)] : [], title: '' }; });
      const t0 = Date.now(); while (Date.now() - t0 < 8000 && readdirSync(cap).filter((f) => f.endsWith('.jpg')).length < 4) await new Promise((r) => setTimeout(r, 200));
      const sampler = new AdaptiveSampler(), runs: any[] = []; let lastSeq = 0; const start = Date.now();
      while (Date.now() - start < 60_000) {
        const t = Date.now(), all = frames(), seg = await buildSegment(all, { now: Date.now(), maxFrames: 3, windowMs: 6000 }) as VideoSegment | null;
        if (!seg) { await new Promise((res) => setTimeout(res, 250)); continue; }
        const newest = seg.frames.at(-1)!.seq, fresh = seg.frames.filter((f) => f.seq > lastSeq).length; lastSeq = newest;
        // Answers about the real screen are NOT recorded (privacy): only that an answer came.
        const r = await ask(segmentMessages(seg, 'Did anything change between these frames? Reply YES or NO, then at most 8 words.'), { maxTokens: 24 }); sampler.record(r.ms);
        runs.push({ at: t - start, captured: all.length, sent: seg.frames.length, fresh, skippedUnchanged: seg.skipped.unchanged, oldestAgoMs: seg.frames[0].agoMs, newestAgoMs: seg.frames.at(-1)!.agoMs, spanMs: seg.spanMs, promptTokens: r.promptTokens, ms: r.ms, answered: r.text.trim().length > 0, intervalMs: sampler.intervalMs });
        const wait = sampler.intervalMs - (Date.now() - t); if (wait > 0) await new Promise((res) => setTimeout(res, wait));
      }
      const secs = (Date.now() - start) / 1000, captured = frames().length;
      report.realScreen = { seconds: +secs.toFixed(1), captureFramesWritten: captured, captureHz: +(captured / ((Date.now() - t0) / 1000)).toFixed(2), requests: runs.length, requestsPerS: +(runs.length / secs).toFixed(2), framesSent: runs.reduce((t, r) => t + r.sent, 0), freshFramesPerS: +(runs.reduce((t, r) => t + r.fresh, 0) / secs).toFixed(2), medianMs: median(runs.map((r) => r.ms)), p95Ms: [...runs.map((r) => r.ms)].sort((a, b) => a - b)[Math.floor(runs.length * 0.95)], samplerIntervalMs: sampler.intervalMs, samplerHz1: sampler.hz(1), allAnswered: runs.every((r) => r.answered), medianNewestAgoMs: median(runs.map((r) => r.newestAgoMs)), vram: vram(), ramFreeMB: ramFreeMB(), runs };
      console.log(JSON.stringify({ ...report.realScreen, runs: undefined }));
      expect(runs.length).toBeGreaterThan(5);
    } finally { proc.kill(); await new Promise((r) => setTimeout(r, 500)); rmSync(cap, { recursive: true, force: true }); }
  }, 300_000);

  test('cancellation of a 4-frame request during prefill and during generation; next request is not delayed', async () => {
    const scenes: Scene[] = ['npLeft', 'npRight', 'crTop', 'crDown'], rows: any[] = [];
    const base = await ask([{ role: 'user', text: 'Say OK.' }], { maxTokens: 5 });
    for (const when of ['prefill', 'generation'] as const) for (let i = 0; i < 3; i++) {
      const now = Date.now(), seg = (await buildSegment(asFrames(scenes, 768, now), { now, maxFrames: 4, tokenBudget: 4000 }))!;
      const ctl = new AbortController(), t = Date.now(); let abortedAt = 0, err: unknown = null, chunks = 0;
      const timer = when === 'prefill' ? setTimeout(() => { abortedAt = Date.now(); ctl.abort(); }, 150) : null;
      try {
        const a = createAdapter(cfg());
        for await (const c of a.stream({ system: `Request ${Math.random()}. Describe everything.`, messages: segmentMessages(seg, 'Describe every frame in great detail, at least 300 words.'), maxTokens: 500, signal: ctl.signal })) if (c.type === 'text' && ++chunks === 3 && when === 'generation') { abortedAt = Date.now(); ctl.abort(); }
      } catch (e) { err = e; } finally { if (timer) clearTimeout(timer); }
      const ended = Date.now(), next = await ask([{ role: 'user', text: 'Say OK.' }], { maxTokens: 5 });
      rows.push({ when, abortAfterMs: abortedAt - t, streamEndedMsAfterAbort: ended - abortedAt, chunksBeforeAbort: chunks, error: err instanceof ProviderError ? err.code : String(err), nextRequestMs: next.ms, baselineMs: base.ms });
    }
    report.cancellation = rows; console.table(rows);
    for (const r of rows) { expect(r.error).toBe('cancelled'); expect(r.streamEndedMsAfterAbort).toBeLessThan(500); }
  }, 600_000);

  test('repeated requests: 20 segments in a row (sliding window), stable latency and memory', async () => {
    const order: Scene[] = ['npLeft', 'npRight', 'npLeft2', 'crTop', 'crDown', 'crDown2'], rows: any[] = [];
    for (let i = 0; i < 20; i++) {
      const now = Date.now(), win = [0, 1, 2].map((k) => order[(i + k) % order.length]), seg = (await buildSegment(asFrames(win, 768, now), { now, maxFrames: 3, minChange: 0, tokenBudget: 4000 }))!;
      const r = await ask(segmentMessages(seg, 'Which application is in front on the last frame? One word.'), { maxTokens: 10 });
      rows.push({ i, ms: r.ms, promptTokens: r.promptTokens, answer: r.text.trim().slice(0, 30), right: new RegExp(win[2].startsWith('np') ? 'notepad' : 'chrome|wikipedia', 'i').test(r.text), vramMB: vram()?.usedMB, ramFreeMB: ramFreeMB() });
    }
    report.repeated = { right: rows.filter((r) => r.right).length, n: rows.length, medianMs: median(rows.map((r) => r.ms)), maxMs: Math.max(...rows.map((r) => r.ms)), vramMB: [Math.min(...rows.map((r) => r.vramMB)), Math.max(...rows.map((r) => r.vramMB))], ramFreeMB: [Math.min(...rows.map((r) => r.ramFreeMB)), Math.max(...rows.map((r) => r.ramFreeMB))], rows };
    console.log(JSON.stringify({ ...report.repeated, rows: undefined }));
    expect(rows.every((r) => r.ms > 0)).toBe(true);
  }, 600_000);

  test.runIf(process.env.SPIDY_VIDEO_STT === '1')('beside the Parakeet STT sidecar replaying a real recording in real time', async () => {
    const { SpidyStt, DEFAULT_STT_ROOT } = await import('../../src/main/spidy/voice');
    const root = process.env.SPIDY_STT_ROOT ?? DEFAULT_STT_ROOT, wav = join(root, 'dataset', 'audio', 'live_tests', 'SPIDY_LIVE_20261211_164007.wav');
    if (!existsSync(wav)) { report.withStt = { notRun: `recording missing: ${wav}` }; return; }
    const stt = new SpidyStt({ root, sidecars: resolve('sidecars') });
    try {
      const load = await stt.load(); const alone = await stt.file(wav, { realtime: true });
      const timings = (ev: any[]) => ev.filter((e) => e.type === 'timing'); const stepAlone = timings(alone).map((e) => e.stepMs), lagAlone = timings(alone).map((e) => e.lagMs);
      const order: Scene[] = ['npLeft', 'npRight', 'crTop', 'crDown'], video: number[] = [];
      let busy = true; const p = stt.file(wav, { realtime: true }).finally(() => { busy = false; });
      while (busy) { const now = Date.now(), seg = (await buildSegment(asFrames(order.slice(1), 768, now), { now, maxFrames: 3, tokenBudget: 4000 }))!; video.push((await ask(segmentMessages(seg, 'What is in front on the last frame? Three words.'), { maxTokens: 12 })).ms); }
      const both = await p, stepBoth = timings(both).map((e) => e.stepMs), lagBoth = timings(both).map((e) => e.lagMs);
      const finals = (ev: any[]) => ev.filter((e) => e.type === 'final').map((e) => e.raw).join(' ');
      report.withStt = { sttLoadMs: load.loadMs, sttRssMb: load.rssMb, sttStepMs: { alone: median(stepAlone), withVideo: median(stepBoth), maxAlone: Math.max(...stepAlone), maxWithVideo: Math.max(...stepBoth) }, sttLagMs: { alone: median(lagAlone), withVideo: median(lagBoth), maxAlone: Math.max(...lagAlone), maxWithVideo: Math.max(...lagBoth) }, sameTranscript: finals(alone) === finals(both), videoRequests: video.length, videoMedianMs: median(video), videoMaxMs: Math.max(...video), ramFreeMB: ramFreeMB(), vram: vram() };
      console.log(JSON.stringify(report.withStt));
      expect(video.length).toBeGreaterThan(0);
    } finally { await stt.close(); }
  }, 900_000);
});
