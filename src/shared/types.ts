export type Rect = [x: number, y: number, w: number, h: number];

export interface WindowInfo { hwnd: number; title: string; process: string; pid: number; className: string; minimized: boolean; foreground: boolean; rect: Rect }
export interface UiElement { id: string; role: string; name: string; rect: Rect; enabled: boolean; automationId?: string; focused?: boolean; password?: boolean; value?: string; state?: string }

export type ProviderKind = 'gemini' | 'ollama' | 'lmstudio';
export interface Capabilities { text: boolean; streaming: boolean | 'unknown'; streamChunks?: number; firstTokenMs?: number; tools: boolean | 'unknown'; structured: boolean | 'unknown'; images: boolean | 'unknown'; audioInput: boolean | 'unknown'; realtimeAudio: boolean; realtimeVideo: boolean; note?: string }
/** One model a provider offers, as its own listing describes it. Nothing here is assumed: absent means not reported. */
export interface ModelInfo { id: string; name?: string; description?: string; inputTokens?: number; outputTokens?: number; methods: string[]; chat: boolean; live: boolean; thinking?: boolean; vision?: boolean; tools?: boolean }
/** What a real Gemini Live API session did. Each field is measured, never taken from a listing. */
/** Gemini Live evaluation (Settings › Models › Check Live API and tests/integration/gemini-live.test.ts). Every verdict comes from a real session:
 *  pass/fail = tried and graded; not_supported = the API or the model's documentation refuses it; not_applicable = not what this kind of model
 *  does (a transcription-only model gives no assistant answers); error = the API failed while trying; not_run = never tried; info = a measurement. */
export type LiveVerdict = 'pass' | 'fail' | 'not_supported' | 'not_applicable' | 'error' | 'not_run' | 'info';
export const LIVE_CHECKS = ['session', 'audio', 'text', 'image', 'video', 'streaming', 'tools', 'interruption', 'bargeIn', 'latency', 'stability', 'errors', 'tamilText', 'tamilVoice'] as const;
export type LiveCheckName = (typeof LIVE_CHECKS)[number];
export interface LiveCheck { verdict: LiveVerdict; detail: string; reply?: string; ms?: number }
export interface LiveEvaluation { model: string; api: 'BidiGenerateContent' | 'Live Interactions'; kind: 'assistant' | 'transcription' | 'unknown'; config?: string; setupAttempts: string[]; checks: Record<LiveCheckName, LiveCheck>; latencyMs: Record<string, number>; events: Record<string, number>; startedAt: string; durationMs: number }
/** A picture the person gave with an instruction. Held in memory for the task only; never written to disk. */
export interface Attachment { mediaType: 'image/jpeg' | 'image/png'; base64: string; name?: string }
/** Memory limits for a model on this computer (Ollama). Defaults suit 8 GB RAM / 4 GB VRAM: 4096 context, 512 output, unload after 2 idle minutes. */
export interface LocalLimits { contextTokens?: number; maxOutput?: number; keepAliveMin?: number }
export const LOCAL_DEFAULTS: Required<LocalLimits> = { contextTokens: 4096, maxOutput: 512, keepAliveMin: 2 };
/** What Ollama reports about itself and one model (Settings › Models). VRAM figures come from Ollama's /api/ps and nvidia-smi. */
export interface OllamaStatus { running: boolean; error?: string; version?: string; base: string; model: string; downloaded: boolean; sizeBytes?: number; quantization?: string; parameters?: string; family?: string;
  loaded: boolean; loadedBytes?: number; vramBytes?: number; gpuPercent?: number; expiresAt?: string; contextLength?: number; others: string[]; system: { ramAvailableMB: number; ramTotalMB: number; gpu?: { name: string; vramUsedMB: number; vramTotalMB: number; utilization: number } } }
export interface ModelConfig { id: string; label: string; kind: ProviderKind; model: string; baseUrl?: string; hasKey: boolean; coords: 'auto' | 'pixels' | 'norm1000'; capabilities?: Capabilities; local?: LocalLimits }

