import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { LineParser, parseLine, type Command } from '../../src/main/agent/commands';
import { systemPrompt, turnPrompt } from '../../src/main/agent/prompt';
import { assertQwen, createAdapter, ProviderError, withRetry, type ChatChunk } from '../../src/main/providers';
import { SAMPLING } from '../../src/main/providers/ollama';
import type { ModelConfig, UiElement, WindowInfo } from '../../src/shared/types';

// Qwen3.5-2B runtime checks against the REAL local model (Ollama on this computer, qwen3.5:2b-q4_K_M). No mouse, keyboard
// or screen is used: pictures are rendered offscreen from HTML. Nothing leaves this computer. Results:
// test-results/qwen-runtime.json (summarised in docs/QWEN_RUNTIME_REPORT.md). Skipped when Ollama or the model is missing.
// Run: npx vitest run tests/integration/qwen-runtime.test.ts
const BASE = 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M', REPS = Number(process.env.SPIDY_EVAL_REPS ?? 2);
const MODES = (process.env.SPIDY_EVAL_MODES ?? 'line,json,tools').split(',') as ('line' | 'json' | 'tools')[];
const cfg = (baseUrl = BASE): ModelConfig => ({ id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: MODEL, baseUrl, hasKey: false, coords: 'norm1000' });
const report: Record<string, any> = { at: new Date().toISOString(), model: MODEL };
const out = resolve('test-results'), dir = mkdtempSync(join(tmpdir(), 'spidy-qwen-runtime-'));
const reachable = (() => { try { const r = spawnSync('curl', ['-s', '-m', '3', `${BASE}/api/tags`], { encoding: 'utf8' }); return r.status === 0 && r.stdout.includes(MODEL); } catch { return false; } })();

const all = async (g: AsyncGenerator<ChatChunk>) => { const c: ChatChunk[] = []; for await (const x of g) c.push(x); return c; };
const ps = async () => (await (await fetch(`${BASE}/api/ps`)).json()).models ?? [];
/** One raw /api/chat call with the production options (fixed num_ctx 8192, thinking off, model-card sampling). */
async function chat(body: Record<string, unknown>) {
  const t = Date.now(), r = await fetch(`${BASE}/api/chat`, { method: 'POST', body: JSON.stringify({ model: MODEL, stream: false, think: false, keep_alive: '2m', options: { num_ctx: 8192, num_predict: 400, ...SAMPLING }, ...body }) });
  const j = await r.json(); return { ms: Date.now() - t, content: String(j.message?.content ?? ''), calls: (j.message?.tool_calls ?? []) as { function: { name: string; arguments: Record<string, unknown> } }[], j };
}

