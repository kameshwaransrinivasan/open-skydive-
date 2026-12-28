import type { Rect } from '../../shared/types';

/**
 * Monitor geometry for SPIDY COMPUTER, in PHYSICAL virtual-desktop pixels (the helper is Per-Monitor-V2 DPI aware, so
 * window rects, UI Automation rects, input coordinates and the monitor list all use this one space).
 *
 * - Monitors left of or above the primary have negative x / y. Nothing here assumes (0, 0) is a corner of anything.
 * - Each monitor has its own DPI scale; physical pixels need no scaling between monitors, only Electron's DIP values do.
 * - A window belongs to the monitor it overlaps most (what Windows' MonitorFromWindow does), not the one under its corner.
 */
export interface Monitor { device: string; primary: boolean; rect: Rect; work?: Rect; scale?: number; dpi?: number }

const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
const inside = (x: number, y: number, r: Rect) => x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3];

/** The bounding rectangle of all monitors (may start at negative coordinates). */
export function virtualDesktop(mons: Monitor[]): Rect {
  if (!mons.length) return [0, 0, 0, 0];
  const x0 = Math.min(...mons.map((m) => m.rect[0])), y0 = Math.min(...mons.map((m) => m.rect[1]));
  const x1 = Math.max(...mons.map((m) => m.rect[0] + m.rect[2])), y1 = Math.max(...mons.map((m) => m.rect[1] + m.rect[3]));
  return [x0, y0, x1 - x0, y1 - y0];
}
/** The monitor a point is on; null in the gaps between monitors of different sizes. */
export const monitorAt = (mons: Monitor[], x: number, y: number) => mons.find((m) => inside(x, y, m.rect)) ?? null;
/** The monitor a rectangle overlaps most (ties: the primary, then the first); null when it touches none. */
export function monitorOfRect(mons: Monitor[], r: Rect): Monitor | null {
  let best: Monitor | null = null, area = 0;
  for (const m of mons) { const a = overlap(m.rect, r); if (a > area || (a === area && a > 0 && m.primary && !best?.primary)) { best = m; area = a; } }
  return best;
}
/** A rectangle in coordinates relative to a region (a captured monitor or window), 0..1 on each axis. */
export const toNormalized = ([x, y, w, h]: Rect, [rx, ry, rw, rh]: Rect): [number, number, number, number] => [(x - rx) / rw, (y - ry) / rh, w / rw, h / rh];
/** A point in a captured picture (pixels of a `width` × `height` picture of `region`) back on the desktop. */
export const pictureToDesktop = (u: number, v: number, width: number, height: number, [rx, ry, rw, rh]: Rect) => ({ x: Math.round(rx + (u / width) * rw), y: Math.round(ry + (v / height) * rh) });
/** A desktop point in a captured picture; null when it is outside the captured region. */
export function desktopToPicture(x: number, y: number, width: number, height: number, region: Rect): { u: number; v: number } | null {
  if (!inside(x, y, region)) return null; const [rx, ry, rw, rh] = region; return { u: ((x - rx) / rw) * width, v: ((y - ry) / rh) * height };
}
/** A rectangle clipped to a region (null when nothing is left): marks and overlays never point outside what was captured. */
export function clipTo(r: Rect, region: Rect): Rect | null {
  const x1 = Math.max(r[0], region[0]), y1 = Math.max(r[1], region[1]), x2 = Math.min(r[0] + r[2], region[0] + region[2]), y2 = Math.min(r[1] + r[3], region[1] + region[3]);
  return x2 > x1 && y2 > y1 ? [x1, y1, x2 - x1, y2 - y1] : null;
}
/** Physical → device-independent pixels on a monitor (Electron's DIP space: offsets stay, sizes divide by the scale). */
export function physicalToDip([x, y, w, h]: Rect, m: Monitor, dipOrigin: { x: number; y: number }): Rect {
  const s = m.scale ?? 1; return [Math.round(dipOrigin.x + (x - m.rect[0]) / s), Math.round(dipOrigin.y + (y - m.rect[1]) / s), Math.round(w / s), Math.round(h / s)];
}
/** Two monitor lists describe the same arrangement (devices, places and scales): when not, capture and overlays re-plan. */
export const sameArrangement = (a: Monitor[], b: Monitor[]) => a.length === b.length && a.every((m, i) => m.device === b[i].device && m.primary === b[i].primary && (m.scale ?? 1) === (b[i].scale ?? 1) && m.rect.every((v, j) => v === b[i].rect[j]));
