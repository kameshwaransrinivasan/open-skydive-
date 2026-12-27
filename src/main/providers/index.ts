import type { ModelConfig } from '../../shared/types';
import { OllamaAdapter } from './ollama';
import { ProviderError, type Adapter, type ChatChunk, type ChatRequest } from './types';
export * from './types';

/**
 * SPIDY COMPUTER has exactly one runtime model: Qwen3.5-2B (Qwen/Qwen3.5-2B), served by Ollama on this computer as
 * `qwen3.5:2b` (default quantization q4_K_M). There is no other provider, no cloud route and no fallback model.
 */
export const QWEN_TAG = 'qwen3.5:2b-q4_K_M';
export const QWEN_LABEL = 'Qwen3.5-2B';
/** Ollama tags of Qwen3.5-2B: `qwen3.5:2b` and its quantizations (`qwen3.5:2b-q4_K_M`, `qwen3.5:2b-q8_0`, …). Nothing else. */
// `-cloud` tags run on Ollama's servers, not on this computer, so they are refused.
export const isQwen35_2b = (model: string) => /^qwen3\.5:2b(?:-[\w.]+)?$/i.test(model.trim()) && !/cloud/i.test(model);
export const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
export const isLocalUrl = (url: string) => { try { const u = new URL(url); return u.protocol === 'http:' && LOCAL_HOSTS.includes(u.hostname); } catch { return false; } };

/** Refuses anything that is not Qwen3.5-2B on a local Ollama server. Screens never leave this computer. */
export function assertQwen(config: ModelConfig) {
  if (config.kind !== 'ollama') throw new ProviderError('bad_request', `SPIDY COMPUTER runs only ${QWEN_LABEL} through Ollama on this computer.`);
  if (!isQwen35_2b(config.model)) throw new ProviderError('bad_request', `"${config.model}" is not ${QWEN_LABEL}. SPIDY COMPUTER uses ${QWEN_LABEL} only (Ollama tag ${QWEN_TAG}).`);
  if (config.baseUrl && !isLocalUrl(config.baseUrl)) throw new ProviderError('bad_request', 'The Ollama address must be on this computer (http://127.0.0.1 or http://localhost). Screens are never sent to another machine.');
}

export function createAdapter(config: ModelConfig): Adapter { assertQwen(config); return new OllamaAdapter(config); }

/** Retries transient failures, but only while nothing has been emitted: replaying half a plan could repeat an action. */
export async function* withRetry(adapter: Adapter, req: ChatRequest, onRetry: (why: string, ms: number) => void = () => {}, attempts = 2): AsyncGenerator<ChatChunk> {
  for (let i = 1; ; i++) {
    let emitted = false;
    try { for await (const c of adapter.stream(req)) { emitted = true; yield c; } return; } catch (e) {
      if (!(e instanceof ProviderError) || !e.retryable || emitted || i >= attempts || req.signal?.aborted) throw e;
      const ms = Math.min(10_000, e.retryAfterMs || 600 * 2 ** (i - 1)); onRetry(e.message, ms);
      await new Promise<void>((ok) => { const t = setTimeout(ok, ms); req.signal?.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true }); });
      if (req.signal?.aborted) throw new ProviderError('cancelled', 'Cancelled.');
    }
  }
}
export async function complete(adapter: Adapter, req: ChatRequest) { let text = ''; for await (const c of withRetry(adapter, req)) if (c.type === 'text') text += c.text; return text; }

/**
 * Coordinates Qwen3.5-2B answers in when it gives raw positions. Qwen's vision models since Qwen3-VL answer on a relative
 * 0–1000 grid; docs/MODEL_COMPATIBILITY_REPORT.md records the measurement on this computer. SPIDY prefers numbered controls
 * (#N, drawn as tags on the picture), so raw coordinates are only a last resort for clicks and are never used for drawings.
 */
export const coordSpace = (c: ModelConfig): 'pixels' | 'norm1000' => (c.coords !== 'auto' ? c.coords : 'norm1000');
