import type { Drawing, OverlayUpdate, Rect, UiElement, WindowInfo } from '../../shared/types';
import type { DialogInfo } from '../windows/dialogs';
import type { LifeEvent } from '../windows/lifecycle';

/**
 * One observed picture. `region` is where it sits on the desktop, in physical pixels.
 * `marked` are indices into `Observation.elements` whose numbered marks were drawn on the picture sent to the model
 * (set-of-marks); [] when no picture was taken or nothing was marked.
 */
export interface Frame { at: number; jpeg: string | null; width: number; height: number; region: Rect; signature: number[]; marked: number[] }
/** `popup`: the dialog the person is facing, read from its own controls (windows/dialogs.ts). `life`: app lifecycle events since the previous look (windows/lifecycle.ts). */
export interface Observation { frame: Frame; windows: WindowInfo[]; active: WindowInfo | null; elements: UiElement[]; truncated: boolean; popup?: DialogInfo | null; life?: LifeEvent[] }

/** What the orchestrator needs from the computer. The real one is desktop-live.ts; unit tests use a fake. */
export interface Desktop {
  readonly epoch: number;
  /**
   * `displayId` (Electron display id) chooses the display to capture outside one-app mode; null/undefined = the display of the active window.
   * `mark` picks which of the read elements get a numbered mark on the model's picture (indices into `elements`).
   */
  observe(o: { image: boolean; appHwnd: number | null; displayId?: number | null; mark?: (elements: UiElement[]) => number[] }): Promise<Observation>;
  /** Waits for the picture to stop changing and says how much it changed since `since`. */
  settle(since: number[], maxMs: number, signal?: AbortSignal): Promise<{ changed: number; signature: number[] }>;
  act<T = unknown>(kind: string, epoch: number, params?: Record<string, unknown>): Promise<T>;
  open(name: string, epoch: number, signal: AbortSignal, exact?: boolean): Promise<{ ok: boolean; detail: string }>;
  /**
   * Goes to a web address in the CURRENT tab of the person's browser (the browser in front, else Chrome, else another
   * open browser; Chrome is started when none is open): focus, Ctrl+L, type, Enter, all under `epoch`. Only http(s) and
   * bare host names. Verified from the window title and the address bar after the page settles.
   * Optional so fakes without a browser still satisfy the interface.
   */
  navigate?(url: string, epoch: number, signal: AbortSignal): Promise<{ ok: boolean; detail: string }>;
  windows(): Promise<WindowInfo[]>;
  /** GB-07: where the real cursor is now (physical pixels), if the desktop can tell. */
  cursor?(): Promise<{ x: number; y: number } | null>;
  /** A 96×54 grey signature of one screen rectangle (a canvas), from the live capture; null when it is not available. */
  peekArea?(rect: [number, number, number, number]): Promise<number[] | null>;
  /** The desktop that receives input: 'Default' normally; another name or null on the lock screen or a UAC prompt. */
  inputDesktop?(): Promise<string | null>;
  focused(): Promise<{ role: string; name: string; password: boolean; value?: string | null }>;
  cancel(reason: string): Promise<number>;
  overlay(u: OverlayUpdate): void;
}
export type { Drawing };
export const difference = (a: ArrayLike<number>, b: ArrayLike<number>) => { if (!a.length || a.length !== b.length) return 1; let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 6) n++; return n / a.length; };
/** A drawing moved with its element: boxes and circles take the element's new rectangle; the rest move by the same offset. */
export function shiftDrawing(d: Drawing, m: { dx: number; dy: number; rect: Rect }): Drawing {
  const p = ([x, y]: [number, number]): [number, number] => [x + m.dx, y + m.dy];
  switch (d.kind) {
    case 'box': case 'circle': return { ...d, rect: m.rect };
    case 'arrow': return { ...d, from: p(d.from), to: p(d.to) };
    case 'line': return { ...d, points: d.points.map(p) };
    default: return { ...d, at: p(d.at) };
  }
}
