import type { ModelConfig, ProviderKind } from '../../shared/types';
import { GeminiAdapter } from './gemini';
import { OllamaAdapter } from './ollama';
import { LmStudioAdapter } from './lmstudio';
import { ProviderError, type Adapter, type ChatChunk, type ChatRequest } from './types';
export * from './types';
export const PROVIDERS: ProviderKind[] = ['gemini', 'ollama', 'lmstudio'];
export const isLocal = (k: ProviderKind) => k !== 'gemini';

export function createAdapter(config: ModelConfig, key: string | null): Adapter {
  // Exactly three providers: Google Gemini in the cloud, Ollama and LM Studio on this computer. Nothing else is accepted.
  if (!PROVIDERS.includes(config.kind)) throw new ProviderError('bad_request', `"${config.kind}" is not a supported provider. SPIDY COMPUTER uses Google Gemini, Ollama or LM Studio.`);
  if (!key && config.kind === 'gemini') throw new ProviderError('auth', 'Add a Gemini API key in Settings → Models.');
  // A key must never travel in the clear to another machine.
  if (config.baseUrl) { const u = new URL(config.baseUrl), local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname); if (!['http:', 'https:'].includes(u.protocol)) throw new ProviderError('bad_request', 'The base URL must start with http or https.'); if (u.protocol === 'http:' && !local && key) throw new ProviderError('bad_request', 'An API key is only sent over https, or to this computer.'); }
  switch (config.kind) {
    case 'gemini': return new GeminiAdapter(config, key!);
    case 'ollama': return new OllamaAdapter(config);
    case 'lmstudio': return new LmStudioAdapter(config);
  }
}

/** Retries transient failures, but only while nothing has been emitted: replaying half a plan could repeat an action. */
export async function* withRetry(adapter: Adapter, req: ChatRequest, onRetry: (why: string, ms: number) => void = () => {}, attempts = 3): AsyncGenerator<ChatChunk> {
  for (let i = 1; ; i++) {
    let emitted = false;
    try { for await (const c of adapter.stream(req)) { emitted = true; yield c; } return; } catch (e) {
      if (!(e instanceof ProviderError) || !e.retryable || emitted || i >= attempts || req.signal?.aborted) throw e;
      const ms = Math.min(30_000, e.retryAfterMs || 600 * 2 ** (i - 1) * (0.8 + Math.random() * 0.4)); onRetry(e.message, ms);
      await new Promise<void>((ok) => { const t = setTimeout(ok, ms); req.signal?.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true }); });
      if (req.signal?.aborted) throw new ProviderError('cancelled', 'Cancelled.');
    }
  }
}
export async function complete(adapter: Adapter, req: ChatRequest) { let text = ''; for await (const c of withRetry(adapter, req)) if (c.type === 'text') text += c.text; return text; }

/** Coordinates: some vision families answer on a 0–1000 grid whatever they are asked. */
export const coordSpace = (c: ModelConfig): 'pixels' | 'norm1000' => c.coords !== 'auto' ? c.coords : c.kind === 'gemini' || /gemini|qwen3|glm-?4\.[5-9]v|internvl/i.test(c.model) ? 'norm1000' : 'pixels';
