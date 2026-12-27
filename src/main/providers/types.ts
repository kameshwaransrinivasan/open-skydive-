import type { Capabilities, ModelConfig, ModelInfo } from '../../shared/types';
export interface ImagePart { mediaType: 'image/jpeg' | 'image/png'; base64: string }
export interface ToolDef { name: string; description: string; schema: Record<string, unknown> }
export interface ToolCall { id: string; name: string; args: Record<string, unknown>; raw?: unknown }
export type ChatMessage =
  | { role: 'user'; text: string; images?: ImagePart[] }
  | { role: 'assistant'; text: string; calls?: ToolCall[]; raw?: unknown }
  | { role: 'tool'; callId: string; name: string; text: string; error?: boolean };
export interface ChatRequest { system: string; messages: ChatMessage[]; tools?: ToolDef[]; maxTokens?: number; signal?: AbortSignal; effort?: 'low' | 'medium'; speed?: 'default' | 'fastest'; schema?: Record<string, unknown> }
export interface Usage { input: number; output: number; costUsd: number | null }
export type ChatChunk = { type: 'text'; text: string } | { type: 'call'; call: ToolCall } | { type: 'usage'; usage: Usage } | { type: 'raw'; raw: unknown };
export interface Adapter {
  config: ModelConfig;
  stream(req: ChatRequest): AsyncGenerator<ChatChunk>;
  listModels(signal?: AbortSignal): Promise<string[]>;
  capabilities(signal?: AbortSignal): Promise<Capabilities>;
  /** Every model the provider offers, with what its own listing says about each. */
  describeModels?(signal?: AbortSignal): Promise<ModelInfo[]>;
}
export type ErrorCode = 'auth' | 'rate_limit' | 'not_found' | 'bad_request' | 'timeout' | 'network' | 'server' | 'refused' | 'cancelled' | 'truncated' | 'resources';
export class ProviderError extends Error {
  constructor(public code: ErrorCode, message: string, public retryAfterMs = 0, public status = 0) { super(message); }
  get retryable() { return this.code === 'rate_limit' || this.code === 'server' || this.code === 'network' || this.code === 'timeout'; }
}
