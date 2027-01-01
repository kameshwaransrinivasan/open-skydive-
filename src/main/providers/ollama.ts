import { execFile } from 'node:child_process';
import { freemem, totalmem } from 'node:os';
import { LOCAL_DEFAULTS, type Capabilities, type ModelConfig, type OllamaStatus } from '../../shared/types';
import { CUTS_LINE, GUARD_DEFAULTS, StreamGuard } from './guard';
import { lines, request, statusError } from './http';
import { DEFAULT_OLLAMA, localOrigin } from './local-url';
import { keepAliveFor, type ModelSpeed } from './speed';
import { ProviderError, qwenImageTokens, type Adapter, type ChatRequest } from './types';

/**
 * Ollama's own API: unlike its OpenAI-compatible one it reports capabilities, sets the context size and can turn thinking off.
 * Built for a small machine (8 GB RAM, 4 GB VRAM): a fixed context cap and output cap per model, a short keep-alive so the
 * model leaves memory when idle, one request at a time per server (one more may wait; further ones are refused), and
 * recovery from out-of-memory: unload, wait for memory to free up, then one retry at the smallest context that fits.
 */
const lanes = new Map<string, { running: boolean; waiting: (() => void)[] }>();
async function lane<T>(base: string, signal: AbortSignal | undefined, f: () => Promise<T>): Promise<T> {
  const l = lanes.get(base) ?? { running: false, waiting: [] }; lanes.set(base, l);
  if (l.running) {
    if (l.waiting.length >= 1) throw new ProviderError('refused', 'The local model is busy with another request. Try again when it finishes.');
    await new Promise<void>((ok, no) => { const go = () => { signal?.removeEventListener('abort', stop); ok(); }; const stop = () => { l.waiting = l.waiting.filter((w) => w !== go); no(new ProviderError('cancelled', 'Stopped.')); }; l.waiting.push(go); signal?.addEventListener('abort', stop, { once: true }); });
  }
  l.running = true;
  try { return await f(); } finally { l.running = false; l.waiting.shift()?.(); }
}
/** Waits up to 6 s for free RAM to rise after an unload (Windows returns it gradually). */
async function waitForMemory() { const start = freemem(); for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 500)); if (freemem() > start + 256 * 1048576) return; } }
export const OOM = /out of memory|bad_alloc|cudaMalloc failed|insufficient (system )?memory|requires more system memory|not enough memory|unable to allocate|memory layout cannot be allocated/i;
const mb = (b: number) => Math.round(b / 1048576);
/**
 * Sampling for Qwen3.5-2B in non-thinking mode. Values from the model card's recommendation for non-thinking vision work
 * (temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5), which it gives to keep the 2B model out of loops. Ollama
 * may ignore presence_penalty for this model (ollama#14493); the StreamGuard ends loops either way. Measured results:
 * docs/MODEL_COMPATIBILITY_REPORT.md.
 */
export const SAMPLING = { temperature: 0.7, top_p: 0.8, top_k: 20, presence_penalty: 1.5 };

