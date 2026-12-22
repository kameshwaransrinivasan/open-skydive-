import type { Capabilities, ModelConfig } from '../../shared/types';
import { lines, request, statusError } from './http';
import type { Adapter, ChatRequest } from './types';

/** Ollama's own API: unlike its OpenAI-compatible one it reports capabilities, sets the context size and can turn thinking off. */
export class OllamaAdapter implements Adapter {
  private base: string; private caps: string[] | null = null;
  constructor(readonly config: ModelConfig) { this.base = (config.baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '').replace(/\/v1$/, ''); }
  private async show(signal?: AbortSignal): Promise<string[]> {
    if (this.caps) return this.caps;
    const r = await request(`${this.base}/api/show`, { method: 'POST', body: JSON.stringify({ model: this.config.model }), signal }, 15_000);
    try { return (this.caps = (await r.res.json()).capabilities ?? []); } finally { r.end(); }
  }
  async *stream(req: ChatRequest) {
    const caps = await this.show(req.signal);
    // Some thinking models think even when told not to; without room for it the answer itself would be cut off.
    const limit = (req.maxTokens ?? 1024) + (caps.includes('thinking') ? 1500 : 0);
    const messages: any[] = [{ role: 'system', content: req.system }];
    for (const m of req.messages) {
      if (m.role === 'user') messages.push({ role: 'user', content: m.text, ...(m.images?.length && caps.includes('vision') ? { images: m.images.map((i) => i.base64) } : {}) });
      else if (m.role === 'assistant') messages.push({ role: 'assistant', content: m.text, ...(m.calls?.length ? { tool_calls: m.calls.map((c) => ({ function: { name: c.name, arguments: c.args } })) } : {}) });
      else messages.push({ role: 'tool', content: m.text, tool_name: m.name });
    }
    // The smallest context that fits: memory for an unused one can push a model off the graphics card.
    const chars = JSON.stringify([req.messages.map((m) => m.text), req.tools ?? []]).length + req.system.length, pictures = req.messages.reduce((n, m) => n + (m.role === 'user' ? m.images?.length ?? 0 : 0), 0), need = chars / 3 + pictures * 1300 + limit;
    const body = { model: this.config.model, messages, stream: true, keep_alive: '10m', options: { num_ctx: [4096, 8192, 16384].find((n) => n >= need) ?? 32768, num_predict: limit, temperature: 0.1 }, ...(caps.includes('thinking') ? { think: false } : {}),
      ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}) };
    const r = await request(`${this.base}/api/chat`, { method: 'POST', body: JSON.stringify(body), signal: req.signal }, 180_000); // the first request loads the model
    let n = 0;
    for await (const l of lines(r, req.signal)) {
      if (!l.trim()) continue; const j = JSON.parse(l); if (j.error) throw statusError(500, JSON.stringify(j), null);
      if (j.message?.content) yield { type: 'text' as const, text: j.message.content as string };
      for (const c of j.message?.tool_calls ?? []) yield { type: 'call' as const, call: { id: `o${n++}`, name: c.function.name, args: c.function.arguments ?? {} } };
      if (j.done) yield { type: 'usage' as const, usage: { input: j.prompt_eval_count ?? 0, output: j.eval_count ?? 0, costUsd: 0 } };
    }
  }
  async listModels(signal?: AbortSignal) { const r = await request(`${this.base}/api/tags`, { signal }, 10_000); try { return ((await r.res.json()).models ?? []).map((m: any) => String(m.name)); } finally { r.end(); } }
  async capabilities(signal?: AbortSignal): Promise<Capabilities> { const c = await this.show(signal); return { text: true, streaming: true, tools: c.includes('tools'), structured: true, images: c.includes('vision'), audioInput: c.includes('audio'), realtimeAudio: false, realtimeVideo: false, note: 'Reported by Ollama. Runs on this computer. The screen is sent as sampled frames.' }; }
}