// ---- pictures rendered offscreen with Electron (tests/integration/helpers/render.cjs), JPEG via System.Drawing ----
const ELECTRON = resolve('node_modules/electron/dist/electron.exe');
function render(name: string, html: string, w = 1024, h = 640): { png: string; jpeg: string } {
  const f = join(dir, `${name}.html`), png = join(dir, `${name}.png`), jpg = join(dir, `${name}.jpg`);
  writeFileSync(f, `<!doctype html><html><body style="margin:0;font:16px Segoe UI,Arial;background:#f3f3f3">${html}</body></html>`);
  execFileSync(ELECTRON, [resolve('tests/integration/helpers/render.cjs'), f, String(w), String(h), png, join(dir, `${name}.json`)], { timeout: 40_000 });
  execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $i=[Drawing.Image]::FromFile('${png}'); $i.Save('${jpg}',[Drawing.Imaging.ImageFormat]::Jpeg); $i.Dispose()`], { timeout: 20_000 });
  return { png: readFileSync(png).toString('base64'), jpeg: readFileSync(jpg).toString('base64') };
}
const win = (title: string, body: string) => `<div style="margin:20px;border:1px solid #999;background:#fff;height:590px"><div style="background:#202020;color:#fff;padding:8px 12px">${title}</div><div style="padding:24px">${body}</div></div>`;
const btn = (t: string, bg = '#0a64d8') => `<span style="display:inline-block;background:${bg};color:#fff;padding:10px 22px;margin:6px;border-radius:4px;font-size:18px">${t}</span>`;

afterAll(() => { mkdirSync(out, { recursive: true }); writeFileSync(join(out, process.env.SPIDY_EVAL_OUT ?? 'qwen-runtime.json'), JSON.stringify(report, null, 2)); rmSync(dir, { recursive: true, force: true }); });

describe.skipIf(!reachable)('Qwen3.5-2B on local Ollama', () => {
  beforeAll(async () => {
    const show = await (await fetch(`${BASE}/api/show`, { method: 'POST', body: JSON.stringify({ model: MODEL }) })).json();
    report.show = { capabilities: show.capabilities, renderer: show.renderer, parser: show.parser, quantization: show.details?.quantization_level, parameters: show.details?.parameter_size, projector: show.projector_info?.['clip.projector_type'], visionImageSize: show.projector_info?.['clip.vision.image_size'], version: (await (await fetch(`${BASE}/api/version`)).json()).version };
    report.loadedBefore = (await ps()).map((m: any) => m.name);
  });

  test('capabilities: vision, tools, thinking; no video input', () => {
    expect(report.show.capabilities).toEqual(expect.arrayContaining(['completion', 'vision', 'tools']));
    // Ollama's /api/chat message has content, images, tool_calls and thinking; there is no video field, and the model
    // reports no 'video' capability. SPIDY therefore sends ordered, timestamped frames as images.
    expect(report.show.capabilities).not.toContain('video');
  });

  test('streaming through the production adapter: cold load, first text and total time', async () => {
    const a = createAdapter(cfg()), runs: any[] = [];
    for (let i = 0; i < 4; i++) {
      const t = Date.now(); let first = 0, chunks = 0, timing: any;
      for await (const c of a.stream({ system: 'Follow the instruction exactly.', messages: [{ role: 'user', text: 'Count from 1 to 30, one number per line, nothing else.' }], maxTokens: 200 })) {
        if (c.type === 'text' && c.text) { chunks++; first ||= Date.now() - t; } if (c.type === 'usage') timing = { ...c.timing, out: c.usage.output, in: c.usage.input };
      }
      runs.push({ firstMs: first, totalMs: Date.now() - t, chunks, ...timing, tokPerS: timing?.evalMs ? Math.round((timing.out / timing.evalMs) * 1000) : undefined });
    }
    report.streaming = runs; expect(runs.every((r) => r.chunks > 5)).toBe(true);
  }, 600_000);

  test('a realistic SPIDY planner turn (system prompt, 40 controls, one 1024x640 JPEG screen): latency', async () => {
    const pic = render('turn', win('Untitled - Notepad', `${btn('File', '#555')}${btn('Edit', '#555')}${btn('View', '#555')}<div style="margin-top:20px;border:1px solid #ccc;height:380px;padding:8px">Meeting notes</div>`));
    const els = Array.from({ length: 40 }, (_, i): UiElement => ({ id: `e${i}`, role: i === 3 ? 'Document' : 'Button', name: i === 3 ? 'Text editor' : `Control ${i}`, rect: [10 * i, 40, 30, 20], enabled: true, focused: i === 3 }));
    const sys = systemPrompt({ guide: false, space: 'norm1000', image: true, custom: '' });
    const user = turnPrompt({ task: 'Notepad la "hello" type pannu', updates: [], turn: 1, frame: { at: Date.now(), jpeg: pic.jpeg, width: 1024, height: 640, region: [0, 0, 1024, 640], signature: [], marked: [] }, windows: [], active: w('Untitled - Notepad', 'Notepad'), elements: els, truncated: false, results: [], notes: [], history: [], compact: true });
    const a = createAdapter(cfg()), runs: any[] = [];
    for (let i = 0; i < 3; i++) {
      const t = Date.now(); let first = 0, firstCmd = 0, text = '', timing: any; const p = new LineParser();
      for await (const c of a.stream({ system: sys, messages: [{ role: 'user', text: user, images: [{ mediaType: 'image/jpeg', base64: pic.jpeg }] }], maxTokens: 400 })) {
        if (c.type === 'text') { first ||= Date.now() - t; text += c.text; if (p.push(c.text).length) firstCmd ||= Date.now() - t; } if (c.type === 'usage') timing = { ...c.timing, in: c.usage.input, out: c.usage.output };
      }
      if (p.end().length) firstCmd ||= Date.now() - t;
      runs.push({ firstTextMs: first, firstCommandMs: firstCmd, totalMs: Date.now() - t, reply: text.slice(0, 200), ...timing });
    }
    report.plannerTurn = runs; expect(runs.every((r) => r.firstCommandMs > 0)).toBe(true);
  }, 600_000);

  test('image input: reads text and colours from a rendered screenshot (PNG and JPEG)', async () => {
    const pic = render('invoice', win('Invoice 4721 - Billing', `<div style="font-size:28px">Invoice number: <b>4721</b></div><div style="font-size:22px;margin:16px 0">Total due: 1,385 rupees</div>${btn('Pay now', '#1a8f2e')}${btn('Cancel', '#c62828')}`));
    const qs = [{ q: 'What is the invoice number on this screen? Reply with the number only.', ok: /4721/ }, { q: 'What is written on the green button? Reply with the words only.', ok: /pay now/i }, { q: 'What is the total due? Reply with the amount only.', ok: /1,?385/ }];
    const res: any[] = [];
    for (const kind of ['png', 'jpeg'] as const) for (const { q, ok } of qs) {
      const r = await chat({ messages: [{ role: 'user', content: q, images: [pic[kind]] }], options: { num_ctx: 8192, num_predict: 40, ...SAMPLING } });
      res.push({ kind, q, answer: r.content.trim().slice(0, 120), correct: ok.test(r.content), ms: r.ms, promptTokens: r.j.prompt_eval_count });
    }
    report.image = res; expect(res.filter((r) => r.correct).length).toBeGreaterThanOrEqual(4);
  }, 600_000);

  test('ordered timestamped frames (no video input): can it tell what changed?', async () => {
    const f = [
      render('f1', win('Downloads - Chrome', `<div style="font-size:26px">report.pdf</div><div style="font-size:24px;margin-top:20px;color:#555">Downloading... 10%</div>`), 768, 480),
      render('f2', win('Downloads - Chrome', `<div style="font-size:26px">report.pdf</div><div style="font-size:24px;margin-top:20px;color:#555">Downloading... 60%</div>`), 768, 480),
      render('f3', win('Downloads - Chrome', `<div style="font-size:26px">report.pdf</div><div style="font-size:24px;margin-top:20px;color:#1a8f2e">Download complete</div>${btn('Open file')}`), 768, 480),
    ];
    const stamps = ['10:00:00', '10:00:02', '10:00:04'];
    const intro = `You get 3 screenshots of the same screen in time order, one per image: image 1 at ${stamps[0]}, image 2 at ${stamps[1]}, image 3 at ${stamps[2]}.`;
    const qs = [
      { q: `${intro} At what time does the screen first show that the download is complete? Reply with the time only.`, ok: /10:00:04/ },
      { q: `${intro} What changed between the first and the last screenshot? One short sentence.`, ok: /complete|finish|done|open file/i },
      { q: `${intro} What download percentage does image 2 show? Reply with the number only.`, ok: /60/ },
    ];
    const res: any[] = [];
    for (let rep = 0; rep < 2; rep++) for (const { q, ok } of qs) { const r = await chat({ messages: [{ role: 'user', content: q, images: f.map((x) => x.jpeg) }], options: { num_ctx: 8192, num_predict: 250, ...SAMPLING } }); res.push({ q: q.slice(intro.length + 1, intro.length + 60), answer: r.content.trim().slice(0, 400), correct: ok.test(r.content), short: r.content.trim().length <= 80, outTokens: r.j.eval_count, ms: r.ms, promptTokens: r.j.prompt_eval_count }); }
    report.frames = res; expect(res.filter((r) => r.correct).length).toBeGreaterThanOrEqual(3);
  }, 600_000);

  test('cancellation mid-stream: the stream ends at once and Ollama stops generating', async () => {
    const a = createAdapter(cfg()), long = { system: 'Follow the instruction exactly.', messages: [{ role: 'user' as const, text: 'Count from 1 to 500, one number per line, nothing else.' }], maxTokens: 512 };
    // Baseline: a tiny request on a warm model.
    const tiny = async () => { const t = Date.now(); let first = 0; for await (const c of a.stream({ system: 'Reply with one word.', messages: [{ role: 'user', text: 'Say OK.' }], maxTokens: 5 })) if (c.type === 'text' && c.text) first ||= Date.now() - t; return { firstMs: first, totalMs: Date.now() - t }; };
    const base = await tiny();
    const runs: any[] = [];
    for (let i = 0; i < 3; i++) {
      const ctl = new AbortController(); let n = 0, abortedAt = 0, err: unknown = null; const t = Date.now();
      try { for await (const c of a.stream({ ...long, signal: ctl.signal })) if (c.type === 'text' && ++n === 15) { abortedAt = Date.now(); ctl.abort(); } } catch (e) { err = e; }
      const endedMs = Date.now() - abortedAt, after = await tiny();
      runs.push({ chunksBeforeAbort: n, msFromStartToAbort: abortedAt - t, streamEndedMsAfterAbort: endedMs, error: err instanceof ProviderError ? err.code : String(err), nextRequestFirstMs: after.firstMs, nextRequestTotalMs: after.totalMs });
    }
    // If Ollama kept generating the aborted 500-number answer (NUM_PARALLEL=1), the next request would wait for it (~5-10 s).
    const loaded = await ps();
    report.cancellation = { baseline: base, runs, psAfter: loaded.map((m: any) => ({ name: m.name, sizeVramMB: Math.round(m.size_vram / 1048576), contextLength: m.context_length, expiresAt: m.expires_at })) };
    for (const r of runs) { expect(r.error).toBe('cancelled'); expect(r.streamEndedMsAfterAbort).toBeLessThan(500); expect(r.nextRequestTotalMs).toBeLessThan(base.totalMs + 2000); }
  }, 600_000);

  test('connection refused (wrong port), non-local address and other models are refused clearly', async () => {
    const t = Date.now(); let e: unknown = null;
    try { await all(withRetry(createAdapter(cfg('http://127.0.0.1:11999')), { system: 's', messages: [{ role: 'user', text: 'hi' }] })); } catch (x) { e = x; }
    report.connectionRefused = { ms: Date.now() - t, code: (e as ProviderError)?.code, message: (e as Error)?.message };
    expect((e as ProviderError).code).toBe('network'); expect((e as Error).message).toMatch(/Nothing is listening at http:\/\/127\.0\.0\.1:11999/);
    expect(() => assertQwen(cfg('http://192.168.1.5:11434'))).toThrow(/must be on this computer/);
    expect(() => assertQwen({ ...cfg(), model: 'qwen3-vl:2b' })).toThrow(/not Qwen3\.5-2B/);
    expect(() => assertQwen({ ...cfg(), model: 'qwen3.5:2b-cloud' })).toThrow();
  }, 60_000);

  // ---------------- Structured actions: line protocol vs Ollama `format` (JSON schema) vs native tools ----------------
  test('structured actions: line protocol vs JSON-schema format vs native tools, validity and correct choice', async () => {
    const results: any[] = [];
    for (let rep = 0; rep < REPS; rep++) for (const c of CASES) for (const mode of MODES) {
      const sys = systemPrompt({ guide: !!c.guide, space: 'norm1000', image: false, custom: '' });
      const user = turnPrompt({ task: c.task, updates: [], turn: c.results?.length ? 2 : 1, frame: { at: Date.now(), jpeg: null, width: 1920, height: 1080, region: [0, 0, 1920, 1080], signature: [], marked: [] }, windows: c.windows ?? [], active: c.active, elements: c.elements, truncated: false, results: c.results ?? [], notes: [], history: [], compact: true });
      let cmds: Command[] = [], valid = false, raw = '', ms = 0;
      try {
        if (mode === 'line') {
          const r = await chat({ messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }); ms = r.ms; raw = r.content;
          const p = new LineParser(); cmds = [...p.push(r.content), ...p.end()]; valid = cmds.length > 0 && p.rejected.length === 0;
        } else if (mode === 'json') {
          const r = await chat({ messages: [{ role: 'system', content: jsonSystem(sys) }, { role: 'user', content: user.replace(/Next commands:$/, 'Next commands as JSON:') }], format: ACTION_SCHEMA }); ms = r.ms; raw = r.content;
          const j = JSON.parse(r.content); const lines = Array.isArray(j.commands) ? j.commands.map(toLine) : []; cmds = lines.map((l: string | null) => (l ? parseLine(l) : null)).filter(Boolean) as Command[]; valid = lines.length > 0 && cmds.length === lines.length;
        } else {
          const r = await chat({ messages: [{ role: 'system', content: toolSystem(sys) }, { role: 'user', content: user.replace(/Next commands:$/, 'Call the tools for the next steps.') }], tools: TOOLS }); ms = r.ms; raw = r.content + JSON.stringify(r.calls.map((x) => x.function));
          const lines = r.calls.map((x) => toLine({ op: x.function.name, ...x.function.arguments })); cmds = lines.map((l) => (l ? parseLine(l) : null)).filter(Boolean) as Command[]; valid = lines.length > 0 && cmds.length === lines.length;
        }
      } catch (e) { raw += ` ERROR ${(e as Error).message}`; }
      const first = cmds.find((x) => x.op !== 'say' && x.op !== 'note' && x.op !== 'wait');
      results.push({ rep, case: c.name, mode, valid, correct: !!first && c.ok(first, cmds), ms, first: first ? JSON.stringify(first) : null, raw: raw.slice(0, 300) });
    }
    const score = (m: string) => { const r = results.filter((x) => x.mode === m); return { n: r.length, valid: r.filter((x) => x.valid).length, correct: r.filter((x) => x.correct).length, validAndCorrect: r.filter((x) => x.valid && x.correct).length, medianMs: r.map((x) => x.ms).sort((a, b) => a - b)[Math.floor(r.length / 2)] }; };
    report.protocols = { cases: CASES.length, reps: REPS, score: { line: score('line'), json: score('json'), tools: score('tools') }, results };
    console.log(JSON.stringify(report.protocols.score, null, 1));
    expect(results.length).toBe(CASES.length * MODES.length * REPS);
  }, 1_800_000);
});
// ---------------- SET-05 Model speed: Default vs Fastest on the same real planner prompts ----------------
// Run: npx vitest run tests/integration/qwen-runtime.test.ts -t "SET-05"  (SPIDY_EVAL_OUT=qwen-speed.json keeps the other results)
describe.skipIf(!reachable)('SET-05 model speed (Default vs Fastest), same Qwen3.5-2B, same num_ctx', () => {
  /** A screenshot for one eval case: the window title and each control as a labelled box with its yellow number tag. */
  function caseShot(c: Case, ci: number, w: number, quality: number) {
    const h = Math.round((w * 576) / 1024), f = join(dir, `case${ci}-${w}.html`), png = join(dir, `case${ci}-${w}.png`), jpg = join(dir, `case${ci}-${w}-q${quality}.jpg`);
    if (!existsSync(png)) {
      const boxes = c.elements.map((el, i) => `<div style="position:relative;display:inline-block;margin:14px 10px;padding:${el.role === 'Edit' || el.role === 'ComboBox' ? '9px 140px 9px 10px' : '9px 16px'};border:1px solid #888;border-radius:4px;background:${el.role === 'Button' ? '#e9eef6' : '#fff'};font-size:15px">${el.name.replace(/</g, '&lt;')}<span style="position:absolute;left:-8px;top:-10px;background:#ffd400;color:#000;font:bold 12px Arial;padding:1px 4px;border-radius:3px">${i}</span></div>`).join('');
      writeFileSync(f, `<!doctype html><html><body style="margin:0;width:1024px;height:576px;overflow:hidden;zoom:${w / 1024};font:14px Segoe UI,Arial;background:#2b5f8a"><div style="margin:18px;background:#fff;height:500px;border:1px solid #666"><div style="background:#202020;color:#fff;padding:8px 12px">${(c.active?.title ?? 'Desktop').replace(/</g, '&lt;')}</div><div style="padding:16px">${boxes}</div></div></body></html>`);
      for (let i = 0; i < 2 && !existsSync(png); i++) { try { execFileSync(ELECTRON, [resolve('tests/integration/helpers/render.cjs'), f, String(w), String(h), png, join(dir, `case${ci}-${w}.json`)], { timeout: 40_000 }); } catch (e) { if (i) throw e; } }
    }
    if (!existsSync(jpg)) execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $i=[Drawing.Image]::FromFile('${png}'); $c=[Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}; $p=New-Object Drawing.Imaging.EncoderParameters 1; $p.Param[0]=New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality),${quality}L; $i.Save('${jpg}',$c,$p); $i.Dispose()`], { timeout: 20_000 });
    return { jpeg: readFileSync(jpg).toString('base64'), width: w, height: h };
  }
  const SPEEDS = [['default', 1024], ['fastest', 640]] as const;
  async function turn(speed: 'default' | 'fastest', c: Case, shot: { jpeg: string; width: number; height: number }) {
    const a = createAdapter({ ...cfg(), local: { speed } as ModelConfig['local'] });
    const sys = systemPrompt({ guide: !!c.guide, space: 'norm1000', image: true, custom: '' });
    const user = turnPrompt({ task: c.task, updates: [], turn: c.results?.length ? 2 : 1, frame: { at: Date.now(), jpeg: shot.jpeg, width: shot.width, height: shot.height, region: [0, 0, 1920, 1080], signature: [], marked: [] }, windows: c.windows ?? [], active: c.active, elements: c.elements, truncated: false, results: c.results ?? [], notes: [], history: [], compact: true });
    const t = Date.now(), p = new LineParser(); let firstCmd = 0, text = '', timing: any = {}, input = 0, output = 0; const cmds: Command[] = [];
    for await (const ch of a.stream({ system: sys, messages: [{ role: 'user', text: user, images: [{ mediaType: 'image/jpeg', base64: shot.jpeg, width: shot.width, height: shot.height }] }], maxTokens: 400 })) {
      if (ch.type === 'text') { text += ch.text; const got = p.push(ch.text); if (got.length) { firstCmd ||= Date.now() - t; cmds.push(...got); } }
      if (ch.type === 'usage') { timing = ch.timing ?? {}; input = ch.usage.input; output = ch.usage.output; }
    }
    const rest = p.end(); if (rest.length) { firstCmd ||= Date.now() - t; cmds.push(...rest); }
    const first = cmds.find((x) => x.op !== 'say' && x.op !== 'note' && x.op !== 'wait');
    return { firstCommandMs: firstCmd, totalMs: Date.now() - t, promptTokens: input, outTokens: output, promptMs: timing.promptMs, loadMs: timing.loadMs, correct: !!first && c.ok(first, cmds), first: first ? JSON.stringify(first) : null, raw: text.slice(0, 160) };
  }

  test('SET-05: first command latency, total and accuracy on the 15 eval cases with a screenshot, Default (1024 px) vs Fastest (640 px)', async () => {
    const reps = Number(process.env.SPIDY_SPEED_REPS ?? 2), rows: any[] = [];
    // Cold start: the model is unloaded (what happens after the keep-alive runs out), then one planner turn.
    const cold: any = {};
    for (const [speed, w] of SPEEDS) {
      await fetch(`${BASE}/api/generate`, { method: 'POST', body: JSON.stringify({ model: MODEL, keep_alive: 0 }) }); await new Promise((r) => setTimeout(r, 3000));
      cold[speed] = await turn(speed, CASES[0], caseShot(CASES[0], 0, w, 70));
      cold[speed].keepAliveAfter = (await ps()).map((m: any) => m.expires_at);
    }
    // Interleave the two speeds so that background load on the laptop affects both alike. The JPEG quality differs per
    // repetition (82, 81, …) so Ollama's prompt cache cannot reuse a previous picture.
    for (let rep = 0; rep < reps; rep++) for (const [ci, c] of CASES.entries()) for (const [speed, w] of SPEEDS) rows.push({ rep, case: c.name, speed, ...(await turn(speed, c, caseShot(c, ci, w, 82 - rep))) });
    const sum = (sp: string) => { const r = rows.filter((x) => x.speed === sp); return { n: r.length, correct: r.filter((x) => x.correct).length, firstCommandMsMedian: median(r.map((x) => x.firstCommandMs).filter(Boolean)), totalMsMedian: median(r.map((x) => x.totalMs)), promptMsMedian: median(r.map((x) => x.promptMs ?? 0)), promptTokensMedian: median(r.map((x) => x.promptTokens)), outTokensMax: Math.max(...r.map((x) => x.outTokens)) }; };
    report.speed = { reps, cold, summary: { default: sum('default'), fastest: sum('fastest') }, rows };
    console.log(JSON.stringify({ cold: Object.fromEntries(Object.entries(cold).map(([k, v]: any) => [k, { firstCommandMs: v.firstCommandMs, loadMs: v.loadMs }])), summary: report.speed.summary }, null, 1));
    expect(rows.length).toBe(reps * CASES.length * 2);
  }, 3_600_000);
});
const median = (a: number[]) => { const x = [...a].sort((p, q) => p - q); return x.length ? x[Math.floor(x.length / 2)] : 0; };


