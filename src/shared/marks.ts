import type { Drawing } from './types';

/** What the panel's three clear buttons and the agent's `clear` command each remove (VIS-10, VIS-11, VIS-12). One table,
 *  used by main.ts (panel buttons and the counts they show) and by the agent's `clear` command, so both clear the same kinds. */
export type MarkGroup = 'drawings' | 'pointers' | 'notes';
export type ClearWhat = MarkGroup | 'all';
export const MARK_GROUP: Record<Drawing['kind'], MarkGroup> = { box: 'drawings', circle: 'drawings', line: 'drawings', arrow: 'pointers', pointer: 'pointers', label: 'notes', step: 'notes' };

/** The drawings left after clearing `what`. */
export function clearMarks(drawings: Drawing[], what: ClearWhat): Drawing[] {
  return what === 'all' ? [] : drawings.filter((d) => MARK_GROUP[d.kind] !== what);
}

/** How many of each group are on the overlay (the counts the panel's clear buttons show). */
export function countMarks(drawings: Drawing[]): Record<MarkGroup, number> {
  const n = { drawings: 0, pointers: 0, notes: 0 }; for (const d of drawings) n[MARK_GROUP[d.kind]]++; return n;
}

/** Round 11 (`erase`): the drawings left after removing one mark: the newest with that label (case and spaces ignored),
 *  else the newest on that control (`elId` maps the model's #N to the control's UI Automation id), else the newest of all. */
export function eraseMark(drawings: Drawing[], what: { label?: string; el?: number; last?: boolean }, elId: (el: number) => string | undefined): Drawing[] {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  let i = -1;
  if (what.label) { const want = norm(what.label); i = drawings.findLastIndex((d) => 'label' in d && typeof d.label === 'string' && norm(d.label) === want); }
  else if (what.el !== undefined) { const id = elId(what.el); i = id ? drawings.findLastIndex((d) => d.el === id) : -1; }
  else if (what.last) i = drawings.length - 1;
  return i < 0 ? drawings : [...drawings.slice(0, i), ...drawings.slice(i + 1)];
}

/** Round 11 (`ink #N`): a hand-drawn underline a few pixels below a control: a slight wave across its width. */
export function underline(rect: [number, number, number, number] | null, at: [number, number]): [number, number][] {
  const [x, y, w, h] = rect ?? [at[0] - 40, at[1] - 10, 80, 20], base = y + h + 4, n = Math.max(4, Math.min(16, Math.round(w / 24)));
  return Array.from({ length: n + 1 }, (_, k) => [Math.round(x + (w * k) / n), Math.round(base + (k % 2 ? 2 : -1))] as [number, number]);
}
