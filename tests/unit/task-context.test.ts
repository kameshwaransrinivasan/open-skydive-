import { expect, test } from 'vitest';
import { Ledger } from '../../src/main/agent/execution';
import { CHARS_PER_TOKEN, CONTEXT_TOKENS, TaskContext } from '../../src/main/agent/task-context';
import { classify } from '../../src/main/voice/intent';

const hear = (t: TaskContext, raw: string, normalized = raw, at?: number) => t.add({ raw, normalized, final: true, at }, classify({ raw, normalized, final: true }, t, at));

test('raw, normalized and Qwen\'s command are kept apart; only the person\'s words reach the gate', () => {
  const t = new TaskContext(), a = hear(t, 'chrome open pannu', 'Chrome open pannu');
  t.setCommand(a.segment.id, 'open Chrome');
  const s = t.byId(a.segment.id)!; expect([s.raw, s.normalized, s.command]).toEqual(['chrome open pannu', 'Chrome open pannu', 'open Chrome']);
  expect(t.personWords()).toBe('Chrome open pannu\nchrome open pannu'); expect(t.personWords()).not.toContain('open Chrome');
  expect(t.promptBlock()).toContain('"Chrome open pannu" (heard "chrome open pannu") = "open Chrome"');
});

test('a site named in Tamil script counts as named for the gate', () => {
  const t = new TaskContext(); hear(t, 'யூடியூப் ஓபன் பண்ணு'); expect(t.personWords()).toContain('youtube');
});

test('verification results per action are recorded, replaced on a re-check, and shown in the prompt block', () => {
  const t = new TaskContext(), l = new Ledger(); t.attachLedger(() => l.records);
  hear(t, 'Chrome open pannu'); hear(t, 'YouTube open pannu');
  const a = l.create({ segmentId: t.segments[0].id, turn: 1, epoch: 1, kind: 'open', target: 'Open Chrome' }), b = l.create({ segmentId: t.segments[1].id, turn: 1, epoch: 1, kind: 'go', target: 'Go to youtube.com' });
  t.setVerified(a.id, true, 'Chrome window in front'); t.setVerified(b.id, false, 'page still loading'); t.setVerified(b.id, true, 'YouTube home page');
  expect(t.verified.map((v) => [v.actionId, v.ok])).toEqual([[a.id, true], [b.id, true]]); expect(t.verification(b.id)!.detail).toBe('YouTube home page');
  t.setVerified('a9', null, 'screen not readable');
  t.setApp({ process: 'chrome', title: 'YouTube - Google Chrome', url: 'https://www.youtube.com/' }); t.updateApp({ url: 'https://www.youtube.com/@AIwithThiru' });
  const p = t.promptBlock();
  expect(p).toContain(`Checked on the screen: ${a.id} ok (Chrome window in front); ${b.id} ok (YouTube home page); a9 could not check (screen not readable)`);
  expect(p).toContain('Working in: chrome "YouTube - Google Chrome" at https://www.youtube.com/@AIwithThiru');
});

test('a correction makes the negated segment\'s pending actions obsolete and cancels only its running one; done stays done', () => {
  const t = new TaskContext(), l = new Ledger(); t.attachLedger(() => l.records);
  hear(t, 'Chrome open pannu'); hear(t, 'YouTube open pannu'); const [c, y] = t.segments;
  const done = l.create({ segmentId: c.id, turn: 1, epoch: 1, kind: 'open', target: 'Open Chrome' }); l.validate(done.id, 'low'); l.start(done.id, 1); l.finish(done.id, true, 'ok');
  const pend = l.create({ segmentId: y.id, turn: 1, epoch: 1, kind: 'go', target: 'Go to youtube.com' });
  const r = hear(t, 'YouTube vendam, Google open pannu');
  expect(r.segment.kind).toBe('correction'); expect(r.obsolete).toEqual([pend.id]); expect(r.cancelRunning).toEqual([]);
  expect(t.byId(y.id)!.state).toBe('cancelled'); expect(t.personWords()).not.toMatch(/youtube/i);
  expect(t.corrections).toEqual([{ segmentId: r.segment.id, cancelled: [y.id], replacement: 'Google open pannu' }]);
});

test('after Stop, new words start a new task; after done, a follow-up within 2 minutes continues it', () => {
  let now = 0; const t = new TaskContext(() => now);
  hear(t, 'Chrome open pannu', undefined, now); const first = t.id; t.setStatus('done'); now = 60_000;
  expect(hear(t, 'YouTube open pannu', undefined, now).segment.kind).toBe('follow_up'); expect(t.id).toBe(first);
  t.setStatus('stopped'); now = 70_000;
  const r = hear(t, 'YouTube open pannu', undefined, now); expect(r.started).toBe(true); expect(r.duplicate).toBeUndefined(); expect(t.id).not.toBe(first);
  t.setStatus('done'); now = 70_000 + 3 * 60_000; expect(hear(t, 'Notepad open pannu', undefined, now).started).toBe(true);
});

test('the prompt block stays under its token cap with 30 long segments, many actions and checks', () => {
  const t = new TaskContext(), l = new Ledger(); t.attachLedger(() => l.records);
  for (let i = 0; i < 30; i++) {
    const r = hear(t, `step ${i} ippo indha page-la irukkura ${'romba neelamaana '.repeat(6)}video title-a click pannu`, `click the video titled ${'very long words '.repeat(6)}number ${i}`);
    const a = l.create({ segmentId: r.segment.id, turn: i, epoch: 1, kind: 'click', target: `Click "${'video title '.repeat(8)}${i}"` }); t.setVerified(a.id, i % 3 !== 0, 'the page changed to the video '.repeat(3));
  }
  t.setApp({ process: 'chrome', title: 'x'.repeat(200), url: `https://www.youtube.com/${'p'.repeat(300)}` });
  t.ask('Open the video with sound on?'); t.add({ raw: 'illai, vera video', normalized: 'illai, vera video', final: true }, classify({ raw: 'illai, vera video', normalized: 'illai, vera video', final: true }, t));
  expect(t.segments.length).toBe(31);
  const p = t.promptBlock(); expect(p.length / CHARS_PER_TOKEN).toBeLessThanOrEqual(CONTEXT_TOKENS);
  expect(p).toContain('Goal:'); expect(p).toContain('Checked on the screen:'); expect(p).toContain('number 29'); expect(p).toContain('(correction)'); expect(p).toContain('Waiting for the person'); expect(p).toContain('Earlier:');
  const small = t.promptBlock(300); expect(small.length / CHARS_PER_TOKEN).toBeLessThanOrEqual(300);
});