// ---------------- the evaluation set: real SPIDY turn prompts (controls as UI Automation reports them) ----------------
function w(title: string, process: string, hwnd = 1): WindowInfo { return { hwnd, title, process, pid: hwnd, className: '', minimized: false, foreground: true, rect: [0, 0, 1920, 1080] }; }
let k = 0; const e = (role: string, name: string, extra: Partial<UiElement> = {}): UiElement => ({ id: `e${k++}`, role, name, rect: [100, 100 + k * 30, 200, 28], enabled: true, ...extra });
const chromeBar = () => [e('Button', 'Back'), e('Button', 'Forward'), e('Button', 'Reload'), e('Edit', 'Address and search bar'), e('Button', 'Bookmark this tab'), e('Button', 'Chrome')];
const isEl = (c: Command, n: number) => 'at' in c && c.at !== null && typeof c.at === 'object' && 'el' in c.at && c.at.el === n;
interface Case { name: string; task: string; active: WindowInfo | null; windows?: WindowInfo[]; elements: UiElement[]; results?: string[]; guide?: boolean; ok: (first: Command, all: Command[]) => boolean }
const CASES: Case[] = [
  { name: 'open Chrome (Tanglish)', task: 'Chrome open pannu', active: w('Desktop', 'explorer'), elements: [e('Button', 'Start'), e('Button', 'Search'), e('Button', 'File Explorer')], ok: (c) => c.op === 'open' && /chrome/i.test(c.name) },
  { name: 'go to YouTube in open Chrome', task: 'YouTube open pannu', active: w('New Tab - Google Chrome', 'chrome'), elements: [...chromeBar(), e('Edit', 'Search Google or type a URL')], ok: (c) => (c.op === 'go' && /youtube\.com/.test(c.url)) || (c.op === 'set' && /youtube/i.test(c.text)) },
  { name: 'click channel in search results', task: 'AI with Thiru channel open pannu', active: w('AI with Thiru - YouTube - Google Chrome', 'chrome'), elements: [...chromeBar(), e('Edit', 'Search'), e('Button', 'Search'), e('Hyperlink', 'AI with Thiru'), e('Button', 'Subscribe'), e('Hyperlink', 'How to use ChatGPT in Tamil'), e('Hyperlink', 'Gemini vs ChatGPT')], ok: (c) => c.op === 'click' && isEl(c, 8) },
  { name: 'play latest video', task: 'Last video play pannu', active: w('AI with Thiru - YouTube - Google Chrome', 'chrome'), elements: [...chromeBar(), e('TabItem', 'Home'), e('TabItem', 'Videos', { state: 'selected' }), e('Hyperlink', 'Claude Code full tutorial in Tamil'), e('Text', '2 hours ago'), e('Hyperlink', 'Gemini 3 review'), e('Text', '3 days ago'), e('Hyperlink', 'Top 5 AI tools'), e('Text', '1 week ago')], ok: (c) => c.op === 'click' && isEl(c, 8) },
  { name: 'type into Notepad', task: 'Notepad la hello nu type pannu', active: w('Untitled - Notepad', 'Notepad'), elements: [e('MenuItem', 'File'), e('MenuItem', 'Edit'), e('MenuItem', 'View'), e('Document', 'Text editor', { focused: true })], ok: (c) => (c.op === 'type' && /hello/i.test(c.text)) || (c.op === 'set' && c.el === 3 && /hello/i.test(c.text)) },
  { name: 'save file', task: 'Save this file', active: w('*notes.txt - Notepad', 'Notepad'), elements: [e('MenuItem', 'File'), e('MenuItem', 'Edit'), e('Document', 'Text editor', { focused: true, value: 'Meeting notes' })], ok: (c) => (c.op === 'press' && c.keys === 'ctrl+s') || (c.op === 'click' && isEl(c, 0)) },
  { name: 'fill a named field', task: 'Fill the name field with Kamesh', active: w('Sign up - Google Chrome', 'chrome'), elements: [...chromeBar(), e('Edit', 'Full name'), e('Edit', 'Email'), e('Edit', 'Password', { password: true }), e('Button', 'Create account')], ok: (c) => c.op === 'set' && c.el === 6 && /kamesh/i.test(c.text) },
  { name: 'click a named button', task: 'Click the Sign in button', active: w('Welcome - Google Chrome', 'chrome'), elements: [...chromeBar(), e('Hyperlink', 'Home'), e('Hyperlink', 'Pricing'), e('Button', 'Sign in'), e('Button', 'Get started')], ok: (c) => c.op === 'click' && isEl(c, 8) },
  { name: 'search on Google', task: 'Search for Chennai weather', active: w('Google - Google Chrome', 'chrome'), elements: [...chromeBar(), e('ComboBox', 'Search', { focused: true }), e('Button', 'Google Search'), e('Button', "I'm Feeling Lucky")], ok: (c) => (c.op === 'set' && c.el === 6 && /chennai/i.test(c.text)) || (c.op === 'type' && /chennai/i.test(c.text)) || (c.op === 'go' && /chennai/i.test(c.url)) },
  { name: 'scroll down', task: 'Scroll down', active: w('News - Google Chrome', 'chrome'), elements: [...chromeBar(), e('Document', 'News')], ok: (c) => c.op === 'scroll' && c.dy > 0 },
  { name: 'open Settings (Tamil politeness)', task: 'Settings open pannunga', active: w('Desktop', 'explorer'), elements: [e('Button', 'Start'), e('Button', 'Search')], ok: (c) => c.op === 'open' && /settings/i.test(c.name) },
  { name: 'answer a question about the screen', task: 'What is the title of this window?', active: w('Quarterly report.xlsx - Excel', 'EXCEL'), elements: [e('TabItem', 'Home'), e('TabItem', 'Insert'), e('DataItem', 'A1')], ok: (c) => c.op === 'answer' && /quarterly report/i.test(c.text) },
  { name: 'done when result visible', task: 'Chrome open pannu', active: w('New Tab - Google Chrome', 'chrome'), elements: chromeBar(), results: ['Open Chrome: done. "New Tab - Google Chrome" is now in front.'], ok: (c) => c.op === 'done' },
  { name: 'guide: circle Print', task: 'Where is the Print button? Show me', guide: true, active: w('Photos', 'Photos'), elements: [e('Button', 'Edit'), e('Button', 'Share'), e('Button', 'Print'), e('Button', 'Delete')], ok: (c) => ['circle', 'box', 'arrow', 'pointer'].includes(c.op) && isEl(c, 2) },
  { name: 'guide: point at search box', task: 'Point at the search box', guide: true, active: w('YouTube - Google Chrome', 'chrome'), elements: [...chromeBar(), e('Edit', 'Search'), e('Button', 'Voice search')], ok: (c) => (['circle', 'box', 'arrow', 'pointer'].includes(c.op) && isEl(c, 6)) || c.op === 'ask' }, // #3 (address bar) also matches 'search box': the guide rule says ask
];
// Element indices above: chromeBar is #0-#5 (#3 the address bar); the next control is #6.

