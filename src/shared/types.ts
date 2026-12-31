export type Rect = [x: number, y: number, w: number, h: number];

export interface WindowInfo {
  hwnd: number; title: string; process: string; pid: number; className: string; minimized: boolean; foreground: boolean; rect: Rect;
  /** Full path of the process image ('' when Windows denies it); window state; the monitor it is mostly on. Helper 0.3+. */
  exe?: string; maximized?: boolean; fullscreen?: boolean; visible?: boolean; monitor?: string;
  /** An open popup menu (a Win32 #32768 menu window, or a XAML flyout holding menu items): untitled, never an app window. */
  menu?: boolean;
  /** The window hides itself from screen capture (SetWindowDisplayAffinity): any screen picture shows it black or not at all. */
  captureHidden?: boolean;
  /** Owner window handle (0 = none): dialogs and popups are owned by their app window. Hung: Windows reports "not responding". */
  owner?: number; hung?: boolean;
}
export interface UiElement { id: string; role: string; name: string; rect: Rect; enabled: boolean; automationId?: string; focused?: boolean; password?: boolean; value?: string; state?: string; /** The open popup menu itself (its items follow it). */ popup?: boolean }

/** The only runtime: Ollama on this computer, serving Qwen3.5-2B. */
export type ProviderKind = 'ollama';
export interface Capabilities { text: boolean; streaming: boolean | 'unknown'; streamChunks?: number; firstTokenMs?: number; tools: boolean | 'unknown'; structured: boolean | 'unknown'; images: boolean | 'unknown'; audioInput: boolean | 'unknown'; realtimeAudio: boolean; realtimeVideo: boolean; note?: string }
/** A picture the person gave with an instruction. Held in memory for the task only; never written to disk. */
export interface Attachment { mediaType: 'image/jpeg' | 'image/png'; base64: string; name?: string }
/** Memory limits for Qwen3.5-2B in Ollama. Defaults suit 8 GB RAM / 4 GB VRAM: 8192 context (measured 100% on the GPU, 2.7 GB peak), 512 output, unload after 2 idle minutes. */
/** `speed` is SET-05 Model speed (src/main/providers/speed.ts): same model and num_ctx, smaller screen picture and longer keep-alive for Fastest. */
export interface LocalLimits { contextTokens?: number; maxOutput?: number; keepAliveMin?: number; speed?: 'default' | 'fastest' }
export const LOCAL_DEFAULTS: Required<LocalLimits> = { contextTokens: 8192, maxOutput: 512, keepAliveMin: 2, speed: 'default' };
/** What Ollama reports about itself and one model (Settings › Models). VRAM figures come from Ollama's /api/ps and nvidia-smi. */
export interface OllamaStatus { running: boolean; error?: string; version?: string; base: string; model: string; downloaded: boolean; sizeBytes?: number; quantization?: string; parameters?: string; family?: string;
  loaded: boolean; loadedBytes?: number; vramBytes?: number; gpuPercent?: number; expiresAt?: string; contextLength?: number; others: string[]; system: { ramAvailableMB: number; ramTotalMB: number; gpu?: { name: string; vramUsedMB: number; vramTotalMB: number; utilization: number } } }
/** The Qwen3.5-2B model settings. `kind` is always 'ollama' and `model` a qwen3.5:2b tag; main.ts refuses anything else. */
export interface ModelConfig { id: string; label: string; kind: ProviderKind; model: string; baseUrl?: string; hasKey: boolean; coords: 'auto' | 'pixels' | 'norm1000'; capabilities?: Capabilities; local?: LocalLimits }

