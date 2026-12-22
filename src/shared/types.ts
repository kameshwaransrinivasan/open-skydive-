export type Rect = [x: number, y: number, w: number, h: number];

export interface WindowInfo { hwnd: number; title: string; process: string; pid: number; className: string; minimized: boolean; foreground: boolean; rect: Rect }
export interface UiElement { id: string; role: string; name: string; rect: Rect; enabled: boolean; automationId?: string; focused?: boolean; password?: boolean; value?: string; state?: string }

export type ProviderKind = 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'compatible' | 'ollama';
export interface Capabilities { text: boolean; streaming: boolean; tools: boolean | 'unknown'; structured: boolean | 'unknown'; images: boolean | 'unknown'; audioInput: boolean | 'unknown'; realtimeAudio: boolean; realtimeVideo: boolean; note?: string }
export interface ModelConfig { id: string; label: string; kind: ProviderKind; model: string; baseUrl?: string; hasKey: boolean; coords: 'auto' | 'pixels' | 'norm1000'; capabilities?: Capabilities }

export interface Settings {
  shortcut: string; listenOnOpen: boolean;
  cursorSpeed: number; pace: 'deliberate' | 'balanced' | 'fast';
  overlay: { text: string; background: string; accent: string; fontSize: number; companion: boolean };
  panelPosition: 'left' | 'center' | 'right';
  theme: 'system' | 'light' | 'dark';
  microphoneId: string; speech: 'windows' | 'provider'; speechLanguage: string; speechConfigId: string; speechModel: string;
  capture: 'display' | 'app'; captureApp: string; sendScreenshots: boolean;
  customInstructions: string;
  models: ModelConfig[]; plannerId: string; deciderId: string; fallbackId: string;
  consent: { screen: boolean; microphone: boolean; control: boolean };
  projectsDir: string;
}

export type RunState = 'idle' | 'observing' | 'thinking' | 'acting' | 'paused' | 'confirming' | 'stopped' | 'done' | 'failed';
export interface TaskEvent { at: number; kind: 'user' | 'say' | 'answer' | 'action' | 'result' | 'error' | 'state' | 'note'; text: string; ok?: boolean }
export interface Session { id: string; title: string; createdAt: number; updatedAt: number; state: RunState; events: TaskEvent[]; usage: { input: number; output: number; costUsd: number | null }; reaId?: string; rebuildId?: string }

export interface Confirmation { id: string; title: string; detail: string }
export interface PanelState {
  run: RunState; status: string; listening: boolean; micLevel: number; partial: string; captureActive: boolean;
  confirmation: Confirmation | null; answer: string; error: string; sessionId: string | null; modelLabel: string; ready: { model: boolean; consent: boolean }; shortcut: string; theme: Settings['theme'];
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
