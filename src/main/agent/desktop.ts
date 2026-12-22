import type { Drawing, OverlayUpdate, Rect, UiElement, WindowInfo } from '../../shared/types';

/** One observed picture. `region` is where it sits on the desktop, in physical pixels. */
export interface Frame { at: number; jpeg: string | null; width: number; height: number; region: Rect; signature: number[] }
export interface Observation { frame: Frame; windows: WindowInfo[]; active: WindowInfo | null; elements: UiElement[]; truncated: boolean }

/** What the orchestrator needs from the computer. The real one is desktop-live.ts; unit tests use a fake. */
export interface Desktop {
  readonly epoch: number;
  observe(o: { image: boolean; appHwnd: number | null }): Promise<Observation>;
  /** Waits for the picture to stop changing and says how much it changed since `since`. */
  settle(since: number[], maxMs: number, signal?: AbortSignal): Promise<{ changed: number; signature: number[] }>;
  act<T = unknown>(kind: string, epoch: number, params?: Record<string, unknown>): Promise<T>;
  open(name: string, epoch: number, signal: AbortSignal, exact?: boolean): Promise<{ ok: boolean; detail: string }>;
  windows(): Promise<WindowInfo[]>;
  focused(): Promise<{ role: string; name: string; password: boolean; value?: string | null }>;
  cancel(reason: string): Promise<number>;
  overlay(u: OverlayUpdate): void;
}
export type { Drawing };
export const difference = (a: number[], b: number[]) => { if (!a.length || a.length !== b.length) return 1; let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 6) n++; return n / a.length; };