export interface Settings {
  shortcut: string; stopShortcut: string;
  cursorSpeed: number; pace: 'deliberate' | 'balanced' | 'fast';
  keepFocus: boolean; autoResume: boolean; resumeAfterMs: number;
  overlay: { text: string; background: string; accent: string; fontSize: number; companion: boolean };
  panelPosition: 'left' | 'center' | 'right';
  theme: 'system' | 'light' | 'dark';
  /** Wake word: "Spidy" / "Hey Spidy" spotted in the Parakeet engine's own transcripts (no separate engine). Muted: nothing is heard at all. */
  wakeWord: boolean; micMuted: boolean;
  /** `displayId`: the monitor SPIDY looks at; null = the monitor of the active window. */
  capture: 'display' | 'app'; captureApp: string; displayId: number | null; sendScreenshots: boolean;
  /** Session history on disk. Off: sessions live in memory only and are gone when SPIDY COMPUTER closes. */
  keepHistory: boolean;
  customInstructions: string; memory: { enabled: boolean };
  models: ModelConfig[]; plannerId: string;
  consent: { screen: boolean; microphone: boolean; control: boolean };
  spidy: { bridge: boolean };
  /** Voice input through the existing Parakeet STT (chunked rolling-window inference). Audio stays in the sidecar's memory and is never written. */
  voice: { sttRoot: string; device: string; endOfSpeechMs: number; earlyStart: boolean; pauseForMedia: boolean };
}

export type RunState = 'idle' | 'observing' | 'thinking' | 'acting' | 'paused' | 'confirming' | 'stopped' | 'done' | 'failed';
export interface TaskEvent { at: number; kind: 'user' | 'say' | 'answer' | 'action' | 'result' | 'error' | 'state' | 'note'; text: string; ok?: boolean; raw?: string; via?: 'voice' | 'text' | 'spidy'; pictures?: number }
export interface Session { id: string; title: string; createdAt: number; updatedAt: number; state: RunState; events: TaskEvent[]; usage: { input: number; output: number; costUsd: number | null };
  /** Round 11: the display layout the task ran on (`displayLayout`), so an interrupted task is not resumed on another layout. */
  screens?: string }

export interface Confirmation { id: string; title: string; detail: string }
export interface PanelState {
  run: RunState; status: string; captureActive: boolean;
  confirmation: Confirmation | null; answer: string; error: string; sessionId: string | null; modelLabel: string; modelLocal: boolean; ready: { model: boolean; consent: boolean }; shortcut: string; theme: Settings['theme'];
  /** Microphone mute and wake-word state. */
  muted: boolean; wake: string;
  /** Empty when voice can run; otherwise why it cannot ("Voice is unavailable: …"). The rest of SPIDY keeps working. */
  voiceUnavailable?: string;
  /** Voice input (Parakeet STT, chunked rolling window): live text while the person speaks. Raw and normalized are kept apart. */
  listening: boolean; heard: { committed: string; tentative: string; normalized: string } | null;
  /** How many drawings, pointers and notes are on the overlay now: the panel shows a Clear button for each group present. */
  marks?: { drawings: number; pointers: number; notes: number };
}

// Everything drawn on the overlay, in physical screen pixels.
/** Per-drawing colours (CSS hex). Absent: the person's overlay colours from Settings. `el` is the UI Automation id of the control
 *  the drawing marks, so it can follow that control if its window moves. */
export interface DrawStyle { color?: string; textColor?: string; background?: string; el?: string }
export type Drawing =
  | ({ id: string; kind: 'box' | 'circle'; rect: Rect; label?: string; ttl?: number } & DrawStyle)
  | ({ id: string; kind: 'arrow'; from: [number, number]; to: [number, number]; label?: string; ttl?: number } & DrawStyle)
  | ({ id: string; kind: 'label'; at: [number, number]; label: string; ttl?: number } & DrawStyle)
  | ({ id: string; kind: 'step'; at: [number, number]; n: number; label?: string; ttl?: number } & DrawStyle)
  | ({ id: string; kind: 'pointer'; at: [number, number]; label?: string; ttl?: number } & DrawStyle)
  | ({ id: string; kind: 'line'; points: [number, number][]; ttl?: number } & DrawStyle);
export interface OverlayUpdate { drawings?: Drawing[]; cursor?: { x: number; y: number; ms: number; visible: boolean; label?: string; click?: number }; style?: Settings['overlay'] }


/** One thing SPIDY COMPUTER remembers about the person. Text only; never screen or audio. */
export interface MemoryItem { id: string; text: string; source: 'person' | 'agent' | 'spidy'; createdAt: number; updatedAt: number }
