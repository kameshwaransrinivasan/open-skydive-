import type { UiElement, WindowInfo } from '../../shared/types';
import type { Command } from './commands';
import type { Observation } from './desktop';
import { difference } from './desktop';

/**
 * Approval binding (SAF): a "yes" is given to one exact action — this operation, on this control, in this window of this
 * process, on the screen as it was, for this task. Before the action runs, the screen is read again. If any of that changed
 * (the window closed or is another one, the control moved, was renamed or is gone, the screen changed a lot, the task
 * changed, or the yes is too old), the yes no longer counts and the person is asked again.
 */
export const APPROVAL_TTL_MS = 60_000;
/** Share of the picture that may differ before the screen counts as changed (the approval panel itself is SPIDY's own window). */
export const APPROVAL_SCREEN_TOLERANCE = 0.25;
/** How far a control's centre may move (physical px) and still be the same control. */
const MOVE_PX = 24;

export interface ControlId { id: string; role: string; name: string; rect: [number, number, number, number] }
export interface Binding {
  op: string; command: string; task: string; at: number;
  window: { hwnd: number; pid: number; process: string; className: string; title: string; rect: [number, number, number, number] } | null;
  /** The control(s) the command names, by element index in the observation it was judged on. */
  controls: { index: number; control: ControlId }[];
  /** A coordinate command: its position only means the same thing while the window has not moved or changed. */
  coordinates: boolean;
  signature: number[];
}

const ctl = (e: UiElement): ControlId => ({ id: e.id, role: e.role, name: e.name, rect: e.rect });
/** Element indices a command names. */
export function namedIndices(c: Command): number[] {
  switch (c.op) {
    case 'click': return 'el' in c.at ? [c.at.el] : [];
    case 'drag': return [c.from, c.to].flatMap((t) => ('el' in t ? [t.el] : []));
    case 'type': return c.el !== undefined ? [c.el] : [];
    case 'set': return [c.el];
    case 'scroll': case 'move': return c.at && 'el' in c.at ? [c.at.el] : [];
    default: return [];
  }
}
const usesCoordinates = (c: Command) => (c.op === 'click' && !('el' in c.at)) || (c.op === 'drag' && (!('el' in c.from) || !('el' in c.to))) || ((c.op === 'scroll' || c.op === 'move') && !!c.at && !('el' in c.at));

export function bind(c: Command, judged: Command, obs: Observation, task: string, now = Date.now()): Binding {
  const a = obs.active;
  return {
    op: c.op, command: JSON.stringify(c), task, at: now,
    window: a ? { hwnd: a.hwnd, pid: a.pid, process: a.process, className: a.className, title: a.title, rect: a.rect } : null,
    controls: namedIndices(judged).filter((i) => obs.elements[i]).map((i) => ({ index: i, control: ctl(obs.elements[i]) })),
    coordinates: usesCoordinates(c), signature: obs.frame.signature,
  };
}

const centre = (r: [number, number, number, number]) => [r[0] + r[2] / 2, r[1] + r[3] / 2];
/** The same control in a fresh reading: same id, or same role and name near the same place. -1 when it is gone. */
export function findControl(c: ControlId, elements: UiElement[]): number {
  const [cx, cy] = centre(c.rect), near = (e: UiElement) => { const [x, y] = centre(e.rect); return Math.hypot(x - cx, y - cy) <= MOVE_PX; };
  const byId = elements.findIndex((e) => e.id === c.id && e.role === c.role && e.name === c.name && near(e));
  if (byId >= 0) return byId;
  const same = elements.map((e, i) => ({ e, i })).filter(({ e }) => e.role === c.role && e.name === c.name && near(e));
  return same.length === 1 ? same[0].i : -1;
}

export type Recheck = { ok: true; remap: Map<number, number> } | { ok: false; why: string };
/** Is the approved action still the same action on the screen read just now? */
export function recheck(b: Binding, current: { task: string; command: Command; obs: Observation; ownPids?: number[] }, now = Date.now()): Recheck {
  if (now - b.at > APPROVAL_TTL_MS) return { ok: false, why: `the OK is ${Math.round((now - b.at) / 1000)} s old` };
  if (current.task !== b.task) return { ok: false, why: 'the task changed after the OK' };
  if (JSON.stringify(current.command) !== b.command) return { ok: false, why: 'the action is not the one that was approved' };
  const a: WindowInfo | null = current.obs.active;
  if (b.window) {
    if (!a) return { ok: false, why: 'the approved window is no longer in front' };
    if (a.hwnd !== b.window.hwnd) return { ok: false, why: `another window is in front now ("${a.title.slice(0, 60)}")` };
    if (a.pid !== b.window.pid || a.process !== b.window.process || a.className !== b.window.className) return { ok: false, why: 'the window belongs to another program now' };
    if (b.coordinates && a.rect.some((v, i) => v !== b.window!.rect[i])) return { ok: false, why: 'the window moved or changed size, so the approved screen position means something else now' };
  } else if (a) return { ok: false, why: 'a window came to the front after the OK' };
  const remap = new Map<number, number>();
  for (const { index, control } of b.controls) {
    const i = findControl(control, current.obs.elements);
    if (i < 0) return { ok: false, why: `the control${control.name ? ` “${control.name.slice(0, 60)}”` : ''} is no longer there as approved` };
    remap.set(index, i);
  }
  const d = b.signature.length && current.obs.frame.signature.length ? difference(b.signature, current.obs.frame.signature) : 0;
  if (d > APPROVAL_SCREEN_TOLERANCE) return { ok: false, why: `the screen changed (${Math.round(d * 100)}% of it) after the OK` };
  return { ok: true, remap };
}

/** The command with its element indices moved to the fresh reading. */
export function remapCommand(c: Command, m: Map<number, number>): Command {
  const t = <T extends object>(p: T): T => ('el' in p && m.has((p as { el: number }).el) ? ({ ...p, el: m.get((p as { el: number }).el)! }) : p);
  switch (c.op) {
    case 'click': return { ...c, at: t(c.at) };
    case 'drag': return { ...c, from: t(c.from), to: t(c.to) };
    case 'type': return c.el !== undefined && m.has(c.el) ? { ...c, el: m.get(c.el)! } : c;
    case 'set': return m.has(c.el) ? { ...c, el: m.get(c.el)! } : c;
    case 'scroll': case 'move': return c.at ? { ...c, at: t(c.at) } : c;
    default: return c;
  }
}