export class OllamaAdapter implements Adapter {
  private base: string; private caps: string[] | null = null;
  constructor(readonly config: ModelConfig) { this.base = baseOf(config); }
  get limits() { return { ...LOCAL_DEFAULTS, ...this.config.local }; }
  /** SET-05: Default or Fastest (providers/speed.ts), from `config.local.speed`. */
  get speed(): ModelSpeed { return this.config.local?.speed === 'fastest' ? 'fastest' : 'default'; }
  private async show(signal?: AbortSignal): Promise<string[]> {
    if (this.caps) return this.caps;
    const r = await request(`${this.base}/api/show`, { method: 'POST', body: JSON.stringify({ model: this.config.model }), signal }, 15_000);
    try { return (this.caps = (await r.res.json()).capabilities ?? []); } finally { r.end(); }
  }
  async *stream(req: ChatRequest) {
    const caps = await this.show(req.signal), lim = this.limits;
    // Thinking is always off (`think: false`): answers are bounded, and thinking text could otherwise carry commands.
    const limit = Math.min(req.maxTokens ?? lim.maxOutput, lim.maxOutput);
    const messages: any[] = [{ role: 'system', content: req.system }];
    for (const m of req.messages) {
      if (m.role === 'user') messages.push({ role: 'user', content: m.text, ...(m.images?.length && caps.includes('vision') ? { images: m.images.map((i) => i.base64) } : {}) });
      else if (m.role === 'assistant') messages.push({ role: 'assistant', content: m.text, ...(m.calls?.length ? { tool_calls: m.calls.map((c) => ({ function: { name: c.name, arguments: c.args } })) } : {}) });
      else messages.push({ role: 'tool', content: m.text, tool_name: m.name });
    }
    // Estimated need: text at ~3 characters a token, each picture ~1150 tokens (an upper estimate; the measured figure for
    // Qwen3.5-2B is in docs/MODEL_COMPATIBILITY_REPORT.md), plus the answer. The cap is the person's
    // setting; a request that cannot fit is refused with the numbers rather than silently cut (Ollama drops the start of
    // an over-long prompt, which would lose the instructions).
    // A picture whose size is given counts exactly (qwenImageTokens); one without a size counts the old upper estimate.
    const chars = JSON.stringify([req.messages.map((m) => m.text), req.tools ?? []]).length + req.system.length, pictures = req.messages.reduce((n, m) => n + (m.role === 'user' ? (m.images ?? []).reduce((t, i) => t + (i.width && i.height ? qwenImageTokens(i.width, i.height) + 8 : 1150), 0) : 0), 0), need = Math.ceil(chars / 3 + pictures + limit);
    if (need > lim.contextTokens) throw new ProviderError('bad_request', `This request needs about ${need} tokens, but this local model is limited to ${lim.contextTokens} (Settings › Models › context). Raise the limit if memory allows (on a 4 GB graphics card, above 4096 part of the model runs on the processor and is slower), or turn off Send pictures.`);
    // One fixed context size: Ollama reloads the model whenever num_ctx changes (measured ~11.6 s each time with Qwen3.5-2B),
    // and 8192 fits 100% on the 4 GB GPU, so every request uses the configured size.
    const ctxFor = (cap: number) => cap;
    const body = (ctx: number) => JSON.stringify({ model: this.config.model, messages, stream: true, keep_alive: `${keepAliveFor(this.speed, lim.keepAliveMin)}m`, options: { num_ctx: ctx, num_predict: limit, ...SAMPLING, ...(req.temperature !== undefined ? { temperature: req.temperature } : {}), ...(req.seed !== undefined ? { seed: req.seed } : {}) }, think: false,
      // Structured output (Ollama `format` with a JSON schema): only when a request asks for it; planning requests do not.
      ...(req.schema ? { format: req.schema } : {}),
      ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}) });
    const self = this;
    async function* once(ctx: number) {
      // The guard's own controller ends the request the moment a loop is seen, so the GPU stops generating at once.
      const loop = new AbortController(), signal = req.signal ? AbortSignal.any([req.signal, loop.signal]) : loop.signal;
      // The first request loads the model. Measured: a cold load with ~0.7 GB RAM free took 4 min 20 s, so allow 7 minutes.
      const r = await request(`${self.base}/api/chat`, { method: 'POST', body: body(ctx), signal }, 420_000);
      let n = 0, seen = false, tail = ''; const guard = new StreamGuard(GUARD_DEFAULTS);
      // Text is passed on up to its last line break; the unfinished line waits for its end. When the reply is cut off
      // mid-line (the guard's text limits, or Ollama's num_predict cap) that line is dropped, never parsed: `click #12`
      // cut after `click #1` would be a valid but wrong command. Commands run per line, so holding the tail costs nothing.
      const lineful = (t: string) => { const s = tail + t, i = s.lastIndexOf('\n'); tail = s.slice(i + 1); return s.slice(0, i + 1); };
      try {
        for await (const l of lines(r, signal)) {
          if (!l.trim()) continue; let j: any; try { j = JSON.parse(l); } catch { throw new ProviderError('server', `Ollama sent a line that is not JSON: ${l.slice(0, 120)}`); } if (j.error) throw statusError(500, JSON.stringify(j), null);
          // `message.thinking` is never read: thinking text must not reach the command parser.
          if (j.message?.content) { const t = guard.push(j.message.content as string); if (t.trim()) seen = true; const done = lineful(t); if (done) yield { type: 'text' as const, text: done }; }
          if (guard.stopped) {
            if (!CUTS_LINE.has(guard.stopped) && tail) yield { type: 'text' as const, text: tail }; // repeat / stray </think>: the line before it is whole
            yield { type: 'raw' as const, raw: { guard: guard.stopped, ...(CUTS_LINE.has(guard.stopped) && tail ? { dropped: tail.slice(0, 200) } : {}) } }; loop.abort(); return;
          }
          for (const c of j.message?.tool_calls ?? []) { seen = true; yield { type: 'call' as const, call: { id: `o${n++}`, name: c.function.name, args: typeof c.function?.arguments === 'object' && c.function.arguments ? c.function.arguments : {} } }; }
          if (j.done) {
            const t = guard.end(); if (t.trim()) seen = true; const rest = tail + t; tail = '';
            // Ollama's output cap (num_predict) ended the reply mid-way: its last line is unfinished and must not be parsed.
            if (j.done_reason === 'length') { const i = rest.lastIndexOf('\n'); if (i >= 0) yield { type: 'text' as const, text: rest.slice(0, i + 1) }; yield { type: 'raw' as const, raw: { guard: 'truncated', ...(rest.slice(i + 1).trim() ? { dropped: rest.slice(i + 1).slice(0, 200) } : {}) } }; }
            else if (rest) yield { type: 'text' as const, text: rest };
            // Nothing visible at all (an empty reply, or only thinking text): the caller tells the model, it is never a plan.
            if (!seen) yield { type: 'raw' as const, raw: { empty: true, droppedThinking: guard.dropped } };
            yield { type: 'usage' as const, usage: { input: j.prompt_eval_count ?? 0, output: j.eval_count ?? 0, costUsd: 0 }, timing: { loadMs: ns(j.load_duration), promptMs: ns(j.prompt_eval_duration), evalMs: ns(j.eval_duration), totalMs: ns(j.total_duration) } };
          }
        }
      } catch (e) { if (loop.signal.aborted && !req.signal?.aborted) return; throw e; }
    }
    // One request at a time on this server. Chunks are buffered per attempt only until the first arrives, so a retry never repeats output.
    const out: any[] = []; let done = false, fail: unknown = null, wake: (() => void) | null = null;
    const run = lane(this.base, req.signal, async () => {
      let ctx = ctxFor(lim.contextTokens), started = false;
      for (let attempt = 0; ; attempt++) {
        try { for await (const c of once(ctx)) { started = true; out.push(c); wake?.(); } return; }
        catch (e) {
          const msg = (e as Error).message ?? '';
          if (started || !OOM.test(msg) || attempt > 0) throw OOM.test(msg) ? self.memoryError(msg) : e;
          // Out of memory before any output: free this model's memory (Ollama may have kept a stale copy or a larger context),
          // wait for the memory to come back, then try once more at the smallest context that fits this request.
          await unloadModel(self.base, self.config.model).catch(() => {}); await waitForMemory(); ctx = ctxFor(lim.contextTokens);
        }
      }
    }).then(() => { done = true; wake?.(); }, (e) => { fail = e; done = true; wake?.(); });
    for (;;) {
      if (out.length) { yield out.shift(); continue; }
      if (done) { await run; if (fail) throw fail; return; }
      await new Promise<void>((r) => (wake = r)); wake = null;
    }
  }
  private memoryError(detail: string) {
    return new ProviderError('resources', `The local model ran out of memory (${detail.replace(/^.*?"error":"?|"?\}$/g, '').slice(0, 160)}). Available RAM now: ${mb(freemem())} of ${mb(totalmem())} MB. Close other programs, lower the context in Settings › Models, or choose another model.`);
  }
  async listModels(signal?: AbortSignal) { const r = await request(`${this.base}/api/tags`, { signal }, 10_000); try { return ((await r.res.json()).models ?? []).map((m: any) => String(m.name)); } finally { r.end(); } }
  async capabilities(signal?: AbortSignal): Promise<Capabilities> { const c = await this.show(signal); return { text: true, streaming: true, tools: c.includes('tools'), structured: true, images: c.includes('vision'), audioInput: c.includes('audio'), realtimeAudio: false, realtimeVideo: false, note: 'Reported by Ollama. Runs on this computer. The screen is sent as sampled frames (pictures), never as video.' }; }
}

