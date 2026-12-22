import type { Capabilities, ModelConfig } from '../../shared/types';
import { parseArgs, request, sse } from './http';
import { ProviderError, type Adapter, type ChatRequest } from './types';

/** OpenAI, OpenRouter and any server speaking the OpenAI chat-completions protocol (LM Studio, vLLM, llama.cpp…). */
export class OpenAIAdapter implements Adapter {
  readonly base: string;
  constructor(readonly config: ModelConfig, private key: string) {
    const d = config.kind === 'openrouter' ? 'https://openrouter.ai/api/v1' : config.kind === 'openai' ? 'https://api.openai.com/v1' : '';
    this.base = (config.baseUrl || d).replace(/\/+$/, ''); if (!this.base) throw new ProviderError('bad_request', 'This provider needs a base URL.');
  }
  private headers(json = true): Record<string, string> { return { ...(json ? { 'content-type': 'application/json' } : {}), ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) }; }

  async *stream(req: ChatRequest) {
    const messages: any[] = [{ role: 'system', content: req.system }];
    for (const m of req.messages) {
      if (m.role === 'user') messages.push({ role: 'user', content: m.images?.length ? [...m.images.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mediaType};base64,${i.base64}` } })), { type: 'text', text: m.text }] : m.text });
      else if (m.role === 'assistant') messages.push({ role: 'assistant', content: m.text || null, ...(m.calls?.length ? { tool_calls: m.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) });
      else messages.push({ role: 'tool', tool_call_id: m.callId, content: m.text });
    }
    const limit = this.config.kind === 'openai' ? 'max_completion_tokens' : 'max_tokens';
    const body = { model: this.config.model, messages, stream: true, stream_options: { include_usage: true }, [limit]: req.maxTokens ?? 8000,
      ...(this.config.kind === 'openrouter' ? { usage: { include: true } } : {}),
      ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}) };
    const r = await request(`${this.base}/chat/completions`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body), signal: req.signal });
    const calls = new Map<number, { id: string; name: string; args: string }>(); let finish = '';
    for await (const j of sse(r, req.signal)) {
      const c = j.choices?.[0]; if (c?.finish_reason) finish = c.finish_reason;
      if (c?.delta?.content) yield { type: 'text' as const, text: c.delta.content as string };
      if (c?.delta?.refusal) throw new ProviderError('refused', String(c.delta.refusal));
      for (const t of c?.delta?.tool_calls ?? []) { const x = calls.get(t.index) ?? { id: '', name: '', args: '' }; x.id ||= t.id ?? ''; x.name ||= t.function?.name ?? ''; x.args += t.function?.arguments ?? ''; calls.set(t.index, x); }
      if (j.usage) yield { type: 'usage' as const, usage: { input: j.usage.prompt_tokens ?? 0, output: j.usage.completion_tokens ?? 0, costUsd: typeof j.usage.cost === 'number' ? j.usage.cost : null } };
    }
    if (finish === 'content_filter') throw new ProviderError('refused', 'The provider declined this request.');
    if (finish === 'length' && calls.size) throw new ProviderError('truncated', 'The answer was cut off by the output limit.');
    for (const [i, c] of calls) yield { type: 'call' as const, call: { id: c.id || `call_${i}`, name: c.name, args: parseArgs(c.args) } };
  }
  async listModels(signal?: AbortSignal) { const r = await request(`${this.base}/models`, { headers: this.headers(false), signal }, 15_000); try { return ((await r.res.json()).data ?? []).map((m: any) => String(m.id)).sort(); } finally { r.end(); } }

  async capabilities(signal?: AbortSignal): Promise<Capabilities> {
    const base: Capabilities = { text: true, streaming: true, tools: 'unknown', structured: 'unknown', images: 'unknown', audioInput: 'unknown', realtimeAudio: false, realtimeVideo: false };
    if (this.config.kind === 'openrouter') {
      const r = await request(`${this.base}/models`, { headers: this.headers(false), signal }, 15_000);
      try {
        const m = (await r.res.json()).data?.find((x: any) => x.id === this.config.model); if (!m) return { ...base, note: 'OpenRouter does not list this model.' };
        const p: string[] = m.supported_parameters ?? [], inp: string[] = m.architecture?.input_modalities ?? [];
        return { ...base, tools: p.includes('tools'), structured: p.includes('structured_outputs'), images: inp.includes('image'), audioInput: inp.includes('audio'), note: 'Reported by OpenRouter. The screen is sent as sampled frames.' };
      } finally { r.end(); }
    }
    return { ...base, note: this.config.kind === 'openai' ? 'OpenAI does not report capabilities per model; “Test” checks image input and tools for real. The screen is sent as sampled frames.' : 'This server does not report capabilities; “Test” checks them for real.' };
  }
  async transcribe(wav: Uint8Array, model: string, language: string, signal?: AbortSignal) {
    const f = new FormData(); f.append('file', new Blob([wav as BlobPart], { type: 'audio/wav' }), 'speech.wav'); f.append('model', model); if (language) f.append('language', language.slice(0, 2));
    const r = await request(`${this.base}/audio/transcriptions`, { method: 'POST', headers: this.headers(false), body: f, signal }, 30_000); try { return String((await r.res.json()).text ?? '').trim(); } finally { r.end(); }
  }
}
