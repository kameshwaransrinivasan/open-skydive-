import type { Capabilities, ModelConfig } from '../../shared/types';
import { request, sse } from './http';
import { ProviderError, type Adapter, type ChatRequest } from './types';

// Gemini accepts a subset of JSON Schema in function declarations.
const trim = (s: any): any => { if (Array.isArray(s)) return s.map(trim); if (!s || typeof s !== 'object') return s; const o: any = {}; for (const [k, v] of Object.entries(s)) if (['type', 'properties', 'required', 'items', 'enum', 'description', 'anyOf', 'minimum', 'maximum', 'minItems', 'maxItems'].includes(k)) o[k] = k === 'properties' ? Object.fromEntries(Object.entries(v as object).map(([n, x]) => [n, trim(x)])) : trim(v); return o; };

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
    const body = { systemInstruction: { parts: [{ text: req.system }] }, contents, generationConfig: { maxOutputTokens: req.maxTokens ?? 8000 }, ...(req.tools?.length ? { tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: trim(t.schema) })) }] } : {}) };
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
  async listModels(signal?: AbortSignal) { const r = await request(`${this.base}/models?pageSize=1000`, { headers: this.headers, signal }, 15_000); try { return ((await r.res.json()).models ?? []).filter((m: any) => m.supportedGenerationMethods?.includes('generateContent')).map((m: any) => String(m.name).replace('models/', '')); } finally { r.end(); } }
  async capabilities(signal?: AbortSignal): Promise<Capabilities> {
    const r = await request(this.path, { headers: this.headers, signal }, 15_000);
    try { const m = await r.res.json(); const live = !!m.supportedGenerationMethods?.includes('bidiGenerateContent'); return { text: true, streaming: true, tools: 'unknown', structured: 'unknown', images: 'unknown', audioInput: 'unknown', realtimeAudio: live, realtimeVideo: live, note: live ? 'This model offers the Live API, but Slipstream does not use it yet: the screen is sent as sampled frames.' : 'The screen is sent as sampled frames.' }; } finally { r.end(); }
  }
  async transcribe(wav: Uint8Array, model: string, language: string, signal?: AbortSignal) {
    const r = await request(`${this.base}/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: this.headers, signal, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/wav', data: Buffer.from(wav).toString('base64') } }, { text: `Transcribe this ${language || ''} speech word for word. Reply with the transcript only. Reply with nothing if there is no speech.` }] }] }) }, 30_000);
    try { return ((await r.res.json()).candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('').trim(); } finally { r.end(); }
  }
}
