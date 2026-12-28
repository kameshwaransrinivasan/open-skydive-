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
