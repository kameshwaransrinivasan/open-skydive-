import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, freemem, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createAdapter, type ChatChunk } from '../../src/main/providers';
import { drawFrame, gradeFrame, randomTruth, type FrameTruth } from '../../src/main/providers/live-frame';
import { status, unloadModel } from '../../src/main/providers/ollama';
import { SpidyStt, SpidyWakeWord } from '../../src/main/spidy/voice';
import type { ModelConfig } from '../../src/shared/types';

// Qwen3-VL 2B Instruct on the REAL local Ollama (http://127.0.0.1:11434), on this laptop. No mock anywhere: every answer
// is the model's, every image is a real picture made for this run (random contents, nothing from the screen), and the
// grade is checked against what was drawn. Resource figures are sampled while each request runs: available RAM (Windows),
// VRAM and GPU load (nvidia-smi), whole-system CPU (Node), Ollama's own timings. Results: test-results/qwen3-vl-local.json.
// The speech parts use the real Parakeet and wake-word engines on saved recordings (no microphone is opened).
const BASE = process.env.SPIDY_OLLAMA_URL ?? 'http://127.0.0.1:11434', MODEL = 'qwen3-vl:2b-instruct';
const LIMITS = { num_ctx: Number(process.env.SPIDY_QWEN_CTX ?? 4096), num_predict: 512 };
const out = resolve('test-results'); mkdirSync(out, { recursive: true }); const work = mkdtempSync(join(tmpdir(), 'spidy-qwen-'));
const report: Record<string, any> = { at: new Date().toISOString(), endpoint: BASE, model: MODEL, limits: LIMITS, vision: [], errors: [] };
const cfg: ModelConfig = { id: 'qwen-test', label: 'Qwen3-VL 2B', kind: 'ollama', model: MODEL, baseUrl: BASE, hasKey: false, coords: 'auto', local: { contextTokens: LIMITS.num_ctx, maxOutput: 512, keepAliveMin: 2 } };
let up = false; const ELECTRON = resolve('node_modules/electron/dist/electron.exe');
const STT = { sttRoot: 'C:\\SPIDY-STT', wakeRoot: 'C:\\SPIDY-WakeWord', sidecars: resolve('sidecars') }, REC = join(STT.sttRoot, 'dataset', 'audio', 'live_tests', 'SPIDY_LIVE_20261215_210123.wav');