const ns = (v: unknown) => (typeof v === 'number' ? Math.round(v / 1e6) : undefined);
/** Every request goes to the canonical local origin; a non-local address is refused here too, not only in assertQwen. */
function baseOf(c: ModelConfig): string {
  const o = localOrigin(c.baseUrl || DEFAULT_OLLAMA);
  if (!o) throw new ProviderError('bad_request', 'The Ollama address must be on this computer (http://127.0.0.1 or http://localhost). Screens are never sent to another machine.');
  return o;
}
const getJson = async (url: string, init: RequestInit & { signal?: AbortSignal } = {}, ms = 8000) => { const r = await request(url, init, ms); try { return await r.res.json(); } finally { r.end(); } };
/** Asks Ollama to drop a model from memory now (keep_alive 0). The download stays on disk. */
export async function unloadModel(base: string, model: string) { await getJson(`${base}/api/generate`, { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }) }, 20_000); }
export const unload = (c: ModelConfig) => unloadModel(baseOf(c), c.model);

function gpu(): Promise<OllamaStatus['system']['gpu']> {
  return new Promise((ok) => execFile('nvidia-smi', ['--query-gpu=name,memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'], { timeout: 4000, windowsHide: true }, (e, out) => {
    if (e) return ok(undefined); const [name, used, total, util] = out.trim().split('\n')[0].split(',').map((x) => x.trim()); ok({ name, vramUsedMB: +used, vramTotalMB: +total, utilization: +util });
  }));
}
/** Connection, download, memory and GPU state of one Ollama model, from Ollama's /api/version, /api/tags and /api/ps. */
export async function status(c: ModelConfig): Promise<OllamaStatus> {
  const base = baseOf(c), system = { ramAvailableMB: mb(freemem()), ramTotalMB: mb(totalmem()), gpu: await gpu() };
  const s: OllamaStatus = { running: false, base, model: c.model, downloaded: false, loaded: false, others: [], system };
  try { s.version = (await getJson(`${base}/api/version`, {}, 3000)).version; s.running = true; }
  catch (e) { s.error = e instanceof ProviderError && e.code === 'network' ? `Local model server is not running (${base}).` : (e as Error).message; return s; }
  const same = (n: string) => n === c.model || n === `${c.model}:latest`;
  const tag = ((await getJson(`${base}/api/tags`)).models ?? []).find((m: any) => same(m.name));
  if (tag) { s.downloaded = true; s.sizeBytes = tag.size; s.quantization = tag.details?.quantization_level; s.parameters = tag.details?.parameter_size; s.family = tag.details?.family; }
  for (const m of (await getJson(`${base}/api/ps`)).models ?? []) {
    if (!same(m.name)) { s.others.push(m.name); continue; }
    s.loaded = true; s.loadedBytes = m.size; s.vramBytes = m.size_vram; s.gpuPercent = m.size ? Math.round((100 * m.size_vram) / m.size) : 0; s.expiresAt = m.expires_at; s.contextLength = m.context_length;
  }
  return s;
}
/** Downloads the model through Ollama (/api/pull), reporting progress. Ollama keeps what it already has, so a repeat costs nothing. */
export async function pull(c: ModelConfig, onProgress: (p: { status: string; completed?: number; total?: number }) => void, signal?: AbortSignal) {
  const r = await request(`${baseOf(c)}/api/pull`, { method: 'POST', body: JSON.stringify({ model: c.model, stream: true }), signal }, 3_600_000);
  for await (const l of lines(r, signal)) { if (!l.trim()) continue; const j = JSON.parse(l); if (j.error) throw new ProviderError('server', `Ollama could not download ${c.model}: ${j.error}`); onProgress(j); }
}
