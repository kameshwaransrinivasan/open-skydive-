import type { Capabilities, ModelConfig, ModelInfo } from '../../shared/types';
import { request, sse } from './http';
import { ProviderError, type Adapter, type ChatRequest } from './types';

// Gemini accepts a subset of JSON Schema in function declarations.
const trim = (s: any): any => { if (Array.isArray(s)) return s.map(trim); if (!s || typeof s !== 'object') return s; const o: any = {}; for (const [k, v] of Object.entries(s)) if (['type', 'properties', 'required', 'items', 'enum', 'description', 'anyOf', 'minimum', 'maximum', 'minItems', 'maxItems'].includes(k)) o[k] = k === 'properties' ? Object.fromEntries(Object.entries(v as object).map(([n, x]) => [n, trim(x)])) : trim(v); return o; };

/**
 * Model speed (Settings → Model speed). "Fastest" asks for the least thinking the model family allows: Gemini 3 takes a
 * thinking level, Gemini 2.5 Flash / Flash-Lite a zero budget, 2.5 Pro a minimum of 128. Other models are left alone.
 */
export function speedConfig(model: string, speed?: 'default' | 'fastest'): Record<string, unknown> {
  if (speed !== 'fastest') return {}; const m = model.toLowerCase();
  if (/gemini-3/.test(m)) return { thinkingConfig: { thinkingLevel: 'low' } };
  if (/gemini-2\.5-pro/.test(m)) return { thinkingConfig: { thinkingBudget: 128 } };
  if (/gemini-2\.5-flash/.test(m)) return { thinkingConfig: { thinkingBudget: 0 } };
  return {};
}

/** A models.list / models.get entry in our terms. `chat` = usable as SPIDY's planner (generateContent); `live` = Live API. */
export function describe(m: any): ModelInfo {
  const methods: string[] = m.supportedGenerationMethods ?? [];
  return { id: String(m.name ?? '').replace(/^models\//, ''), name: m.displayName, description: m.description, inputTokens: m.inputTokenLimit, outputTokens: m.outputTokenLimit, methods, chat: methods.includes('generateContent'), live: methods.includes('bidiGenerateContent'), thinking: typeof m.thinking === 'boolean' ? m.thinking : undefined };
}

export class GeminiAdapter implements Adapter {
  private base: string;
  constructor(readonly config: ModelConfig, private key: string) { this.base = (config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, ''); }
  private get headers() { return { 'content-type': 'application/json', 'x-goog-api-key': this.key }; } // header, so the key never appears in a URL
  private get path() { return `${this.base}/models/${encodeURIComponent(this.config.model.replace(/^models\//, ''))}`; }

  async *stream(req: ChatRequest) {
    const contents: any[] = [];
    for (const m of req.messages) {
      if (m.role === 'user') contents.push({ role: 'user', parts: [...(m.images ?? []).map((i) => ({ inlineData: { mimeType: i.mediaType, data: i.base64 } })), { text: m.text }] });
      else if (m.role === 'assistant') contents.push({ role: 'model', parts: (m.raw as any[]) ?? [{ text: m.text }, ...(m.calls ?? []).map((c) => ({ functionCall: { name: c.name, args: c.args } }))] });
      else { const part = { functionResponse: { name: m.name, response: m.error ? { error: m.text } : { result: m.text } } }; const last = contents.at(-1); if (last?.role === 'user' && last.parts[0]?.functionResponse) last.parts.push(part); else contents.push({ role: 'user', parts: [part] }); }
    }
    const body = { systemInstruction: { parts: [{ text: req.system }] }, contents, generationConfig: { maxOutputTokens: req.maxTokens ?? 8000, ...speedConfig(this.config.model, req.speed), ...(req.schema ? { responseMimeType: 'application/json', responseSchema: trim(req.schema) } : {}) }, ...(req.tools?.length ? { tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: trim(t.schema) })) }] } : {}) };
    const r = await request(`${this.path}:streamGenerateContent?alt=sse`, { method: 'POST', headers: this.headers, body: JSON.stringify(body), signal: req.signal });
    const raw: any[] = []; let n = 0, usage: any = null, finish = '';
    for await (const j of sse(r, req.signal)) {
      if (j.promptFeedback?.blockReason) throw new ProviderError('refused', `Gemini declined this request (${j.promptFeedback.blockReason}).`);
      const c = j.candidates?.[0]; if (c?.finishReason) finish = c.finishReason; if (j.usageMetadata) usage = j.usageMetadata;
      for (const p of c?.content?.parts ?? []) { raw.push(p); if (p.text && !p.thought) yield { type: 'text' as const, text: p.text as string }; if (p.functionCall) yield { type: 'call' as const, call: { id: `g${n++}`, name: p.functionCall.name, args: p.functionCall.args ?? {} } }; }
    }
    if (usage) yield { type: 'usage' as const, usage: { input: usage.promptTokenCount ?? 0, output: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0), costUsd: null } };
    if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(finish)) throw new ProviderError('refused', 'Gemini declined this request.');
    yield { type: 'raw' as const, raw };
  }
  /** All models this key can use, every page, with the methods and limits Google reports. No model is chosen here. */
  async describeModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const out: ModelInfo[] = []; let page = '';
    for (let i = 0; i < 20; i++) {
      const r = await request(`${this.base}/models?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, { headers: this.headers, signal }, 15_000);
      let j: any; try { j = await r.res.json(); } finally { r.end(); }
      for (const m of j.models ?? []) out.push(describe(m)); page = j.nextPageToken ?? ''; if (!page) break;
    }
    return out;
  }
  async listModels(signal?: AbortSignal) { return (await this.describeModels(signal)).filter((m) => m.chat).map((m) => m.id); }
  async capabilities(signal?: AbortSignal): Promise<Capabilities> {
    // models.get reports methods and limits only; images and tools are then checked for real by Test, never assumed.
    const r = await request(this.path, { headers: this.headers, signal }, 15_000);
    try {
      const m = await r.res.json(), methods: string[] = m.supportedGenerationMethods ?? [], live = methods.includes('bidiGenerateContent');
      return { text: methods.includes('generateContent') || live, streaming: methods.includes('generateContent') ? 'unknown' : false, tools: 'unknown', structured: 'unknown', images: 'unknown', audioInput: 'unknown', realtimeAudio: live, realtimeVideo: live,
        note: `${m.inputTokenLimit ? `Input limit ${m.inputTokenLimit.toLocaleString()} tokens. ` : ''}${m.thinking ? 'Thinking model. ' : ''}${live ? 'Google lists the Live API for this model (use Check Live API to try it); ' : ''}SPIDY COMPUTER plans with sampled screen pictures through generateContent.` };
    } finally { r.end(); }
  }

}