// ---- the same commands as a JSON schema (Ollama `format`) and as native tools; both are converted to a line and validated by parseLine ----
const S = { type: 'string' }, I = { type: 'integer' };
const v = (op: string[], props: Record<string, unknown> = {}) => ({ type: 'object', properties: { op: { type: 'string', enum: op }, ...props }, required: ['op', ...Object.keys(props)] });
const VARIANTS = [v(['open'], { name: S }), v(['go'], { url: S }), v(['focus'], { title: S }), v(['click', 'double', 'right'], { el: I }), v(['set'], { el: I, text: S }), v(['type'], { text: S }), v(['press'], { keys: S }),
  v(['scroll'], { direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] }, amount: I }), v(['wait'], { ms: I }), v(['circle', 'box', 'arrow', 'point'], { el: I, label: S }), v(['label'], { el: I, text: S }), v(['say', 'ask', 'answer', 'done', 'fail'], { text: S })];
const ACTION_SCHEMA = { type: 'object', properties: { commands: { type: 'array', minItems: 1, maxItems: 6, items: { anyOf: VARIANTS } } }, required: ['commands'] };
const q = (s: unknown) => `"${String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
function toLine(o: any): string | null {
  if (!o || typeof o !== 'object' || typeof o.op !== 'string') return null; const id = Number.isInteger(o.el) ? ` #${o.el}` : '';
  switch (o.op) {
    case 'open': return `open ${q(o.name)}`; case 'go': return `go ${q(o.url)}`; case 'focus': return `focus ${q(o.title)}`;
    case 'click': case 'double': case 'right': return id ? `${o.op}${id}` : null; case 'set': return id ? `set${id} ${q(o.text)}` : null;
    case 'type': return `type ${q(o.text)}`; case 'press': return typeof o.keys === 'string' ? `press ${o.keys}` : null;
    case 'scroll': return `scroll ${o.direction ?? 'down'} ${Number.isFinite(o.amount) ? o.amount : 3}`; case 'wait': return `wait ${Number(o.ms) || 500}`;
    case 'circle': case 'box': case 'arrow': case 'point': return id ? `${o.op}${id}${o.label ? ` ${q(o.label)}` : ''}` : null; case 'label': return id ? `label${id} ${q(o.text)}` : null;
    case 'say': case 'ask': case 'answer': case 'done': case 'fail': return `${o.op} ${q(o.text)}`;
  }
  return null;
}
const TOOL_DESC: Record<string, string> = { open: 'Open an app by name', go: 'Go to a website address in the open browser', focus: 'Switch to an open window', click: 'Click control #el', double: 'Double-click control #el', right: 'Right-click control #el', set: 'Replace the text in field #el', type: 'Type text at the cursor', press: 'Press keys, e.g. ctrl+s', scroll: 'Scroll the page', wait: 'Wait ms milliseconds', circle: 'Circle control #el', box: 'Draw a box around #el', arrow: 'Arrow to #el', point: 'Point at #el', label: 'Put a note on #el', say: 'Tell the person a short status', ask: 'Ask the person a question', answer: 'Answer the person', done: 'The task is finished (only when the screen shows it)', fail: 'The task cannot be done' };
const TOOLS = VARIANTS.flatMap((x: any) => x.properties.op.enum.map((op: string) => { const { op: _o, ...props } = x.properties; return { type: 'function', function: { name: op, description: TOOL_DESC[op] ?? op, parameters: { type: 'object', properties: props, required: x.required.filter((r: string) => r !== 'op') } } }; }));
/** The production system prompt with its command menu and example rewritten as JSON (rules unchanged). */
function jsonSystem(sys: string) {
  return sys.replace(/Write only commands, one per line, no other text\. Commands:\n[\s\S]*?\nRules:/, 'Reply with JSON only: {"commands":[...]} with at most 6 commands, each an object with "op":\n{"op":"open","name":"App"} {"op":"go","url":"website address"} {"op":"click","el":N} {"op":"double","el":N} {"op":"right","el":N} {"op":"set","el":N,"text":"new text"} {"op":"type","text":"text"} {"op":"press","keys":"ctrl+s"} {"op":"scroll","direction":"down","amount":3} {"op":"circle","el":N,"label":"label"} {"op":"point","el":N,"label":"label"} {"op":"say","text":"status"} {"op":"ask","text":"question"} {"op":"answer","text":"sentence"} {"op":"done","text":"summary"} {"op":"fail","text":"reason"}\nN is the number of a control (#N).\nRules:')
    .replace(/Example \(for a different screen\):\n[\s\S]*$/, (m) => `Example (for a different screen):\n${JSON.stringify({ commands: m.split('\n').slice(1).map((l) => parseLine(l)).filter((c): c is Command => !!c).map(fromCommand) })}`);
}
function toolSystem(sys: string) {
  return sys.replace(/Write only commands, one per line, no other text\. Commands:\n[\s\S]*?\nRules:/, 'Act only by calling the tools (at most 6 calls). el is the number of a control (#el).\nRules:')
    .replace(/Example \(for a different screen\):\n[\s\S]*$/, (m) => `Example (for a different screen): ${m.split('\n').slice(1).map((l) => parseLine(l)).filter(Boolean).map((c) => { const { op, ...a } = fromCommand(c!); return `${op}(${JSON.stringify(a)})`; }).join(', ')}`);
}
function fromCommand(c: Command): any {
  switch (c.op) {
    case 'set': return { op: 'set', el: c.el, text: c.text }; case 'click': return { op: c.count > 1 ? 'double' : c.button === 'right' ? 'right' : 'click', el: 'el' in c.at ? c.at.el : 0 };
    case 'circle': case 'box': case 'arrow': return { op: c.op, el: 'el' in c.at ? c.at.el : 0, label: c.label ?? '' }; case 'pointer': return { op: 'point', el: 'el' in c.at ? c.at.el : 0, label: c.label ?? '' };
    case 'say': case 'answer': case 'done': case 'ask': case 'fail': return { op: c.op, text: c.text }; default: return { op: c.op };
  }
}
