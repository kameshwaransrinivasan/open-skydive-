import Anthropic from '@anthropic-ai/sdk';
import type { Capabilities, ModelConfig } from '../../shared/types';
import { ProviderError, type Adapter, type ChatRequest, type ToolCall } from './types';

// First-party list prices, USD per million tokens, as published 2026-12-10. Models not listed show tokens only.
const PRICES: Record<string, [number, number]> = { 'claude-fable-5-2': [8, 40], 'claude-opus-5-6': [4, 20], 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-6': [2, 10], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5], 'claude-haiku-4-5': [1, 5] };

export class AnthropicAdapter implements Adapter {
  private client: Anthropic; private effortOk = true;
  constructor(readonly config: ModelConfig, key: string) { this.client = new Anthropic({ apiKey: key, authToken: null, baseURL: config.baseUrl || undefined, maxRetries: 0, timeout: 120_000 }); }

  async *stream(req: ChatRequest) {
    const messages: Anthropic.MessageParam[] = [];
    for (const m of req.messages) {
      if (m.role === 'user') messages.push({ role: 'user', content: [...(m.images ?? []).map((i): Anthropic.ImageBlockParam => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.base64 } })), { type: 'text', text: m.text }] });
      // Raw content keeps thinking blocks intact, which the API needs when a tool loop continues.
      else if (m.role === 'assistant') messages.push({ role: 'assistant', content: (m.raw as Anthropic.ContentBlockParam[]) ?? [{ type: 'text', text: m.text || '…' }] });
      else {
        const part: Anthropic.ToolResultBlockParam = { type: 'tool_result', tool_use_id: m.callId, content: m.text, is_error: m.error };
        const last = messages.at(-1); if (last?.role === 'user' && Array.isArray(last.content) && last.content[0]?.type === 'tool_result') last.content.push(part); else messages.push({ role: 'user', content: [part] });
      }
    }
    const tools = req.tools?.map((t): Anthropic.Tool => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Tool.InputSchema }));
    for (;;) {
      let any = false;
      try {
        const s = this.client.messages.stream({ model: this.config.model, max_tokens: req.maxTokens ?? 16000, system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }], messages, ...(tools?.length ? { tools } : {}), ...(this.effortOk ? { output_config: { effort: req.effort ?? 'low' } } : {}) }, { signal: req.signal });
        for await (const e of s) if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') { any = true; yield { type: 'text' as const, text: e.delta.text }; }
        const f = await s.finalMessage(), u = f.usage, p = PRICES[f.model] ?? PRICES[this.config.model];
        const cached = u.cache_read_input_tokens ?? 0, wrote = u.cache_creation_input_tokens ?? 0;
        yield { type: 'usage' as const, usage: { input: u.input_tokens + cached + wrote, output: u.output_tokens, costUsd: p && !this.config.baseUrl ? ((u.input_tokens + wrote * 1.25 + cached * 0.1) * p[0] + u.output_tokens * p[1]) / 1e6 : null } };
        if (f.stop_reason === 'refusal') throw new ProviderError('refused', 'The model declined this request.');
        if (f.stop_reason === 'max_tokens' && tools?.length) throw new ProviderError('truncated', 'The answer was cut off by the output limit.');
        yield { type: 'raw' as const, raw: f.content };
        if (f.stop_reason === 'tool_use') for (const b of f.content) if (b.type === 'tool_use') yield { type: 'call' as const, call: { id: b.id, name: b.name, args: b.input as ToolCall['args'] } };
        return;
      } catch (e) {
        if (!any && this.effortOk && e instanceof Anthropic.BadRequestError && /effort|output_config/i.test(e.message)) { this.effortOk = false; continue; } // older models have no effort control
        throw convert(e, req.signal);
      }
    }
  }
  async listModels(signal?: AbortSignal) { try { const out: string[] = []; for await (const m of this.client.models.list({}, { signal })) out.push(m.id); return out; } catch (e) { throw convert(e, signal); } }
  async capabilities(signal?: AbortSignal): Promise<Capabilities> {
    try {
      const m = await this.client.models.retrieve(this.config.model, {}, { signal }), c = (m as any).capabilities;
      const has = (k: string): boolean | 'unknown' => (typeof c?.[k]?.supported === 'boolean' ? c[k].supported : 'unknown');
      return { text: true, streaming: true, tools: true, structured: has('structured_outputs'), images: has('image_input'), audioInput: false, realtimeAudio: false, realtimeVideo: false, note: 'Reported by the Claude Models API. The screen is sent as sampled frames.' };
    } catch (e) { throw convert(e, signal); }
  }
}
function convert(e: unknown, signal?: AbortSignal): Error {
  if (e instanceof ProviderError) return e;
  if (signal?.aborted || e instanceof Anthropic.APIUserAbortError) return new ProviderError('cancelled', 'Cancelled.');
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new ProviderError('auth', 'Anthropic rejected the API key.', 0, e.status);
  if (e instanceof Anthropic.NotFoundError) return new ProviderError('not_found', 'Anthropic does not know that model.', 0, 404);
  if (e instanceof Anthropic.RateLimitError) return new ProviderError('rate_limit', 'Rate limit reached.', (Number(e.headers?.get('retry-after')) || 0) * 1000, 429);
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError('timeout', 'Anthropic took too long to answer.');
  if (e instanceof Anthropic.APIConnectionError) return new ProviderError('network', 'Could not reach Anthropic.');
  if (e instanceof Anthropic.APIError) return new ProviderError((e.status ?? 500) >= 500 ? 'server' : 'bad_request', e.message.slice(0, 400), 0, e.status ?? 0);
  return e as Error;
}
