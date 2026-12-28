import { expect, test } from 'vitest';
import { Ledger, type SegmentLike } from '../../src/main/agent/execution';
import type { EarlyAction, TaskContextLike, UpdateMode } from '../../src/main/agent/orchestrator';
import { VoiceSession, type VoiceAgent } from '../../src/main/voice/session';

/** A stand-in orchestrator: records what the session asked of it. A started task stays running until stop(). */
class FakeAgent implements VoiceAgent {
  active = false; context: TaskContextLike | null = null; readonly ledger = new Ledger();
  calls: string[] = []; segs: SegmentLike[] = [];
  async instruct(text: string, meta: { segment?: SegmentLike } = {}) { this.calls.push(`instruct ${text}`); if (meta.segment) this.segs.push(meta.segment); this.active = true; return new Promise<void>(() => {}); }
  async update(s: SegmentLike, mode: UpdateMode) { this.calls.push(`${mode} ${s.normalized}${s.cancels?.length ? ` cancels ${s.cancels.join(',')}` : ''}`); this.segs.push(s); }
  async early(s: SegmentLike, a: EarlyAction) { this.calls.push(`early ${a.kind === 'open' ? a.app : a.address}`); return { ok: true, detail: 'ok' }; }
  async stop(why = '') { this.calls.push(`stop ${why}`); this.active = false; }
  ticket() { return 0; }
}
const make = (o: { earlyStart?: boolean } = {}) => {
  const agent = new FakeAgent(), log: string[] = [];
  const v = new VoiceSession(agent, { heard: () => {}, status: (t) => log.push(t), stopAll: async (why) => { agent.calls.push(`stopAll ${why}`); agent.active = false; }, options: () => ({ earlyStart: o.earlyStart ?? true, private: false }) });
  return { agent, v, log };
};
const commit = (utt: number, text: string) => ({ type: 'commit' as const, utt, seq: 1, words: [], raw: text, normalized: text });
const final = (utt: number, text: string) => ({ type: 'final' as const, utt, raw: text, normalized: text, at: Date.now() });
const partial = (utt: number, text: string) => ({ type: 'partial' as const, utt, seq: 1, committed: text, tentative: '', normalized: text, at: Date.now() });

test('the session becomes the orchestrator\'s task context, with the ledger as its actions', () => {
  const { agent, v } = make(); expect(agent.context).toBe(v.task);
  agent.ledger.create({ segmentId: 's1', turn: 1, epoch: 1, kind: 'open', target: 'Open chrome' }); expect(v.task.actions).toHaveLength(1);
});
test('stop in a partial stops at once, before any clause of it is acted on', async () => {
  const { agent, v } = make();
  await v.handle(partial(1, 'Chrome open pannu stop'));
  expect(agent.calls).toEqual(['stopAll You said stop']);
});
test('step by step: the first stable clause starts the task early, the next joins it as a follow-up', async () => {
  const { agent, v } = make();
  await v.handle(commit(1, 'Chrome open pannu'));
  expect(agent.calls).toEqual(['early Chrome', 'instruct Chrome open pannu']);
  await v.handle(commit(1, 'Chrome open pannu, YouTube open pannu'));
  expect(agent.calls.slice(2)).toEqual(['early youtube.com', 'append YouTube open pannu']);
  // The final repeats both clauses: nothing is done twice.
  await v.handle(final(1, 'Chrome open pannu, YouTube open pannu')); expect(agent.calls).toHaveLength(4);
});
test('a correction cancels only the segment it negates, and its replacement can start early', async () => {
  const { agent, v } = make();
  await v.handle(commit(1, 'Chrome open pannu')); await v.handle(commit(1, 'Chrome open pannu, YouTube open pannu'));
  const yt = agent.segs.find((s) => /youtube/i.test(s.normalized))!.id;
  await v.handle(final(2, 'YouTube vendam, Google open pannu'));
  const last = agent.calls.at(-1)!; expect(last).toMatch(/^correct /); expect(last).toContain(`cancels ${yt}`);
  expect(agent.calls).toContain('early google.com');
  expect(v.task.byId(yt)?.state).toBe('cancelled');
});
test('words with a risk in a partial wait for the final transcript, and never start early', async () => {
  const { agent, v, log } = make();
  await v.handle(commit(1, 'delete all files pannu'));
  expect(agent.calls).toEqual([]); expect(log.at(-1)).toMatch(/finish/);
  await v.handle(final(1, 'delete all files pannu'));
  expect(agent.calls).toEqual(['instruct delete all files pannu']);
});
test('early start can be turned off', async () => {
  const { agent, v } = make({ earlyStart: false });
  await v.handle(commit(1, 'Chrome open pannu')); expect(agent.calls).toEqual(['instruct Chrome open pannu']);
});
test('typed words go the same way: a typed correction is a correction', async () => {
  const { agent, v } = make();
  await v.typed('open notepad'); await v.typed('no, not notepad, open wordpad');
  expect(agent.calls).toContain('instruct open notepad'); expect(agent.calls.at(-1)).toMatch(/^correct .*cancels x1/);
});
test('a new task ("pudhu task") ends the running one first', async () => {
  const { agent, v } = make({ earlyStart: false });
  await v.typed('open notepad'); await v.typed('pudhu task, calculator open pannu');
  expect(agent.calls).toEqual(['instruct open notepad', 'stop New task', 'instruct pudhu task, calculator open pannu']);
});
test('a hum or noise burst on its own never starts a task (measured on a real recording: "ம்.")', async () => {
  const { agent, v } = make();
  for (const t of ['ம்.', 'hmm', 'Um...', 'ஆ']) await v.handle({ type: 'final', utt: t, raw: t, normalized: t, at: Date.now() } as never);
  expect(agent.calls).toEqual([]);
  await v.typed('ம் Chrome open pannu'); expect(agent.calls).toContain('instruct ம் Chrome open pannu');
});
