import { expect, test, vi } from 'vitest';
import { Ledger, type SegmentLike } from '../../src/main/agent/execution';
import type { EarlyAction, TaskContextLike, UpdateMode } from '../../src/main/agent/orchestrator';
import { mayStartMedia, VoiceSession, type VoiceAgent } from '../../src/main/voice/session';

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
test('TXT: switching between the microphone and the keyboard keeps one task: spoken start, typed follow-up and typed correction of a spoken step', async () => {
  const { agent, v } = make({ earlyStart: false });
  await v.handle(final(1, 'open notepad')); const task = v.task;
  await v.typed('then type hello'); // typed while the spoken task runs: a follow-up, not a new task
  expect(agent.calls).toEqual(['instruct open notepad', 'append then type hello']); expect(v.task).toBe(task);
  const spoken = agent.segs[0].id;
  await v.typed('no, not notepad, open wordpad'); // typed correction of the spoken segment
  expect(agent.calls.at(-1)).toMatch(new RegExp(`^correct .*cancels ${spoken}`)); expect(v.task).toBe(task);
  await v.handle(final(2, 'and save it')); // back to the microphone: still the same task
  expect(agent.calls.at(-1)).toBe('append and save it'); expect(v.task).toBe(task); expect(agent.calls.filter((c) => c.startsWith('instruct'))).toHaveLength(1);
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
test('echo rule: a click or key press in a media window may start sound; other steps and apps do not', () => {
  expect(mayStartMedia('click', 'chrome Lofi beats - YouTube - Google Chrome')).toBe(true);
  expect(mayStartMedia('press', 'Spotify Spotify Premium')).toBe(true);
  expect(mayStartMedia('go', 'chrome YouTube - Google Chrome')).toBe(false);
  expect(mayStartMedia('type', 'chrome YouTube - Google Chrome')).toBe(false);
  expect(mayStartMedia('click', 'notepad Untitled - Notepad')).toBe(false);
});

// ------------------------------------------------------------------ wake session and the owner's mandatory flow
type Opt = { mode?: 'push' | 'wake'; quietMs?: number; now?: () => number };
const makeW = (o: Opt = {}) => {
  const agent = new FakeAgent(), log: string[] = [], sessions: string[] = [], ignored: string[] = [];
  const v = new VoiceSession(agent, {
    heard: () => {}, status: (t) => log.push(t), stopAll: async (why) => { agent.calls.push(`stopAll ${why}`); agent.active = false; },
    options: () => ({ earlyStart: true, private: false }), session: (s) => sessions.push(`${s.open ? 'open' : 'closed'} ${s.reason}`), ignored: (t) => ignored.push(t),
  }, { mode: o.mode ?? 'wake', quietMs: o.quietMs, now: o.now });
  return { agent, v, log, sessions, ignored };
};
/** One utterance as the sidecar sends it: a partial, a commit with the whole clause, the final with punctuation. */
const say = async (v: VoiceSession, utt: number, text: string) => {
  await v.handle(partial(utt, text.replace(/[.!?]$/, '').split(' ').slice(0, -1).join(' ')));
  await v.handle(commit(utt, text.replace(/[.!?]$/, ''))); await v.handle(final(utt, text));
};
const kinds = (v: VoiceSession) => v.task.segments.map((s) => `${s.kind}:${s.normalized.replace(/[.!?]$/, '')}`);

test('owner flow, step by step through a wake session: early starts, follow-ups in one task, stop, nothing twice', async () => {
  let t = 0; const { agent, v, sessions } = makeW({ now: () => t });
  await say(v, 1, 'Hey Spidy, Chrome open pannu.');
  expect(sessions).toEqual(['open wake']); expect(agent.calls).toEqual(['early Chrome', 'instruct Chrome open pannu']);
  const task = v.task.id; t += 4000;
  await say(v, 2, 'YouTube open pannu.');
  expect(agent.calls.slice(2)).toEqual(['early youtube.com', 'append YouTube open pannu']); t += 6000;
  await say(v, 3, 'AI with Thiru channel open pannu.'); t += 9000;
  await say(v, 4, 'Last video play pannu.');
  expect(agent.calls.slice(4)).toEqual(['append AI with Thiru channel open pannu', 'append Last video play pannu']);
  expect(kinds(v)).toEqual(['new:Chrome open pannu', 'follow_up:YouTube open pannu', 'follow_up:AI with Thiru channel open pannu', 'follow_up:Last video play pannu']);
  expect(v.task.id).toBe(task); expect(v.task.goal).toBe('Chrome open pannu');
  await v.handle(partial(5, 'Spidy stop'));
  expect(agent.calls.at(-1)).toBe('stopAll You said stop'); expect(sessions.at(-1)).toBe('closed stop');
  await v.handle(final(5, 'Spidy stop.'));
  expect(agent.calls.filter((c) => c.startsWith('stopAll'))).toHaveLength(1);
  expect(new Set(agent.calls).size).toBe(agent.calls.length); // nothing dispatched twice
});

test('owner flow in ONE breath: clauses are dispatched in order as each becomes stable', async () => {
  const { agent, v } = makeW();
  const p = (text: string) => v.handle({ type: 'partial', utt: 7, seq: 1, committed: '', tentative: text, normalized: text, at: Date.now() });
  await p('Hey Spidy Chrome open pannu');
  await p('Hey Spidy Chrome open pannu YouTube open');
  expect(agent.calls).toEqual(['early Chrome', 'instruct Chrome open pannu']);
  await v.handle(commit(7, 'Hey Spidy Chrome open pannu YouTube open pannu'));
  expect(agent.calls.slice(2)).toEqual(['early youtube.com', 'append YouTube open pannu']);
  await p('Hey Spidy Chrome open pannu YouTube open pannu AI with Thiru channel open pannu last');
  await v.handle(commit(7, 'AI with Thiru channel open pannu'));
  expect(agent.calls.slice(4)).toEqual(['append AI with Thiru channel open pannu']);
  await p('Hey Spidy Chrome open pannu YouTube open pannu AI with Thiru channel open pannu last video play pannu');
  await v.handle(final(7, 'Hey Spidy, Chrome open pannu, YouTube open pannu, AI with Thiru channel open pannu, last video play pannu.'));
  expect(agent.calls.slice(5)).toEqual(['append last video play pannu.']);
  expect(v.task.segments.map((s) => s.kind)).toEqual(['new', 'follow_up', 'follow_up', 'follow_up']);
  await v.handle(partial(8, 'Spidy stop')); expect(agent.calls.at(-1)).toBe('stopAll You said stop');
});

test('owner flow in Tamil script: the Tamil-script names start early too', async () => {
  const { agent, v } = makeW();
  await say(v, 1, 'ஹேய் ஸ்பைடி, குரோம் ஓபன் பண்ணு.');
  await say(v, 2, 'யூடியூப் ஓபன் பண்ணு.');
  expect(agent.calls).toEqual(['early Chrome', 'instruct குரோம் ஓபன் பண்ணு', 'early youtube.com', 'append யூடியூப் ஓபன் பண்ணு']);
  await say(v, 3, 'கடைசி வீடியோ ப்ளே பண்ணு.'); expect(v.task.segments.at(-1)!.kind).toBe('follow_up');
  await v.handle(final(4, 'ஸ்பைடி நிறுத்து')); expect(agent.calls.at(-1)).toBe('stopAll You said stop');
});

test('corrections: "YouTube vendam, Google open pannu" and "Illai, Google open pannu" cancel the YouTube segment', async () => {
  for (const words of ['YouTube vendam, Google open pannu.', 'Illai, Google open pannu.', 'யூடியூப் வேண்டாம், Google open pannu.']) {
    const { agent, v } = makeW({ mode: 'push' });
    await say(v, 1, 'Chrome open pannu.'); await say(v, 2, 'YouTube open pannu.');
    const yt = v.task.segments.find((s) => /youtube/i.test(s.normalized))!.id;
    await say(v, 3, words);
    const last = agent.calls.at(-1)!; expect(last).toMatch(/^correct /); expect(last).toContain(`cancels ${yt}`);
    expect(agent.calls).toContain('early google.com'); expect(v.task.byId(yt)!.state).toBe('cancelled');
    expect(v.task.byId(v.task.segments[0].id)!.state).not.toBe('cancelled'); // Chrome stays
  }
});

test('wake mode: without the wake phrase nothing outside a session is acted on; only "Spidy" and "Hey Spidy" wake', async () => {
  const { agent, v, ignored, sessions } = makeW();
  let n = 0; for (const t of ['Chrome open pannu.', 'hi Spidy, Chrome open pannu.', 'Dey Spidy, Chrome open pannu.', 'ok Spidy Chrome open pannu', 'Spider-Man video play pannu']) await say(v, ++n, t);
  expect(agent.calls).toEqual([]); expect(ignored).toHaveLength(5); expect(sessions).toEqual([]); expect(v.sessionOpen).toBe(false);
  await say(v, ++n, 'Spidy, Notepad open pannu.'); expect(agent.calls).toEqual(['early Notepad', 'instruct Notepad open pannu']);
});

test('wake mode: words after the wake phrase are kept, even when the wake phrase came in an earlier event', async () => {
  const { agent, v } = makeW();
  await v.handle(partial(1, 'Hey')); expect(v.sessionOpen).toBe(false);
  await v.handle(commit(1, 'Hey')); await v.handle(commit(1, 'Spidy Chrome open pannu'));
  expect(v.sessionOpen).toBe(true); expect(agent.calls).toEqual(['early Chrome', 'instruct Chrome open pannu']);
  const b = makeW(); await b.v.handle(final(1, 'ம். Hey Spidy, Notepad open pannu.')); expect(b.agent.calls).toContain('instruct Notepad open pannu.');
  const c = makeW(); await c.v.handle(final(1, 'ஏய் ஸ்பைடி')); expect(c.v.sessionOpen).toBe(true); expect(c.agent.calls).toEqual([]);
  await say(c.v, 2, 'Calculator open pannu.'); expect(c.agent.calls).toContain('instruct Calculator open pannu');
});

test('wake mode: the session closes after the quiet window; speech, SPIDY actions and a running task keep it open', async () => {
  let t = 0; const { agent, v, sessions, ignored } = makeW({ now: () => t, quietMs: 15_000 });
  await v.handle(final(1, 'Hey Spidy')); t = 14_000;
  await say(v, 2, 'Chrome open pannu.'); expect(agent.calls).toContain('instruct Chrome open pannu');
  t = 60_000; expect(v.sessionOpen).toBe(true); // the task is still running
  agent.active = false; v.activity(); t = 74_000; expect(v.sessionOpen).toBe(true);
  t = 75_500; await say(v, 3, 'Notepad open pannu.');
  expect(sessions).toEqual(['open wake', 'closed quiet']); expect(ignored).toEqual(['Notepad open pannu.']);
  expect(agent.calls.filter((c) => /notepad/i.test(c))).toEqual([]);
});

test('wake mode: the quiet timer closes the session by itself', async () => {
  vi.useFakeTimers();
  try {
    const { v, sessions } = makeW({ quietMs: 5000 });
    await v.handle(final(1, 'Spidy')); expect(sessions).toEqual(['open wake']);
    vi.advanceTimersByTime(4000); expect(sessions).toEqual(['open wake']);
    vi.advanceTimersByTime(1500); expect(sessions).toEqual(['open wake', 'closed quiet']);
  } finally { vi.useRealTimers(); }
});

test('wake mode: stop phrases always stop, outside a session and without the wake phrase', async () => {
  for (const words of ['stop', 'Spidy stop', 'நிறுத்து', 'niruthu', 'எல்லாம் நிறுத்து']) {
    const { agent, v } = makeW(); agent.active = true;
    await v.handle(partial(1, words)); expect(agent.calls).toEqual(['stopAll You said stop']);
    await v.handle(final(1, words)); expect(agent.calls).toHaveLength(1);
  }
});

test('wake mode: echo guard can close the session; push mode counts every utterance', async () => {
  const { agent, v, sessions } = makeW();
  await say(v, 1, 'Hey Spidy, YouTube open pannu.'); v.closeSession('closed');
  expect(sessions).toEqual(['open wake', 'closed closed']);
  agent.active = false; await say(v, 2, 'Notepad open pannu.'); expect(agent.calls.some((c) => /notepad/i.test(c))).toBe(false);
  v.setMode('push'); await say(v, 3, 'Notepad open pannu.'); expect(agent.calls.some((c) => /notepad/i.test(c))).toBe(true);
});

test('a follow-up after the task ended continues it (same task, ledger kept) instead of starting over', async () => {
  const { agent, v } = makeW({ mode: 'push' });
  await v.typed('Chrome open pannu'); const id = v.task.id;
  agent.active = false; v.ended('done');
  await v.typed('YouTube open pannu');
  expect(agent.calls.at(-1)).toBe('append YouTube open pannu'); expect(v.task.id).toBe(id); expect(v.task.segments.at(-1)!.kind).toBe('follow_up');
});

test('after Stop the same words start a new task again (they are not a duplicate of the stopped task)', async () => {
  const { agent, v } = makeW({ mode: 'push' });
  await v.typed('Chrome open pannu'); const id = v.task.id;
  await v.handle(partial(1, 'stop'));
  await v.typed('Chrome open pannu');
  expect(agent.calls.filter((c) => c === 'instruct Chrome open pannu')).toHaveLength(2); expect(v.task.id).not.toBe(id);
  expect(v.task.segments.map((s) => s.kind)).toEqual(['new']);
});

// ------------------------------------------------------------------ mandatory scenario with task memory and the resolvers (Agent 3)
import { resolve as resolveNext } from '../../src/main/agent/resolve';
import type { UiElement, WindowInfo } from '../../src/shared/types';
const win = (title: string, process = 'chrome'): WindowInfo => ({ hwnd: 1, title, process, pid: 1, className: '', minimized: false, foreground: true, rect: [0, 0, 1366, 768] });
let ek = 0; const el = (role: string, name: string, extra: Partial<UiElement> = {}): UiElement => ({ id: `e${ek++}`, role, name, rect: [10, 10 + ek * 20, 200, 18], enabled: true, ...extra });
/** A channel's Videos tab as UI Automation lists it in Chrome (shape taken from the real capture: title link, then its age text). */
const videosTab = () => [el('TabItem', 'Home'), el('TabItem', 'Videos', { state: 'selected' }), el('TabItem', 'Shorts'),
  el('Hyperlink', 'Claude Code full tutorial in Tamil', { value: 'https://www.youtube.com/watch?v=aaa' }), el('Text', '1.2K views'), el('Text', '2 days ago'),
  el('Hyperlink', 'Gemini 3 review in Tamil', { value: 'https://www.youtube.com/watch?v=bbb' }), el('Text', '900 views'), el('Text', '9 days ago'),
  el('Hyperlink', 'Top 5 AI tools', { value: 'https://www.youtube.com/watch?v=ccc' }), el('Text', '3 weeks ago')];
/** Plays what the planner would click: the ledger records the click, the next look at the screen shows its page in front. */
const played = (agent: FakeAgent, v: VoiceSession, name: string) => {
  const r = agent.ledger.create({ segmentId: v.task.live().at(-1)!.id, turn: 1, epoch: 1, kind: 'click', target: `Click “${name}”` }); agent.ledger.validate(r.id, 'low'); agent.ledger.start(r.id, 1); agent.ledger.finish(r.id, true, 'clicked');
  v.task.updateApp({ title: `${name} - YouTube - Google Chrome`, process: 'chrome' });
};

test('mandatory scenario: one task from "Hey Spidy, Chrome open pannu" to "Vera video open pannu"; vera video moves the selection; Stop ends it', async () => {
  let t = 0; const { agent, v } = makeW({ now: () => t });
  await say(v, 1, 'Hey Spidy, Chrome open pannu.'); const id = v.task.id; t += 3000;
  expect(resolveNext({ instruction: v.task.current(), elements: [el('Document', 'Text editor')], active: win('notes - Notepad', 'Notepad') }).candidates[0].line).toBe('open "Chrome"');
  await say(v, 2, 'YouTube open pannu.'); t += 3000;
  expect(resolveNext({ instruction: v.task.current(), elements: [el('Edit', 'Address and search bar')], active: win('New Tab - Google Chrome') }).candidates[0].line).toBe('go "youtube.com"');
  await say(v, 3, 'AI with Thiru channel open pannu.'); t += 3000;
  expect(v.task.channelAsked()).toBe('AI with Thiru');
  const results = [el('ComboBox', 'Search', { value: 'AI with Thiru' }), el('Hyperlink', 'AI with Thiru', { value: 'https://www.youtube.com/@aiwiththiru' }), el('Hyperlink', 'ChatGPT tricks', { value: 'https://www.youtube.com/watch?v=zzz' })];
  const ch = resolveNext({ instruction: v.task.current(), elements: results, active: win('AI with Thiru - YouTube - Google Chrome') });
  expect(ch.candidates[0].line).toBe('click #1');
  await say(v, 4, 'Last video play pannu.'); t += 3000;
  const tab = videosTab(), latest = resolveNext({ instruction: v.task.current(), elements: tab, active: win('AI with Thiru - YouTube - Google Chrome'), channel: v.task.channelAsked(), played: v.task.played() });
  expect(latest.candidates[0].line).toBe('click #3'); // the first tile, 2 days ago
  played(agent, v, 'Claude Code full tutorial in Tamil');
  expect(v.task.played()).toEqual(['Claude Code full tutorial in Tamil']); expect(v.task.selection?.kind).toBe('video');
  // On the watch page of that video the same instruction is finished: done is offered first.
  expect(resolveNext({ instruction: v.task.current(), elements: [el('Button', 'Pause (k)')], active: win('Claude Code full tutorial in Tamil - YouTube - Google Chrome'), url: 'https://www.youtube.com/watch?v=aaa', played: v.task.played() }).satisfied).toBeTruthy();
  await say(v, 5, 'Vera video open pannu.'); t += 3000;
  expect(v.task.current()).toMatch(/vera video/i);
  const other = resolveNext({ instruction: v.task.current(), elements: videosTab(), active: win('AI with Thiru - YouTube - Google Chrome'), played: v.task.played() });
  expect(other.intent.kind).toBe('another_video'); expect(other.candidates[0].line).toBe('click #6'); // not the one already played
  played(agent, v, 'Gemini 3 review in Tamil');
  expect(v.task.selection?.name).toBe('Gemini 3 review in Tamil'); expect(v.task.played()).toHaveLength(2);
  expect(v.task.promptBlock()).toContain('video "Gemini 3 review in Tamil"');
  // Every instruction joined the same task, in order: one instruct, then appends.
  expect(v.task.id).toBe(id);
  expect(agent.calls.filter((c) => /^(instruct|append|correct)/.test(c))).toEqual(['instruct Chrome open pannu', 'append YouTube open pannu', 'append AI with Thiru channel open pannu', 'append Last video play pannu', 'append Vera video open pannu']);
  await v.handle(partial(6, 'Stop')); expect(agent.calls.at(-1)).toBe('stopAll You said stop'); expect(v.task.status).toBe('stopped');
});

test('Stop cancels the clause being dispatched AND the clauses queued behind it', async () => {
  const agent = new FakeAgent(); let release: (ok: boolean) => void = () => {};
  const v = new VoiceSession(agent, { heard: () => {}, status: () => {}, stopAll: async (why) => { agent.calls.push(`stopAll ${why}`); agent.active = false; }, options: () => ({ earlyStart: false, private: false }), prepare: () => new Promise<boolean>((ok) => { release = ok; }) });
  void v.handle(final(1, 'Chrome open pannu.')); // waits in prepare (consent / focus check)
  await new Promise((r) => setTimeout(r, 10));
  void v.handle(final(2, 'YouTube open pannu.')); void v.typed('AI with Thiru channel open pannu');
  void v.handle(partial(3, 'stop')); await new Promise((r) => setTimeout(r, 10));
  expect(agent.calls).toEqual(['stopAll You said stop']);
  release(true); await new Promise((r) => setTimeout(r, 50));
  expect(agent.calls).toEqual(['stopAll You said stop']);
  // New words after the stop work again.
  void v.typed('Notepad open pannu'); await new Promise((r) => setTimeout(r, 10)); release(true); await new Promise((r) => setTimeout(r, 30));
  expect(agent.calls.at(-1)).toBe('instruct Notepad open pannu');
});

test('Scenario 3: "Google open pannu" then "YouTube open pannu" updates the task: the newest instruction is planned on the Google page', async () => {
  const { agent, v } = makeW({ mode: 'push' });
  await say(v, 1, 'Google open pannu.'); await say(v, 2, 'YouTube open pannu.');
  expect(agent.calls.filter((c) => /^(instruct|append)/.test(c))).toEqual(['instruct Google open pannu', 'append YouTube open pannu']);
  expect(v.task.current()).toMatch(/YouTube/);
  const r = resolveNext({ instruction: v.task.current(), elements: [el('ComboBox', 'Search')], active: win('Google - Google Chrome') });
  expect(r.candidates[0].line).toBe('go "youtube.com"'); expect(r.satisfied).toBeUndefined();
  // Said as a correction instead, the Google segment is taken back and the replacement is the current instruction.
  const w = makeW({ mode: 'push' }); await say(w.v, 1, 'Google open pannu.'); await say(w.v, 2, 'Google vendam, YouTube open pannu.');
  expect(w.v.task.current()).toMatch(/YouTube open pannu/); expect(w.v.task.personWords()).not.toMatch(/google/i);
});
