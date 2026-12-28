import { expect, test } from 'vitest';
import { TaskContext } from '../../src/main/agent/task-context';
import { classify, correctionMarkers, earlyAction, isComplete, negated, SegmentTracker, splitClauses } from '../../src/main/voice/intent';
import { afterWake, latinNames, startsWithWake, stripWake } from '../../src/main/spidy/language';

/** A task context holding the given steps, each classified by the rules like the live path does. */
const ctx = (...steps: string[]) => { const t = new TaskContext(); for (const s of steps) t.add({ raw: s, normalized: s, final: true }, classify({ raw: s, normalized: s, final: true }, t)); return t; };
const kind = (t: TaskContext, s: string) => classify({ raw: s, normalized: s, final: true }, t);

test('the owner flow is new → follow-up → follow-up → follow-up → stop, in Latin and Tamil script', () => {
  const t = new TaskContext();
  const flow: [string, string][] = [['Hey Spidy, Chrome open pannu.', 'new'], ['YouTube open pannu.', 'follow_up'], ['AI with Thiru channel open pannu.', 'follow_up'], ['Last video play pannu.', 'follow_up']];
  for (const [s, k] of flow) { const c = kind(t, s); expect(c.kind, s).toBe(k); expect(c.unclear).toBeFalsy(); t.add({ raw: s, normalized: s, final: true }, c); }
  expect(kind(t, 'Spidy stop.').kind).toBe('stop');
  const ta = ctx('ஹேய் ஸ்பைடி, குரோம் ஓபன் பண்ணு');
  for (const s of ['யூடியூப் ஓபன் பண்ணு', 'AI with Thiru channel-a open pannu', 'கடைசி வீடியோ ப்ளே பண்ணு', 'last video-a play pannu']) expect(kind(ta, s).kind, s).toBe('follow_up');
  expect(kind(ta, 'ஸ்பைடி நிறுத்து').kind).toBe('stop');
});

test('one breath splits into the four clauses; play and open close a clause in both scripts', () => {
  expect(splitClauses('Hey Spidy Chrome open pannu YouTube open pannu AI with Thiru channel open pannu last video play pannu'))
    .toEqual(['Chrome open pannu', 'YouTube open pannu', 'AI with Thiru channel open pannu', 'last video play pannu']);
  expect(splitClauses('ஹேய் ஸ்பைடி குரோம் ஓபன் பண்ணு யூடியூப் ஓபன் பண்ணு')).toEqual(['குரோம் ஓபன் பண்ணு', 'யூடியூப் ஓபன் பண்ணு']);
  for (const s of ['Last video play pannu', 'யூடியூப் ஓபன்', 'கடைசி வீடியோ ப்ளே பண்ணு', 'YouTube open']) expect(isComplete(s), s).toBe(true);
  expect(isComplete('AI with Thiru channel')).toBe(false);
});

test('the tracker emits each clause of one breath once, in order, as it becomes stable', () => {
  const tr = new SegmentTracker(() => 0), got: string[] = [];
  const p = (text: string) => got.push(...tr.push({ type: 'partial', utt: 1, seq: 1, committed: '', tentative: text, normalized: text, at: 0 }).clauses.map((c) => c.normalized));
  p('Hey Spidy Chrome open pannu'); p('Hey Spidy Chrome open pannu YouTube'); expect(got).toEqual(['Chrome open pannu']);
  p('Hey Spidy Chrome open pannu YouTube open pannu AI'); p('Hey Spidy Chrome open pannu YouTube open pannu AI with');
  expect(got).toEqual(['Chrome open pannu', 'YouTube open pannu']);
  got.push(...tr.push({ type: 'final', utt: 1, raw: 'x', normalized: 'Hey Spidy, Chrome open pannu, YouTube open pannu, AI with Thiru channel open pannu, last video play pannu', at: 0 }).clauses.map((c) => c.normalized));
  expect(got).toEqual(['Chrome open pannu', 'YouTube open pannu', 'AI with Thiru channel open pannu', 'last video play pannu']);
});