export interface Settings {
  shortcut: string; stopShortcut: string; listenOnOpen: boolean;
  cursorSpeed: number; pace: 'deliberate' | 'balanced' | 'fast';
  modelSpeed: 'default' | 'fastest'; keepFocus: boolean; autoResume: boolean; resumeAfterMs: number;
  overlay: { text: string; background: string; accent: string; fontSize: number; companion: boolean };
  panelPosition: 'left' | 'center' | 'right';
  theme: 'system' | 'light' | 'dark';
  /** WASAPI microphone, by part of its name. Empty: the Realtek Microphone Array, else the first one. */
  microphoneId: string; noiseCancel: boolean; wakeWord: boolean; micMuted: boolean;
  capture: 'display' | 'app'; captureApp: string; sendScreenshots: boolean;
  customInstructions: string; memory: { enabled: boolean };
  models: ModelConfig[]; plannerId: string; deciderId: string; fallbackId: string;
  consent: { screen: boolean; microphone: boolean; control: boolean };
  projectsDir: string;
  spidy: { sttRoot: string; wakeRoot: string; bridge: boolean };
}

export type RunState = 'idle' | 'observing' | 'thinking' | 'acting' | 'paused' | 'confirming' | 'stopped' | 'done' | 'failed';
export interface TaskEvent { at: number; kind: 'user' | 'say' | 'answer' | 'action' | 'result' | 'error' | 'state' | 'note'; text: string; ok?: boolean; raw?: string; via?: 'voice' | 'text' | 'spidy'; pictures?: number }
export interface Session { id: string; title: string; createdAt: number; updatedAt: number; state: RunState; events: TaskEvent[]; usage: { input: number; output: number; costUsd: number | null }; reaId?: string; rebuildId?: string }

export interface Confirmation { id: string; title: string; detail: string }
export interface PanelState {
  run: RunState; status: string; listening: boolean; micLevel: number; partial: string; captureActive: boolean;
  confirmation: Confirmation | null; answer: string; error: string; sessionId: string | null; modelLabel: string; modelLocal: boolean; ready: { model: boolean; consent: boolean }; shortcut: string; theme: Settings['theme'];
  /** Voice: raw Parakeet text and the normalized text, kept apart. `stable` is the part two decodes agreed on. */
  raw: string; stable: string; muted: boolean; wake: string; speech: 'off' | 'loading' | 'ready' | 'error';
}

// Everything drawn on the overlay, in physical screen pixels.
export type Drawing =
  | { id: string; kind: 'box' | 'circle'; rect: Rect; label?: string; ttl?: number }
  | { id: string; kind: 'arrow'; from: [number, number]; to: [number, number]; label?: string; ttl?: number }
  | { id: string; kind: 'label'; at: [number, number]; label: string; ttl?: number }
  | { id: string; kind: 'step'; at: [number, number]; n: number; label?: string; ttl?: number }
  | { id: string; kind: 'line'; points: [number, number][]; ttl?: number };
export interface OverlayUpdate { drawings?: Drawing[]; cursor?: { x: number; y: number; ms: number; visible: boolean; label?: string; click?: number }; style?: Settings['overlay'] }

export interface Finding { title: string; detail: string; confidence: 'observed' | 'inferred' | 'unknown'; evidence: string[] }
export interface Investigation {
  id: string; target: string; question: string; createdAt: number; status: 'running' | 'done' | 'failed' | 'stopped';
  steps: { tool: string; args: string; ok: boolean; ms: number; summary: string; evidenceId?: string }[];
  findings: Finding[]; answer?: string; error?: string; targetHash?: string; folder: string; projectId?: string; engine: string;
}
export type RebuildStage = 'study' | 'build' | 'check' | 'ready';
export interface Rebuild {
  id: string; target: string; request: string; createdAt: number; folder: string | null; stage: RebuildStage; status: string; running: boolean; paused: boolean;
  note?: string; error?: string; check?: unknown; activity: string[]; waiting: { id: string; kind: string; text: string; choices: string[] }[]; investigationId?: string; preview?: string;
}
export interface EngineStatus { rea: { installed: boolean; version: string; detail: string }; craft: { installed: boolean; version: string; detail: string; builder: string }; busy: string | null }

/** One thing SPIDY COMPUTER remembers about the person. Text only; never screen or audio. */
export interface MemoryItem { id: string; text: string; source: 'person' | 'agent' | 'spidy'; createdAt: number; updatedAt: number }
