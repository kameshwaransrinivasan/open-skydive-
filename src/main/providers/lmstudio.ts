import type { Capabilities, ModelConfig } from '../../shared/types';
import { parseArgs, request, sse } from './http';
import { ProviderError, type Adapter, type ChatRequest } from './types';

/**
 * LM Studio's local server on this computer (OpenAI-compatible /v1 endpoints plus its own /api/v0 model list, which
 * reports whether a model is loaded, its type and whether it takes images). No API key; nothing leaves the computer.
 */
export class LmStudioAdapter implements Adapter {
  readonly base: string; private root: string;
  constructor(readonly config: ModelConfig) {
    this.base = (config.baseUrl || 'http://127.0.0.1:1234/v1').replace(/\/+$/, ''); if (!/\/v1$/.test(this.base)) this.base += '/v1'; this.root = this.base.replace(/\/v1$/, '');
    const u = new URL(this.base); if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) throw new ProviderError('bad_request', 'LM Studio must run on this computer (localhost). Cloud models go through Gemini only.');
  }
  private headers(json = true): Record<string, string> { return json ? { 'content-type': 'application/json' } : {}; }

  async *stream(req: ChatRequest) {
    const messages: any[] = [{ role: 'system', content: req.system }];
    for (const m of req.messages) {
      if (m.role === 'user') messages.push({ role: 'user', content: m.images?.length ? [...m.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mediaType};base64,${i.base64}` } })), { type: 'text', text: m.text }] : m.text });
      else if (m.role === 'assistant') messages.push({ role: 'assistant', content: m.text || null, ...(m.calls?.length ? { tool_calls: m.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) });
      else messages.push({ role: 'tool', tool_call_id: m.callId, content: m.text });
    }
    const body = { model: this.config.model, messages, stream: true, stream_options: { include_usage: true }, max_tokens: req.maxTokens ?? 2000, temperature: 0.1,
      ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}) };
    const r = await request(`${this.base}/chat/completions`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal: req.signal });
    const calls = new Map<number, { id: string; name: string; args: string }>(); let finish = '';
    for await (const j of sse(r, req.signal)) {
      const c = j.choices?.[0]; if (c?.finish_reason) finish = c.finish_reason;
      if (c?.delta?.content) yield { type: 'text' as const, text: c.delta.content as string };
      if (c?.delta?.refusal) throw new ProviderError('refused', String(c.delta.refusal));
      for (const t of c?.delta?.tool_calls ?? []) { const x = calls.get(t.index) ?? { id: '', name: '', args: '' }; x.id ||= t.id ?? ''; x.name ||= t.function?.name ?? ''; x.args += t.function?.arguments ?? ''; calls.set(t.index, x); }
      if (j.usage) yield { type: 'usage' as const, usage: { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0, costUsd: 0 } };
    }
    if (finish === 'content_filter') throw new ProviderError('refused', 'The provider declined this request.');
    if (finish === 'length' && calls.size) throw new ProviderError('truncated', 'The answer was cut off by the output limit.');
    for (const [i, c] of calls) yield { type: 'call' as const, call: { id: c.id || `call_${i}`, name: c.name, args: parseArgs(c.args) } };
  }
  async listModels(signal?: AbortSignal) { const r = await request(`${this.base}/models`, { headers: this.headers(false), signal }, 15_000); try { return ((await r.res.json()).data ?? []).map((m: any) => String(m.id)).sort(); } finally { r.end(); } }

  /** LM Studio's REST API (/api/v0/models) reports type, load state and vision; tools are checked for real by Test. */
  private async info(signal?: AbortSignal): Promise<any[] | null> { try { const r = await request(`${this.root}/api/v0/models`, { signal }, 10_000); try { return (await r.res.json()).data ?? null; } finally { r.end(); } } catch { return null; } }
  async capabilities(signal?: AbortSignal): Promise<Capabilities> {
    const base: Capabilities = { text: true, streaming: true, tools: 'unknown', structured: 'unknown', images: 'unknown', audioInput: false, realtimeAudio: false, realtimeVideo: false };
    const m = (await this.info(signal))?.find((x: any) => x.id === this.config.model);
    if (!m) return { ...base, note: 'LM Studio did not describe this model; Test checks image input and tools for real. Runs on this computer.' };
    return { ...base, images: m.type === 'vlm' || (Array.isArray(m.capabilities) && m.capabilities.includes('vision')), tools: Array.isArray(m.capabilities) ? m.capabilities.includes('tool_use') : 'unknown', note: `Reported by LM Studio (${m.state ?? 'state unknown'}${m.quantization ? `, ${m.quantization}` : ''}). Runs on this computer. The screen is sent as sampled frames.` };
  }
  /** Frees the model's memory (LM Studio unloads it when asked through its CLI or after its idle TTL). */
  async loaded(signal?: AbortSignal): Promise<string[]> { return ((await this.info(signal)) ?? []).filter((m: any) => m.state === 'loaded').map((m: any) => String(m.id)); }
}
