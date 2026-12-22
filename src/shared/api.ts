import type { Confirmation, EngineStatus, Investigation, ModelConfig, OverlayUpdate, PanelState, Rebuild, Session, Settings, WindowInfo, Capabilities, Rect } from './types';

/** Everything a window may ask of the main process. main.ts checks the asking window's role before each call. */
export interface Api {
  boot(): { settings: Settings; panel: PanelState; engines: EngineStatus; version: string; tab: string };
  updateSettings(patch: Partial<Settings>): Settings;
  setConsent(kind: 'screen' | 'microphone' | 'control', on: boolean): Settings;
  saveModel(config: ModelConfig, key: string | null): Settings; removeModel(id: string): Settings;
  testModel(config: ModelConfig, key: string | null): { ok: boolean; message: string; capabilities?: Capabilities; ms?: number };
  listModels(config: ModelConfig, key: string | null): string[];
  instruct(text: string): void; stop(): void; newSession(): void; answerConfirmation(id: string, ok: boolean): void;
  draft(typing: boolean): void; toggleVoice(on: boolean): void; hidePanel(): void; panelHit(over: boolean): void; dragPanel(phase: 'start' | 'move' | 'end'): void;
  openWorkspace(tab: string): void; openPanel(): void; dismissAnswer(): void;
  sessions(): Session[]; deleteSession(id: string): Session[]; continueSession(id: string): void;
  openApps(): WindowInfo[]; microphones(): { id: string; label: string }[]; speechLanguages(): { culture: string; name: string }[];
  installEngine(which: 'rea' | 'craft'): EngineStatus; engineStatus(): EngineStatus; pickTarget(folder: boolean): string | null;
  investigations(): Investigation[]; startInvestigation(target: string, question: string): Investigation; stopInvestigation(id: string): void; exportInvestigation(id: string): string | null;
  rebuilds(): Rebuild[]; startRebuild(o: { target: string; request: string; rounds: number; investigationId?: string }): Rebuild | null;
  controlRebuild(id: string, action: 'pause' | 'stop' | 'resume' | 'recheck' | 'refineMissing' | 'preview' | 'openProject' | 'openOutput' | 'inspect'): string | null;
  refineRebuild(id: string, text: string): void; answerRebuild(id: string, request: string, a: { allow?: boolean; always?: boolean; choice?: string; text?: string }): void;
  removeDrawing(id: string): void; overlayHit(over: boolean): void;
}
export type Name = keyof Api;
export interface Events { settings: Settings; panel: PanelState; engines: EngineStatus; session: Session; investigation: Investigation; rebuild: Rebuild; overlay: OverlayUpdate & { origin?: Rect; scale?: number }; tab: string; focusInput: null; confirmation: Confirmation | null }
export interface Bridge { call<K extends Name>(name: K, ...args: Parameters<Api[K]>): Promise<ReturnType<Api[K]>>; on<K extends keyof Events>(name: K, cb: (v: Events[K]) => void): () => void; view: string }
