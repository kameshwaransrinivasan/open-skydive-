import { expect, test } from 'vitest';
import { ClosedError, Ledger } from '../../src/main/agent/execution';

// SAF-08 / CTRL-01: what Stop does to the action ledger. The real end-to-end timing is in tests/integration/stop-e2e.test.ts.
const rec = (l: Ledger, kind = 'click', segmentId = 's1') => l.create({ segmentId, turn: 1, epoch: 1, kind, target: kind });

test('Stop: pending records are cancelled, the running one becomes unknown (it may have half happened), done stays done', () => {
  const l = new Ledger(); const done = rec(l, 'open'); l.validate(done.id, 'low'); l.start(done.id); l.finish(done.id, true);
  const running = rec(l, 'type'); l.validate(running.id, 'low'); l.start(running.id);
  const planned = rec(l, 'press'), validated = rec(l, 'click'); l.validate(validated.id, 'ask');
  const ended = l.cancelAll('Stopped');
  expect(ended.map((r) => r.id)).toEqual([running.id, planned.id, validated.id]);
  expect(l.get(done.id)!.state).toBe('done'); expect(l.get(running.id)!.state).toBe('unknown'); expect(l.get(running.id)!.detail).toContain('Stopped');
  expect(l.get(planned.id)!.state).toBe('cancelled'); expect(l.get(validated.id)!.state).toBe('cancelled');
  expect(l.pending()).toEqual([]); expect(l.running()).toBeUndefined();
});
test('Stop closes dispatch: nothing can be created or started until a new instruction opens it', () => {
  const l = new Ledger(); const a = rec(l); l.cancelAll();
  expect(l.closed).toBe(true); expect(() => rec(l)).toThrow(ClosedError);
  const b = new Ledger(), x = rec(b); b.validate(x.id, 'low'); b.close(); expect(() => b.start(x.id)).toThrow(ClosedError);
  l.open(); expect(() => rec(l)).not.toThrow(); expect(a.state).toBe('cancelled');
});
test('every waiter on a record is released by Stop, so nothing hangs on a cancelled step', async () => {
  const l = new Ledger(); const a = rec(l); l.validate(a.id, 'low'); l.start(a.id); const b = rec(l);
  const both = Promise.all([l.settled(a.id), l.settled(b.id)]); l.cancelAll(); await expect(both).resolves.toBeDefined();
});
test('a refused action ends at once as failed and is never started', () => {
  const l = new Ledger(); const a = rec(l); l.validate(a.id, 'refuse', 'password field'); expect(a.state).toBe('failed'); l.start(a.id); expect(a.state).toBe('failed');
});
test('a correction makes the taken-back segment\'s pending actions obsolete and reports its running one; other segments are untouched', () => {
  const l = new Ledger(); const run = rec(l, 'open', 'g'); l.validate(run.id, 'low'); l.start(run.id); const p = rec(l, 'type', 'g'), other = rec(l, 'click', 'y');
  const r = l.correct(['g']); expect(r.running?.id).toBe(run.id); expect(r.obsoleted.map((x) => x.id)).toEqual([p.id]); expect(other.state).toBe('planned');
});
