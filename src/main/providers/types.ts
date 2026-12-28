import type { Capabilities, ModelConfig } from '../../shared/types';
/** A picture for the model. width/height (px), when known, let the adapter count its tokens exactly instead of estimating. */
/**
 * Image tokens Qwen3.5-2B uses for one picture: 16 px patches merged 2x2, one token per 32x32 px. Measured through Ollama on
 * this laptop: 1024x576 -> 597 prompt tokens, 768x432 -> 357, 640x360 -> 241, 512x288 -> 165 (each with a ~20-token question).
 */
export const qwenImageTokens = (w: number, h: number) => Math.ceil(Math.max(1, w) / 32) * Math.ceil(Math.max(1, h) / 32) + 2;
export interface ImagePart { mediaType: 'image/jpeg' | 'image/png'; base64: string; width?: number; height?: number }
export interface ToolDef { name: string; description: string; schema: Record<string, unknown> }
export interface ToolCall { id: string; name: string; args: Record<string, unknown>; raw?: unknown }
export type ChatMessage =
  | { role: 'user'; text: string; images?: ImagePart[] }
  | { role: 'assistant'; text: string; calls?: ToolCall[]; raw?: unknown }
  | { role: 'tool'; callId: string; name: string; text: string; error?: boolean };
export interface ChatRequest { system: string; messages: ChatMessage[]; tools?: ToolDef[]; maxTokens?: number; signal?: AbortSignal; schema?: Record<string, unknown>;
  /** Override the sampling temperature (e.g. 0 for the deterministic clause rewrite). Other sampling stays as measured. */
  temperature?: number;
  /** Fixed sampling seed for one request (repeatable runs of the same input); absent = Ollama's random seed. */
  seed?: number }
export interface Usage { input: number; output: number; costUsd: number | null }
export interface Timing { loadMs?: number; promptMs?: number; evalMs?: number; totalMs?: number }
export type ChatChunk = { type: 'text'; text: string } | { type: 'call'; call: ToolCall } | { type: 'usage'; usage: Usage; timing?: Timing } | { type: 'raw'; raw: unknown };
export interface Adapter {
  config: ModelConfig;
  stream(req: ChatRequest): AsyncGenerator<ChatChunk>;
  listModels(signal?: AbortSignal): Promise<string[]>;
  capabilities(signal?: AbortSignal): Promise<Capabilities>;
}
export type ErrorCode = 'auth' | 'rate_limit' | 'not_found' | 'bad_request' | 'timeout' | 'network' | 'server' | 'refused' | 'cancelled' | 'truncated' | 'resources';
export class ProviderError extends Error {
  constructor(public code: ErrorCode, message: string, public retryAfterMs = 0, public status = 0) { super(message); }
  get retryable() { return this.code === 'rate_limit' || this.code === 'server' || this.code === 'network' || this.code === 'timeout'; }
}
