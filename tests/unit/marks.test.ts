import { describe, expect, test } from 'vitest';
import { clearMarks, countMarks, MARK_GROUP } from '../../src/shared/marks';
import { afterClear } from '../../src/main/agent/commands';
import type { Drawing } from '../../src/shared/types';

const all: Drawing[] = [
  { id: 'b', kind: 'box', rect: [0, 0, 10, 10] }, { id: 'c', kind: 'circle', rect: [0, 0, 10, 10] }, { id: 'l', kind: 'line', points: [[0, 0], [5, 5]] },
  { id: 'a', kind: 'arrow', from: [0, 0], to: [5, 5] }, { id: 'p', kind: 'pointer', at: [1, 1] },
  { id: 'n', kind: 'label', at: [1, 1], label: 'x' }, { id: 's', kind: 'step', at: [1, 1], n: 1 },
];
const kinds = (ds: Drawing[]) => ds.map((d) => d.kind).sort();

describe('VIS-10/11/12 mark groups (one table for the panel buttons and the agent command)', () => {
  test('every drawing kind belongs to exactly one group', () => {
    expect(Object.keys(MARK_GROUP).sort()).toEqual(['arrow', 'box', 'circle', 'label', 'line', 'pointer', 'step']);
  });
  test('Clear drawings removes box, circle and line only', () => expect(kinds(clearMarks(all, 'drawings'))).toEqual(['arrow', 'label', 'pointer', 'step']));
  test('Clear pointers removes arrow and pointer only', () => expect(kinds(clearMarks(all, 'pointers'))).toEqual(['box', 'circle', 'label', 'line', 'step']));
  test('Clear notes removes label and step only', () => expect(kinds(clearMarks(all, 'notes'))).toEqual(['arrow', 'box', 'circle', 'line', 'pointer']));
  test('Clear all removes everything', () => expect(clearMarks(all, 'all')).toEqual([]));
  test('the agent `clear` command uses the same groups as the panel', () => {
    for (const w of ['drawings', 'pointers', 'notes', 'all'] as const) expect(afterClear(all, w)).toEqual(clearMarks(all, w));
  });
  test('counts per group (what the panel shows on its buttons)', () => {
    expect(countMarks(all)).toEqual({ drawings: 3, pointers: 2, notes: 2 });
    expect(countMarks(clearMarks(all, 'pointers'))).toEqual({ drawings: 3, pointers: 0, notes: 2 });
    expect(countMarks([])).toEqual({ drawings: 0, pointers: 0, notes: 0 });
  });
  test('clearing does not mutate the input', () => { const copy = [...all]; clearMarks(all, 'drawings'); expect(all).toEqual(copy); });
});