// ---------- measurement
const nvsmi = () => new Promise<{ used: number; util: number } | null>((ok) => execFile('nvidia-smi', ['--query-gpu=memory.used,utilization.gpu', '--format=csv,noheader,nounits'], { timeout: 3000, windowsHide: true }, (e, o) => ok(e ? null : { used: +o.split(',')[0], util: +o.split(',')[1] })));
const cpuTimes = () => cpus().reduce((a, c) => ({ idle: a.idle + c.times.idle, all: a.all + Object.values(c.times).reduce((x, y) => x + y, 0) }), { idle: 0, all: 0 });
/** Samples the machine every 400 ms while `f` runs. */
async function measure<T>(f: () => Promise<T>) {
  const ram: number[] = [], vram: number[] = [], util: number[] = [], c0 = cpuTimes(), t0 = Date.now(); let on = true;
  const loop = (async () => { while (on) { ram.push(Math.round(freemem() / 1048576)); const g = await nvsmi(); if (g) { vram.push(g.used); util.push(g.util); } await new Promise((r) => setTimeout(r, 400)); } })();
  try { const value = await f(); return { value, m: stats() }; } finally { on = false; await loop; }
  function stats() { const c1 = cpuTimes(); return { ms: Date.now() - t0, ramAvailMinMB: Math.min(...ram), ramAvailStartMB: ram[0], vramPeakMB: vram.length ? Math.max(...vram) : null, gpuUtilPeak: util.length ? Math.max(...util) : null, cpuAvgPct: Math.round((100 * (1 - (c1.idle - c0.idle) / (c1.all - c0.all)))) }; }
}
const procs = (names: string[]) => { try { const o = execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process -Name ${names.map((x) => `'${x}'`).join(',')} -ErrorAction SilentlyContinue | Select-Object Name,@{n='MB';e={[int]($_.WorkingSet64/1MB)}} | ConvertTo-Json -Compress`], { encoding: 'utf8' }).trim(); const j = o ? JSON.parse(o) : []; return (Array.isArray(j) ? j : [j]).reduce((a: Record<string, number>, p: any) => ({ ...a, [p.Name]: (a[p.Name] ?? 0) + p.MB }), {}); } catch { return {}; } };

// ---------- the real model, straight through Ollama's API (with Ollama's own timings)
interface Answer { text: string; chunks: number; firstMs?: number; totalMs: number; loadMs: number; promptTokens: number; promptMs: number; outTokens: number; outMs: number; toolCalls: any[] }
async function chat(messages: any[], extra: Record<string, unknown> = {}): Promise<Answer> {
  const t0 = Date.now(), r = await fetch(`${BASE}/api/chat`, { method: 'POST', body: JSON.stringify({ model: MODEL, messages, stream: true, keep_alive: '2m', options: { ...LIMITS, temperature: 0 }, ...extra }) });
  if (!r.ok) throw new Error(`Ollama ${r.status}: ${await r.text()}`);
  const a: Answer = { text: '', chunks: 0, totalMs: 0, loadMs: 0, promptTokens: 0, promptMs: 0, outTokens: 0, outMs: 0, toolCalls: [] }; let buf = '';
  for await (const part of r.body as any) { buf += Buffer.from(part).toString(); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (!l.trim()) continue; const j = JSON.parse(l); if (j.error) throw new Error(`Ollama: ${j.error}`);
    if (j.message?.content) { a.firstMs ??= Date.now() - t0; a.chunks++; a.text += j.message.content; } if (j.message?.tool_calls) a.toolCalls.push(...j.message.tool_calls);
    if (j.done) Object.assign(a, { loadMs: Math.round((j.load_duration ?? 0) / 1e6), promptTokens: j.prompt_eval_count ?? 0, promptMs: Math.round((j.prompt_eval_duration ?? 0) / 1e6), outTokens: j.eval_count ?? 0, outMs: Math.round((j.eval_duration ?? 0) / 1e6) }); } }
  a.totalMs = Date.now() - t0; a.text = a.text.trim(); return a;
}

// ---------- generated pictures
let n = 0;
const jpegFrame = (t: FrameTruth) => { const f = drawFrame(t), i = join(work, `f${++n}.bgra`), o = join(work, `f${n}.jpg`); writeFileSync(i, f.bgra); execFileSync(ELECTRON, [resolve('tests/integration/helpers/jpeg.cjs'), i, String(f.width), String(f.height), o]); return readFileSync(o).toString('base64'); };
const render = (html: string, w = 1280, h = 720) => { const i = join(work, `s${++n}.html`), png = join(work, `s${n}.png`), js = join(work, `s${n}.json`); writeFileSync(i, `<!doctype html><meta charset="utf-8"><body style="margin:0;font-family:Segoe UI,Arial;background:#fff">${html}</body>`); execFileSync(ELECTRON, [resolve('tests/integration/helpers/render.cjs'), i, String(w), String(h), png, js]); return { b64: readFileSync(png).toString('base64'), ...(JSON.parse(readFileSync(js, 'utf8')) as { rects: Record<string, { x: number; y: number; w: number; h: number }>; size: { width: number; height: number } }) }; };
const pick = <T,>(a: T[], k = 1) => [...a].sort(() => Math.random() - 0.5).slice(0, k);
const has = (text: string, w: string) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);
/** A point answer, read as pixels or as Qwen's 0–1000 scale; right if either lands inside the element (8 px margin). */
function pointIn(text: string, r: { x: number; y: number; w: number; h: number }, size: { width: number; height: number }) {
  const nums = (text.match(/-?\d+(\.\d+)?/g) ?? []).map(Number); if (nums.length < 2) return { ok: false, read: 'no coordinates' };
  let [x, y] = nums; if (nums.length >= 4) { x = (nums[0] + nums[2]) / 2; y = (nums[1] + nums[3]) / 2; } // a box: use its centre
  const inside = (px: number, py: number) => px >= r.x - 8 && px <= r.x + r.w + 8 && py >= r.y - 8 && py <= r.y + r.h + 8;
  if (inside(x, y)) return { ok: true, read: `pixels (${x}, ${y})` }; const nx = (x / 1000) * size.width, ny = (y / 1000) * size.height;
  return inside(nx, ny) ? { ok: true, read: `0–1000 scale (${x}, ${y}) = pixels (${Math.round(nx)}, ${Math.round(ny)})` } : { ok: false, read: `(${x}, ${y}) is outside ${JSON.stringify(r)} both as pixels and as 0–1000` };
}
async function vision(name: string, image: string, question: string, grade: (a: string) => { ok: boolean; why: string }) {
  try { const { value: a, m } = await measure(() => chat([{ role: 'user', content: question, images: [image] }], { options: { ...LIMITS, num_predict: 200, temperature: 0 } })); const g = grade(a.text);
    report.vision.push({ name, question, answer: a.text, pass: g.ok, why: g.why, timing: { firstMs: a.firstMs, totalMs: a.totalMs, loadMs: a.loadMs, imagePromptTokens: a.promptTokens, promptMs: a.promptMs, outTokens: a.outTokens, tokPerS: a.outMs ? +(a.outTokens / (a.outMs / 1000)).toFixed(1) : null }, machine: m });
    console.log(`[${g.ok ? 'PASS' : 'FAIL'}] ${name}: ${a.text.replace(/\s+/g, ' ').slice(0, 160)} — ${g.why}`); return g.ok;
  } catch (e) { report.vision.push({ name, question, error: (e as Error).message }); report.errors.push(`${name}: ${(e as Error).message}`); console.log(`[ERROR] ${name}: ${(e as Error).message}`); return false; }
}

beforeAll(async () => {
  const st = await status(cfg); report.server = st; up = st.running && st.downloaded;
  try { report.ollamaVersion = execFileSync(join(process.env.LOCALAPPDATA!, 'Programs', 'Ollama', 'ollama.exe'), ['--version'], { encoding: 'utf8' }).trim(); } catch (e) { report.ollamaVersion = `not found: ${(e as Error).message.slice(0, 80)}`; }
  if (up) { const show = await (await fetch(`${BASE}/api/show`, { method: 'POST', body: JSON.stringify({ model: MODEL }) })).json(); report.modelInfo = { details: show.details, capabilities: show.capabilities, contextLength: Object.entries(show.model_info ?? {}).find(([k]) => k.endsWith('.context_length'))?.[1] }; }
  else console.log(`SKIPPED: ${st.running ? `${MODEL} is not downloaded` : st.error}`);
}, 30_000);
afterAll(() => { writeFileSync(join(out, 'qwen3-vl-local.json'), JSON.stringify(report, null, 2)); });

test('cold load and text: the model loads from disk and answers; load time and where it runs (GPU/CPU) are recorded', async (c) => {
  if (!up) return c.skip(); await unloadModel(BASE, MODEL); await new Promise((r) => setTimeout(r, 2000));
  const base = { ramAvailMB: Math.round(freemem() / 1048576), ramTotalMB: Math.round(totalmem() / 1048576), gpu: await nvsmi() };
  const w = pick(['lantern', 'pebble', 'walrus', 'copper', 'meadow'])[0];
  const { value: a, m } = await measure(() => chat([{ role: 'user', content: `Reply with only the word ${w}.` }]));
  const st = await status(cfg); report.coldLoad = { before: base, answer: a.text, loadMs: a.loadMs, firstMs: a.firstMs, totalMs: a.totalMs, machine: m, loaded: { bytes: st.loadedBytes, vramBytes: st.vramBytes, gpuPercent: st.gpuPercent, context: st.contextLength }, processes: procs(['ollama', 'ollama app']) };
  console.log('cold load', report.coldLoad); expect(has(a.text, w)).toBe(true);
}, 300_000);

test('through SPIDY\'s own Ollama adapter: text, streaming and tool calling', async (c) => {
  if (!up) return c.skip(); const a = createAdapter(cfg, null), got: ChatChunk[] = [], t0 = Date.now(); let first = 0;
  for await (const ch of a.stream({ system: 'You are concise.', messages: [{ role: 'user', text: 'Count from one to twenty in words, separated by commas.' }] })) { if (!first && ch.type === 'text') first = Date.now() - t0; got.push(ch); }
  const text = got.filter((x) => x.type === 'text').map((x: any) => x.text).join(''); report.adapterText = { text, chunks: got.filter((x) => x.type === 'text').length, firstMs: first, totalMs: Date.now() - t0 };
  const tools: ChatChunk[] = []; const code = { name: 'lookup_code', description: 'Returns the secret code word for a colour.', schema: { type: 'object', properties: { colour: { type: 'string' } }, required: ['colour'] } };
  for await (const ch of a.stream({ system: 'Use tools when they help.', messages: [{ role: 'user', text: 'What is the secret code word for the colour green? Use the lookup_code tool.' }], tools: [code] })) tools.push(ch);
  const call = tools.find((x) => x.type === 'call') as any; report.toolCalling = call ? { called: call.call.name, args: call.call.args } : { called: null, text: tools.filter((x) => x.type === 'text').map((x: any) => x.text).join('') };
  const caps = await a.capabilities(); report.reportedCapabilities = caps; console.log('adapter', report.adapterText, report.toolCalling, caps);
  expect.soft(report.adapterText.chunks).toBeGreaterThan(3); expect.soft(text.toLowerCase()).toContain('twenty'); expect.soft(call?.call.name).toBe('lookup_code'); expect.soft(caps.images).toBe(true);
}, 300_000);

test('vision: ten checks on real, randomly generated pictures (graded against what was drawn)', async (c) => {
  if (!up) return c.skip();
  const f = randomTruth(), img = jpegFrame(f), g = (a: string) => gradeFrame(a, f);
  await vision('1 object recognition', img, 'What shape is drawn on the left? Answer with one word.', (a) => ({ ok: g(a).shape, why: `drawn: ${f.shape}` }));
  await vision('2 colour recognition', img, 'What colour is the shape on the left? Answer with one word.', (a) => ({ ok: g(a).colour, why: `drawn: ${f.colour}` }));
  await vision('3 image description', img, 'Describe this image in one sentence: the shape, its colour and the number.', (a) => ({ ok: g(a).ok, why: `drawn: ${f.colour} ${f.shape}, ${f.number}; shape ${g(a).shape ? 'ok' : 'wrong'}, colour ${g(a).colour ? 'ok' : 'wrong'}, number ${g(a).number ? 'ok' : 'wrong'}` }));
  const word = pick(['HARBOUR', 'VELVET', 'GLACIER', 'SAFFRON', 'COMPASS', 'ORCHID'])[0], code = String(1000 + Math.floor(Math.random() * 9000));
  const t = render(`<div style="padding:120px 100px"><div style="font-size:72px;font-weight:700">${word}</div><div style="font-size:48px;margin-top:30px">Order ${code}</div></div>`);
  await vision('4 text recognition', t.b64, 'Read all the text in this image exactly.', (a) => ({ ok: has(a, word) && a.replace(/\D/g, ' ').includes(code), why: `written: ${word} / Order ${code}` }));
  const title = pick(['Invoice Editor', 'Photo Organizer', 'Recipe Book', 'Budget Planner'])[0], menus = ['File', ...pick(['Edit', 'View', 'Insert', 'Format', 'Tools'], 3), 'Help'], [b1, b2] = pick(['Save', 'Cancel', 'Apply', 'Export', 'Print', 'Close'], 2);
  const app = render(`<div style="position:absolute;inset:40px;border:1px solid #888;box-shadow:0 4px 16px #0003"><div style="background:#2b579a;color:#fff;padding:8px 14px;font-size:18px">${title}</div>
    <div style="display:flex;gap:4px;background:#f3f3f3;border-bottom:1px solid #ccc;padding:4px 8px">${menus.map((m) => `<span data-id="menu-${m}" style="padding:4px 10px;font-size:16px">${m}</span>`).join('')}</div>
    <div style="padding:30px;font-size:16px;color:#333">Document area. Nothing has been saved yet.</div>
    <div style="position:absolute;right:20px;bottom:20px;display:flex;gap:12px">${[b1, b2].map((b) => `<button data-id="btn-${b}" style="font-size:16px;padding:8px 22px">${b}</button>`).join('')}</div></div>`);
  await vision('5 UI screenshot understanding', app.b64, 'What is the title of this application window? Answer with the title only.', (a) => ({ ok: has(a, title), why: `title: ${title}` }));
  await vision('6 button identification', app.b64, 'Which buttons are at the bottom right of the window? List their labels.', (a) => ({ ok: has(a, b1) && has(a, b2), why: `buttons: ${b1}, ${b2}` }));
  await vision('7 menu identification', app.b64, 'List the menu names in the menu bar, from left to right.', (a) => ({ ok: menus.every((m) => has(a, m)), why: `menus: ${menus.join(', ')}` }));
  const left = Math.random() < 0.5, pos = render(`<div style="position:absolute;top:300px;left:${left ? 200 : 800}px;width:160px;height:160px;background:#d22"></div><div style="position:absolute;top:300px;left:${left ? 800 : 200}px;width:160px;height:160px;background:#22d"></div>`);
  await vision('8 relative position', pos.b64, 'Is the red square to the left or to the right of the blue square? Answer with one word: left or right.', (a) => ({ ok: has(a, left ? 'left' : 'right') && !has(a, left ? 'right' : 'left'), why: `red is ${left ? 'left' : 'right'}` }));
  const on = Math.random() < 0.5, days = 2 + Math.floor(Math.random() * 12);
  const dlg = render(`<div style="margin:120px auto;width:560px;border:1px solid #999;padding:24px;font-size:18px"><div style="font-weight:700;font-size:22px;margin-bottom:20px">Backup settings</div>
    <label style="display:block;margin:14px 0"><input type="checkbox" ${on ? 'checked' : ''} style="width:22px;height:22px;vertical-align:middle"> Enable automatic backups</label>
    <div>Back up every <input value="${days}" style="width:50px;font-size:18px"> days</div></div>`);
  await vision('9 screenshot question answering', dlg.b64, 'In this dialog, is "Enable automatic backups" checked? And every how many days is the backup? Answer like: checked=yes; days=5', (a) => ({ ok: (on ? /yes|checked=\s*true|is checked/i.test(a) && !/checked=\s*no|not checked|unchecked/i.test(a) : /checked=\s*no|not checked|unchecked|checked=\s*false/i.test(a)) && new RegExp(`\\b${days}\\b`).test(a), why: `checked: ${on ? 'yes' : 'no'}, days: ${days}` }));
  const steps = pick(['Collect', 'Wash', 'Sort', 'Pack', 'Ship', 'Bill'], 3), box = (s: string) => `<div style="border:2px solid #333;padding:20px 30px;font-size:24px;border-radius:8px">${s}</div>`, arrow = '<div style="font-size:40px;padding:0 20px">→</div>';
  const dia = render(`<div style="display:flex;align-items:center;justify-content:center;height:720px">${box(steps[0])}${arrow}${box(steps[1])}${arrow}${box(steps[2])}</div>`);
  await vision('10 simple diagram understanding', dia.b64, `In this flowchart, which step comes directly after "${steps[0]}"? Answer with one word.`, (a) => ({ ok: has(a, steps[1]) && !has(a, steps[2]), why: `after ${steps[0]} comes ${steps[1]}` }));
  // Pointing (for SPIDY's "show me where"): where is the File menu, checked against its real position.
  const r = app.rects['menu-File']; await vision('pointing: where is the File menu', app.b64, `Where is the "File" menu in this ${app.size.width}x${app.size.height} screenshot? Answer with the x,y coordinates of its centre only.`, (a) => { const p = pointIn(a, r, app.size); return { ok: p.ok, why: p.read }; });
  const passed = report.vision.filter((v: any) => v.pass).length; report.visionSummary = `${passed} of ${report.vision.length}`; console.log('vision', report.visionSummary);
  expect(report.vision.filter((v: any) => v.error)).toEqual([]); // answers are graded and reported; only errors fail this test
}, 900_000);

test('resources: A Qwen alone · B Parakeet alone · C wake word + Parakeet · D Qwen + Parakeet (E needs the app; see qwen-agent)', async (c) => {
  if (!up || !existsSync(REC)) return c.skip(); const res: Record<string, unknown> = {}; report.concurrency = res; const img = jpegFrame(randomTruth()), q = [{ role: 'user', content: 'Describe this image in one sentence.', images: [img] }];
  await unloadModel(BASE, MODEL); await new Promise((r) => setTimeout(r, 2000));
  { const { value: a, m } = await measure(() => chat(q)); res.A_qwen_alone = { ...m, loadMs: a.loadMs, firstMs: a.firstMs, totalMs: a.totalMs, gpuPercent: (await status(cfg)).gpuPercent, procs: procs(['ollama']) }; }
  await unloadModel(BASE, MODEL); await new Promise((r) => setTimeout(r, 2000));
  const stt = new SpidyStt(STT), wake = new SpidyWakeWord(STT); wake.idle();
  try {
    { const { value: t, m } = await measure(async () => { await stt.load(); return stt.file(REC); }); res.B_parakeet_alone = { ...m, audioS: t.audioS, inferMs: t.inferMs, procs: procs(['python', 'pythonw']) }; }
    { const { value: [t, w], m } = await measure(() => Promise.all([stt.file(REC), wake.score(REC)])); res.C_wake_plus_parakeet = { ...m, inferMs: t.inferMs, wakePeak: w.peak, procs: procs(['python', 'pythonw']) }; }
    { const { value: [a, t], m } = await measure(() => Promise.all([chat(q), stt.file(REC)])); res.D_qwen_plus_parakeet = { ...m, qwenTotalMs: a.totalMs, qwenLoadMs: a.loadMs, sttInferMs: t.inferMs, gpuPercent: (await status(cfg)).gpuPercent, procs: procs(['ollama', 'python', 'pythonw']) }; }
  } finally { await stt.close(); await wake.stop(); }
  console.log(JSON.stringify(res, null, 1)); expect(Object.keys(res)).toHaveLength(4);
}, 900_000);
