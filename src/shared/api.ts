import type { Attachment, MemoryItem, OllamaStatus } from './types';
import type { Confirmation, ModelConfig, OverlayUpdate, PanelState, Session, Settings, WindowInfo, Capabilities, Rect } from './types';

/** Everything a window may ask of the main process. main.ts checks the asking window's role before each call. */
export interface Api {
  boot(): { settings: Settings; panel: PanelState; version: string; tab: string };
  updateSettings(patch: Partial<Settings>): Settings;
  setConsent(kind: 'screen' | 'microphone' | 'control', on: boolean): Settings;
  /** Qwen3.5-2B only: saves its Ollama tag, address and memory limits. */
  saveModel(config: ModelConfig): Settings;
  ollamaStatus(config: ModelConfig): OllamaStatus; ollamaUnload(config: ModelConfig): OllamaStatus; ollamaPull(config: ModelConfig): OllamaStatus;
  testModel(config: ModelConfig): { ok: boolean; message: string; capabilities?: Capabilities; ms?: number };
  displays(): { id: number; label: string; rect: Rect; scale: number; rotation: number; primary: boolean }[];
  instruct(text: string, attachments?: Attachment[]): void; stop(): void; newSession(): void; answerConfirmation(id: string, ok: boolean): void;
  draft(typing: boolean): void; hidePanel(): void; panelHit(over: boolean): void; dragPanel(phase: 'start' | 'move' | 'end'): void;
  openWorkspace(tab: string): void; openPanel(): void; dismissAnswer(): void;
  sessions(): Session[]; deleteSession(id: string): Session[]; continueSession(id: string): void;
  openApps(): WindowInfo[];
  resumeTask(): void; setMute(on: boolean): void;
  /** Voice input on or off (TinyASR sidecar spidy-asr.exe; the microphone is open only while on). */
  listen(on: boolean): void; endSession(): void; minimizePanel(): void; clearOverlay(what: 'drawings' | 'pointers' | 'notes' | 'all'): void;
  memoryList(): MemoryItem[]; memoryAdd(text: string): MemoryItem[]; memoryEdit(id: string, text: string): MemoryItem[]; memoryDelete(id: string): MemoryItem[]; memoryReset(): MemoryItem[];
  voiceStatus(): { wake: { state: string; phrases: string[]; spottedIn: 'engine-transcripts' }; available: boolean; problem: string; stt: { engineFound: boolean; engine: 'TinyASR'; model: string | null; language: string; listening: boolean; loaded: boolean; loadMs: number | null; rssMb: number | null; device: string | null } };
  bridgeInfo(): { running: boolean; pipe: string; tokenFile: string; requests: number; refused: number };
  removeDrawing(id: string): void; overlayHit(over: boolean): void;
}
export type Name = keyof Api;
export interface Events { ollamaPull: { model: string; status: string; completed?: number; total?: number }; memory: MemoryItem[]; settings: Settings; panel: PanelState; session: Session; overlay: OverlayUpdate & { origin?: Rect; scale?: number }; tab: string; focusInput: null; confirmation: Confirmation | null }
export interface Bridge { call<K extends Name>(name: K, ...args: Parameters<Api[K]>): Promise<ReturnType<Api[K]>>; on<K extends keyof Events>(name: K, cb: (v: Events[K]) => void): () => void; view: string }