test('early starts: Chrome, youtube.com (also from Tamil script); the channel and the video are not started early', () => {
  const e = (s: string, kind: 'new' | 'follow_up' = 'follow_up') => earlyAction({ raw: s, normalized: s, kind });
  expect(e('Chrome open pannu', 'new')).toEqual({ kind: 'open', app: 'Chrome' });
  expect(e('YouTube open pannu')).toEqual({ kind: 'go', address: 'youtube.com' });
  expect(e('யூடியூப் ஓபன் பண்ணு')).toEqual({ kind: 'go', address: 'youtube.com' });
  expect(e('குரோம் ஓபன் பண்ணு', 'new')).toEqual({ kind: 'open', app: 'Chrome' });
  expect(e('AI with Thiru channel open pannu')).toBeNull(); expect(e('Last video play pannu')).toBeNull();
  expect(latinNames('யூடியூப் ஓபன் பண்ணு')).toEqual(['youtube']);
});

test('corrections: vendam, illai, no/not at a clause start, not next to an earlier step, instead', () => {
  const t = ctx('Chrome open pannu', 'YouTube open pannu'), yt = t.segments[1].id, chrome = t.segments[0].id;
  const cases: [string, string, string | undefined][] = [
    ['YouTube vendam, Google open pannu', yt, 'Google open pannu'], ['Illai, Google open pannu', yt, 'Google open pannu'],
    ['YouTube illa, Google open pannu', yt, 'Google open pannu'], ['no, not YouTube, open Google', yt, 'open Google'],
    ['open Google not YouTube', yt, undefined], ['actually Google open pannu', yt, 'Google open pannu'], ['Google open pannu instead', yt, 'Google open pannu'],
    ['Chrome vendam', chrome, undefined], ['யூடியூப் வேண்டாம், Google open pannu', yt, 'Google open pannu'], ['இல்லை, Google open pannu', yt, 'Google open pannu'],
  ];
  for (const [s, target, rep] of cases) {
    const c = kind(t, s); expect(c.kind, s).toBe('correction'); expect(c.cancels, s).toEqual([target]);
    if (rep) expect(c.replacement, s).toBe(rep);
  }
});

test('"not" and "no" in an ordinary instruction are not corrections', () => {
  const t = ctx('Chrome open pannu', 'YouTube open pannu');
  for (const s of ['click the button that is not disabled', 'notepad open pannu', 'type no thanks', 'search for no country for old men', 'select the video that is not a short',
    'do not close YouTube', 'Chrome-la sound illai', 'nothing playing, play pannu', 'note open pannu', 'knowledge video play pannu']) {
    expect(kind(t, s).kind, s).not.toBe('correction');
  }
  expect(kind(t, 'is it not working?').kind).toBe('question');
  expect(correctionMarkers('click the button that is not disabled', t.live())).toEqual([]);
  expect(negated('type no thanks', t.live()).cancels).toEqual([]);
});

test('a correction word with no task running just drops the marker', () => {
  const c = kind(new TaskContext(), 'illai, Chrome open pannu'); expect(c.kind).toBe('new');
});

test('wake phrase: only "Spidy" and "Hey Spidy" (any spelling the engine writes), at the start', () => {
  for (const s of ['Spidy, Chrome open pannu', 'Hey Spidy', 'hey spidey open notepad', 'ஹேய் ஸ்பைடி', 'ஏய் ஸ்பைடி குரோம் ஓபன் பண்ணு', 'ஹே ஸ்வரிடி', 'ம். Hey Spidy, Notepad open pannu', 'Spidy stop'])
    expect(startsWithWake(s), s).toBe(true);
  for (const s of ['Chrome open pannu', 'hi Spidy', 'dey Spidy', 'டேய் ஸ்பைடி', 'ok Spidy', 'Spider-Man video play pannu', 'Spotify open pannu', 'open Chrome, Spidy'])
    expect(startsWithWake(s), s).toBe(false);
  expect(afterWake('Hey Spidy, Chrome open pannu.')).toBe('Chrome open pannu.'); expect(afterWake('Chrome open pannu')).toBeNull();
  expect(stripWake('ம். Hey Spidy, Notepad open pannu')).toBe('Notepad open pannu'); expect(stripWake('Spider-Man video play pannu')).toBe('Spider-Man video play pannu');
});
