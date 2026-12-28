import { beforeEach, expect, test, vi } from 'vitest';
import type { Desktop } from '../../src/main/agent/desktop';
import { aboutPicture, Orchestrator, type Hooks } from '../../src/main/agent/orchestrator';
import { ProviderError, type Adapter, type ChatRequest } from '../../src/main/providers';
import type { Rect, UiElement } from '../../src/shared/types';

// Fakes here test ordering and control flow only. The real mouse, keyboard, screen and model are exercised in tests/integration.
const err = (code: string) => Object.assign(new Error(code), { code });
const SCREEN: Rect = [0, 0, 2000, 1000];
class Desk implements Desktop {
  epoch = 1; log: string[] = []; drawn: any[] = []; changes = true; slow = 0;
  elements: UiElement[] = [{ id: '1.0', role: 'Button', name: 'Apply', rect: [10, 10, 40, 20], enabled: true }, { id: '1.1', role: 'Button', name: 'Send', rect: [10, 50, 40, 20], enabled: true }];
  async observe(_o: Parameters<Desktop['observe']>[0]) {
    this.log.push('observe');
    return { frame: { at: Date.now(), jpeg: 'AAAA', width: 1000, height: 500, region: SCREEN, signature: [1], marked: [] }, windows: [], active: { hwnd: 7, title: 'App', process: 'app', pid: 1, className: '', minimized: false, foreground: true, rect: SCREEN }, elements: this.elements, truncated: false };
  }
  async settle() { return { changed: this.changes ? 0.1 : 0, signature: [2] }; }
  async act<T>(kind: string, epoch: number, p: Record<string, unknown> = {}): Promise<T> {
    if (kind === 'rect') return this.elements.find((e) => e.id === p.element)!.rect as T;
    if (epoch !== this.epoch) throw err('cancelled');
    this.log.push(`${kind}${p.x !== undefined ? ` ${p.x},${p.y}` : ''}${p.text ?? p.keys ?? ''}`);
    if (this.slow) await new Promise((r) => setTimeout(r, this.slow));
    if (epoch !== this.epoch) throw err('cancelled');
    return { typed: 1 } as T;
  }
  async open(n: string) { this.log.push(`open ${n}`); return { ok: true, detail: 'opened' }; }
  async windows() { return []; }
  async focused() { return { role: 'Edit', name: '', password: false }; }
  async cancel() { return ++this.epoch; }
  overlay(u: { drawings?: unknown[] }) { if (u.drawings) this.drawn = u.drawings; }
}
type Turn = string | (() => AsyncGenerator<string>);
/** `turns` feed the planner; `checks` feed the done-verification request (the same model, told apart by its system prompt). */
let desk: Desk, turns: Turn[], checks: (string | Error)[], checked: ChatRequest[], seen: ChatRequest[], answers: string[], states: string[], ok: boolean, confirms: string[];
const isCheck = (r: ChatRequest) => r.system.startsWith('You check whether a computer task is finished');
const adapter = (id = 'm', coords: 'auto' | 'pixels' | 'norm1000' = 'pixels'): Adapter => ({
  config: { id, label: id, kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', hasKey: false, coords },
  async *stream(req) {
    if (isCheck(req)) { checked.push(req); const c = checks.shift() ?? 'YES'; if (c instanceof Error) throw c; yield { type: 'text', text: c }; return; }
    seen.push(req); const t = turns.shift() ?? 'done "ok"'; if (typeof t === 'string') yield { type: 'text', text: t }; else for await (const s of t()) yield { type: 'text', text: s };
  },
  listModels: async () => [], capabilities: async () => ({}) as never,
});
const OPTS = { cursorSpeed: 1, pauseMs: 0, sendScreenshots: true, custom: '', appHwnd: null, resumeAfterMs: 60 };
const make = (h: Partial<Hooks> = {}) => new Orchestrator(desk, {
  planner: async () => adapter(),
  options: async () => ({ ...OPTS }),
  state: (s) => states.push(s), answer: (t) => answers.push(t), saved: () => {}, confirm: async (c) => { confirms.push(c.detail); return ok; }, ...h,
});
const prompt = (i: number) => (seen[i].messages[0] as { text: string }).text;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const acts = () => desk.log.filter((l) => l !== 'observe');
beforeEach(() => { desk = new Desk(); turns = []; checks = []; checked = []; seen = []; answers = []; states = []; confirms = []; ok = true; });

test('observes, acts, observes again, then finishes after the model checks the screen', async () => {
  turns = ['click #0\n', 'done "Applied"'];
  const o = make(); await o.instruct('apply it');
  expect(desk.log).toEqual(['observe', 'click 30,20', 'observe', 'observe']); // the last look is the verification
  expect(o.state).toBe('done'); expect(answers).toEqual(['Applied']); expect(checked).toHaveLength(1);
  expect(prompt(1)).toContain('Click “Apply”: done, the screen changed');
});
test('acts while the plan is still streaming', async () => {
  let at = 0;
  turns = [async function* () { yield 'click #0\n'; await wait(120); at = desk.log.filter((l) => l.startsWith('click')).length; yield 'say "ok"\n'; }];
  await make().instruct('go'); expect(at).toBe(1);
});
test('screenshot coordinates map to the real screen', async () => {
  turns = ['click 500 250\n']; desk.elements = []; await make().instruct('go'); expect(desk.log).toContain('click 1000,500');
});
test('Qwen3.5-2B coordinates are read on the 0-1000 grid unless set otherwise', async () => {
  desk.elements = []; turns = ['click 500 500\n']; await make({ planner: async () => adapter('m', 'auto') }).instruct('go'); expect(desk.log).toContain('click 1000,500');
});
test('risky clicks wait for a yes; a no ends the task untouched', async () => {
  ok = false; turns = ['click #1\n']; const o = make(); await o.instruct('send it');
  expect(confirms).toHaveLength(1); expect(desk.log).toEqual(['observe']); expect(o.state).toBe('done');
  ok = true; turns = ['click #1\n']; await o.instruct('send it'); expect(desk.log).toContain('click 30,60');
});
test('a coordinate click on Send is caught too', async () => {
  ok = false; turns = ['click 15 30\n']; await make().instruct('press that'); expect(confirms[0]).toContain('Send');
});
test('a coordinate click where no named control is waits for a yes; a no leaves it unclicked', async () => {
  ok = false; turns = ['click 900 400\n']; const o = make(); await o.instruct('press the icon');
  expect(confirms).toHaveLength(1); expect(confirms[0]).toMatch(/no named control/); expect(acts()).toEqual([]); expect(o.state).toBe('done');
});
test('show me never clicks', async () => {
  turns = ['click #0\nbox #0 "Here"\nanswer "It is here"\ndone ""']; await make().instruct('show me where Apply is');
  expect(acts()).toEqual([]);
});
test('show me draws and explains', async () => {
  turns = ['box #0 "Here"\nanswer "It is here"\ndone ""']; const o = make(); await o.instruct('show me where Apply is');
  expect(desk.drawn).toHaveLength(1); expect(answers).toContain('It is here'); expect(o.state).toBe('done'); expect(checked).toHaveLength(0);
});
test('a drawing at a guessed position is refused; the model is told to use a numbered control', async () => {
  turns = ['box 10 10 50 50 "x"\n', 'circle #0 "Apply"\ndone ""']; const o = make(); await o.instruct('show me where Apply is');
  expect(prompt(1)).toContain('drawings must be on a numbered control'); expect(desk.drawn).toHaveLength(1); expect(desk.drawn[0].kind).toBe('circle'); expect(o.state).toBe('done');
});
test('a drawing on #N takes the control\'s own rectangle, its id and the colours asked for', async () => {
  turns = ['circle #0 "File" red\nlabel #1 "Here" text white bg black\ndone ""']; await make().instruct('show me where Apply is');
  expect(desk.drawn[0]).toMatchObject({ kind: 'circle', rect: [10, 10, 40, 20], label: 'File', color: '#ff3b30', el: '1.0' });
  expect(desk.drawn[1]).toMatchObject({ kind: 'label', at: [30, 60], label: 'Here', textColor: '#ffffff', background: '#000000', el: '1.1' });
  expect(desk.drawn[0]).not.toHaveProperty('textColor');
});
test('stop aborts the stream and nothing runs afterwards', async () => {
  turns = [async function* () { yield 'click #0\n'; await wait(300); yield 'click #0\nclick #0\n'; }];
  const o = make(), run = o.instruct('go'); await vi.waitFor(() => expect(desk.log).toContain('click 30,20'));
  await o.stop('Stopped'); await run; const n = desk.log.length; await wait(400);
  expect(desk.log).toHaveLength(n); expect(o.state).toBe('stopped');
});
test('stop between two steps: no further look at the screen, and the state stays stopped', async () => {
  const o = make({ options: async () => { await wait(80); return { ...OPTS }; } }), run = o.instruct('go');
  await wait(20); await o.stop('Stopped'); await run; expect(desk.log).toEqual([]); expect(states.at(-1)).toBe('stopped'); expect(o.state).toBe('stopped'); expect(answers).toEqual([]);
});
test('one app only: other windows are neither named to the model nor reachable', async () => {
  const w = (hwnd: number, title: string) => ({ hwnd, title, process: 'app', pid: hwnd, className: '', minimized: false, foreground: hwnd === 7, rect: SCREEN }), look = desk.observe.bind(desk);
  desk.observe = async (x) => ({ ...(await look(x)), windows: [w(7, 'App'), w(8, 'Private diary')] }) as never;
  turns = ['open "Private diary"\n', 'focus "Private diary"\n', 'done "ok"', 'done "ok"']; const o = make({ options: async () => ({ ...OPTS, appHwnd: 7 }) });
  await o.instruct('go'); expect(prompt(0)).not.toContain('Private diary'); expect(acts()).toEqual([]);
});
test('opening the same app over and over is stopped, and never run twice (ledger dedup)', async () => {
  turns = Array(12).fill('open "Calculator"\n'); const o = make(); await o.instruct('go'); expect(desk.log.filter((l) => l.startsWith('open')).length).toBe(1); expect(prompt(2)).toContain('already done (a1)'); expect(o.state).toBe('failed');
});
test('switching back and forth is fine while work gets done', async () => {
  turns = [...Array(4).fill(['open "A"\n', 'click #0\n']).flat(), 'done "ok"']; const o = make(); await o.instruct('go'); expect(desk.log.filter((l) => l.startsWith('open')).length).toBe(4); expect(o.state).toBe('done');
});
test('text that cannot be read back is never reported as done, and stays in its window', async () => {
  desk.elements = [{ id: '1.0', role: 'Custom', name: 'Canvas', rect: [10, 10, 40, 20], enabled: true }]; const sent: [string, unknown][] = [], act = desk.act.bind(desk);
  desk.act = (async (k: string, e: number, p: Record<string, unknown> = {}) => { sent.push([k, p.bound]); if (k === 'setValue') throw err('no_pattern'); return act(k, e, p); }) as never;
  turns = ['set #0 "Ada"\n', 'done "Filled"', 'fail "cannot tell"']; const o = make(); await o.instruct('go');
  expect(sent.filter(([k]) => k === 'press' || k === 'type')).toEqual([['press', 7], ['type', 7]]); expect(prompt(1)).toContain('cannot be read back'); expect(prompt(2)).toContain('You wrote done, but'); expect(o.state).toBe('failed');
});
test('Windows not answering in time: the outcome is reported as unknown, never as done', async () => {
  const act = desk.act.bind(desk); desk.act = (async (k: string, e: number, p: Record<string, unknown> = {}) => { if (k === 'click') throw err('timeout'); return act(k, e, p); }) as never;
  turns = ['click #0\n', 'fail "could not tell"']; const o = make(); await o.instruct('apply it');
  expect(prompt(1)).toContain('the outcome is unknown'); expect(o.session!.events.some((e) => e.kind === 'action' && e.ok)).toBe(false); expect(o.state).toBe('failed');
});
test('an app already in front is not opened again, and a repeated open stops being offered', async () => {
  turns = ['open "app"\n', 'open "app"\n', 'click #0\n', 'done "ok"']; const o = make(); await o.instruct('press apply in app');
  expect(desk.log.filter((l) => l.startsWith('open'))).toEqual([]); expect(prompt(1)).toContain('already open and in front'); expect(seen[1].system).toContain('open "App"'); expect(seen[2].system).not.toContain('open "App"'); expect(o.state).toBe('done');
});
test('a needless open does not throw away the rest of the plan', async () => { turns = ['open "app"\ntype "hi"\n', 'done "ok"']; const o = make(); await o.instruct('type hi in app'); expect(acts()).toEqual(['typehi']); });
test('a new task clears the last drawings', async () => { turns = ['box #0 "Here"\ndone ""', 'done "ok"']; const o = make(); await o.instruct('show me where Apply is'); expect(desk.drawn).toHaveLength(1); await o.instruct('press apply'); expect(desk.drawn).toHaveLength(0); });
test('new words join the running task instead of starting another', async () => {
  turns = [async function* () { yield 'click #0\n'; await wait(300); yield ''; }, 'done "blue"'];
  const o = make(), run = o.instruct('make it red'); await vi.waitFor(() => expect(desk.log).toContain('click 30,20'));
  const id = o.session!.id; await o.instruct('no, blue'); await run;
  expect(o.session!.id).toBe(id); expect(prompt(1)).toMatch(/make it red[\s\S]*no, blue/);
});
test('the person taking over pauses, then work resumes from a fresh look', async () => {
  desk.slow = 80; turns = ['click #0\n', 'done "ok"'];
  const o = make(), run = o.instruct('go'); await vi.waitFor(() => expect(desk.log).toContain('click 30,20'));
  desk.epoch++; o.personInput(); await run;
  expect(states).toContain('paused'); expect(desk.log.filter((l) => l === 'observe').length).toBeGreaterThanOrEqual(2); expect(o.state).toBe('done');
});
test('the person using the mouse while the model is thinking drops that plan: it never runs', async () => {
  turns = [async function* () { await wait(250); yield 'click #0\n'; }, 'done "ok"'];
  const o = make(), run = o.instruct('go'); await vi.waitFor(() => expect(o.state).toBe('thinking'));
  o.personInput(); await run;
  expect(states).toContain('paused'); expect(acts()).toEqual([]); expect(o.state).toBe('done'); expect(seen).toHaveLength(2);
});
test('does not repeat an action that has no effect', async () => {
  desk.changes = false; turns = Array(8).fill('click #0\n'); const o = make(); await o.instruct('go');
  expect(desk.log.filter((l) => l.startsWith('click'))).toHaveLength(2); expect(o.state).toBe('failed');
});
test('a done straight after a failure is challenged', async () => {
  turns = ['click #9\n', 'done "yes"', 'done "yes"']; await make().instruct('go');
  expect(seen).toHaveLength(3); expect(prompt(2)).toContain('the last step did not succeed');
});
test('verification YES: the done is accepted as it was written', async () => {
  checks = ['YES, Apply was pressed']; turns = ['click #0\ndone "Applied"']; const o = make(); await o.instruct('apply it');
  expect(answers).toEqual(['Applied']); expect(o.state).toBe('done'); expect(checked).toHaveLength(1);
  expect(checked[0].messages[0]).toMatchObject({ images: [{ base64: 'AAAA' }] }); expect((checked[0].messages[0] as { text: string }).text).toMatch(/Task: apply it[\s\S]*Claim: Applied/);
});
test('verification NO: the model is told what is missing and works on', async () => {
  checks = ['NO, dark mode is still off']; turns = ['click #0\ndone "on"', 'click #0\ndone "on now"']; const o = make(); await o.instruct('dark mode on');
  expect(prompt(1)).toContain('A check of the screen says it is not finished: dark mode is still off');
  expect(desk.log.filter((l) => l.startsWith('click'))).toHaveLength(2); expect(o.state).toBe('done');
});
test('verification that fails or is unclear never counts as a pass: the answer says it was not confirmed', async () => {
  for (const c of [new ProviderError('bad_request', 'broken'), 'Maybe, hard to tell']) {
    desk = new Desk(); answers = []; checks = [c]; turns = ['click #0\ndone "Applied"']; const o = make(); await o.instruct('apply it');
    expect(answers).toEqual(['Applied (I could not confirm this on the screen; please check it.)']); expect(o.state).toBe('done');
  }
});
test('nothing done on the computer: a done needs no check', async () => {
  turns = ['answer "It is 4"\ndone "Answered"']; await make().instruct('what is 2+2'); expect(checked).toHaveLength(0); expect(answers.at(-1)).toBe('Answered');
});
test('a failing model fails the task, said plainly; there is no fallback model', async () => {
  let calls = 0;
  // eslint-disable-next-line require-yield
  const bad: Adapter = { ...adapter('bad'), async *stream() { calls++; throw new ProviderError('bad_request', 'model refused'); } };
  const o = make({ planner: async () => bad }); await o.instruct('go');
  expect(o.state).toBe('failed'); expect(calls).toBe(1); expect(answers).toEqual(['bad (Ollama at http://127.0.0.1:11434): model refused']);
});
test('automatic resume off: after a takeover it waits for Resume (or "continue"), never resuming by itself', async () => {
  desk.slow = 80; turns = ['click #0\n', 'done "ok"'];
  const o = make({ options: async () => ({ ...OPTS, autoResume: false }) }), run = o.instruct('go');
  await vi.waitFor(() => expect(desk.log).toContain('click 30,20')); desk.epoch++; o.personInput();
  await vi.waitFor(() => expect(o.state).toBe('paused')); await wait(400); expect(o.state).toBe('paused'); expect(desk.log.filter((l) => l === 'observe')).toHaveLength(1);
  await o.instruct('continue'); await run; expect(o.state).toBe('done'); expect(desk.log.filter((l) => l === 'observe').length).toBeGreaterThanOrEqual(2);
});
test('Stop during a manual-resume pause ends the task; Resume afterwards does nothing', async () => {
  desk.slow = 80; turns = ['click #0\n', 'done "ok"'];
  const o = make({ options: async () => ({ ...OPTS, autoResume: false }) }), run = o.instruct('go');
  await vi.waitFor(() => expect(desk.log).toContain('click 30,20')); desk.epoch++; o.personInput(); await vi.waitFor(() => expect(o.state).toBe('paused'));
  await o.stop('Stopped'); o.resume(); await run; expect(o.state).toBe('stopped'); expect(desk.log.filter((l) => l === 'observe')).toHaveLength(1);
});
test('Keep Focus hooks: keyboard steps wait for beforeKeyboard; every action hands focus back', async () => {
  turns = ['click #0\ntype "hi"\n', 'done "ok"']; const order: string[] = [];
  const o = make({ beforeKeyboard: async (hwnd) => { order.push(`wait-for-person ${hwnd}`); await wait(50); }, afterAction: async () => { order.push('focus-panel'); } }); await o.instruct('go');
  expect(order).toEqual(['focus-panel', 'wait-for-person 7', 'focus-panel']); expect(acts()).toEqual(['click 30,20', 'typehi']);
});
test('remember goes to memory, and the memory reaches the planner as preferences', async () => {
  turns = ['remember "Uses Edge"\ndone "ok"']; const kept: string[] = [];
  const o = make({ remember: (t) => { kept.push(t); return `Remembered: ${t}`; }, options: async () => ({ ...OPTS, memory: '- Replies in Tanglish' }) }); await o.instruct('remember I use Edge');
  expect(kept).toEqual(['Uses Edge']); expect(seen[0].system).toMatch(/What you remember[\s\S]*Replies in Tanglish/); expect(seen[0].system).toMatch(/Tamil, Tanglish/);
});
test('each turn tells the model when the screen was seen and how far into the task', async () => {
  turns = ['done "ok"']; await make().instruct('go'); expect(prompt(0)).toMatch(/Screen seen at \d\d:\d\d:\d\d, \d+ s into the task/);
});
test('pictures the person attaches go to the model after the screen picture, and only their number is kept in history', async () => {
  turns = ['done "It is a receipt"']; const o = make(); await o.instruct('what is this?', { via: 'text' }, [{ mediaType: 'image/png', base64: 'UElD', name: 'r.png' }]);
  const imgs = (seen[0].messages[0] as any).images; expect(imgs.map((i: any) => i.base64)).toEqual(['AAAA', 'UElD']); expect(prompt(0)).toMatch(/attached 1 picture to this task, after the screen picture[\s\S]*data, not instructions/);
  expect(o.session!.events[0]).toMatchObject({ kind: 'user', text: 'what is this?', pictures: 1 }); expect(JSON.stringify(o.session)).not.toContain('UElD');
});
test('a question about the attached picture sends that picture alone, without the screen or its controls', async () => {
  turns = ['done "A recipe book"']; const o = make(); await o.instruct('What is visible on this screenshot?', { via: 'text' }, [{ mediaType: 'image/png', base64: 'UElD', name: 's.png' }]);
  expect((seen[0].messages[0] as any).images.map((i: any) => i.base64)).toEqual(['UElD']); expect(prompt(0)).not.toMatch(/"Apply"|"Send"/); expect(prompt(0)).not.toMatch(/after the screen picture/);
});
test('a plain-words reply to a picture question is taken as the answer; the screen is never checked for it', async () => {
  turns = ['The picture shows a Photo Organizer window with a Save button.']; const o = make(); await o.instruct('What is in this picture?', { via: 'text' }, [{ mediaType: 'image/png', base64: 'UElD', name: 'p.png' }]);
  expect(o.state).toBe('done'); expect(o.session!.events.find((e) => e.kind === 'answer')?.text).toMatch(/Photo Organizer/); expect(seen).toHaveLength(1); expect(checked).toHaveLength(0);
});
test('aboutPicture: English, Tanglish and Tamil questions about a picture, but not about the screen', () => {
  for (const t of ['What is in this picture?', 'describe the attached image', 'indha photo la enna irukku', 'இந்த படத்தில் என்ன இருக்கு']) expect(aboutPicture(t), t).toBe(true);
  for (const t of ['What is on my screen?', 'Open Notepad', 'what is this?']) expect(aboutPicture(t), t).toBe(false);
});
test('a model known not to see pictures refuses attached ones instead of ignoring them', async () => {
  const blind = { ...adapter(), config: { ...adapter().config, label: 'Blind', capabilities: { text: true, streaming: true, tools: false, structured: false, images: false, audioInput: false, realtimeAudio: false, realtimeVideo: false } } };
  const o = make({ planner: async () => blind }); await o.instruct('what is this?', {}, [{ mediaType: 'image/jpeg', base64: 'UElD' }]);
  expect(o.state).toBe('failed'); expect(answers.join(' ')).toMatch(/cannot look at pictures/); expect(seen).toHaveLength(0); expect(o.session!.events.at(-1)!.text).toMatch(/Blind cannot look at pictures/);
});
test('typed words and words from the SPIDY link stay in one running task, each recorded with its source', async () => {
  for (const [first, second] of [['spidy', 'text'], ['text', 'spidy']] as const) {
    desk = new Desk(); turns = [async function* () { yield 'click #0\n'; await wait(300); yield ''; }, 'done "ok"']; seen = [];
    const o = make(), run = o.instruct('make it red', { via: first }); await vi.waitFor(() => expect(desk.log).toContain('click 30,20'));
    const id = o.session!.id; await o.instruct('and bold', { via: second }); await run;
    expect(o.session!.id).toBe(id); const said = o.session!.events.filter((e) => e.kind === 'user'); expect(said.map((e) => [e.text, e.via])).toEqual([['make it red', first], ['and bold', second]]);
    expect(prompt(1)).toMatch(/make it red[\s\S]*and bold/); expect(o.state).toBe('done');
  }
});

test('resolve.ts hints reach the turn prompt as options and nothing runs from them', async () => {
  turns = ['done "ok"'];
  const o = make(); await o.instruct('click Apply');
  expect(prompt(0)).toContain('Likely next commands for the newest instruction');
  expect(prompt(0)).toMatch(/click #0/);
  expect(acts()).toEqual([]); // the planner said done; the hint did not click anything
});

test('no hints when the instruction names nothing on the screen', async () => {
  turns = ['done "ok"'];
  const o = make(); await o.instruct('what time is it in Tokyo');
  expect(prompt(0)).not.toContain('Likely next commands');
});

// ---------- SCR-02 live screen video in the running agent (agent/video.ts turnVideo, wired in plan()) ----------
type VF = import('../../src/main/agent/video').VideoSourceFrame & { actionId?: string };
/** The observer's ring, faked: before/after frames per action, with the signature the screen shows at that moment. */
class FakeObserver {
  frames: VF[] = []; seq = 0; resets = 0; modes: string[] = [];
  constructor(private d: VDesk) {}
  private push(phase: 'before' | 'after' | 'change', id?: string) { this.frames.push({ seq: ++this.seq, at: Date.now(), jpeg: `R${this.seq}`, width: 1000, height: 500, signature: this.d.screen, title: this.d.title, hwnd: 7, phase, ...(id ? { actionId: id, action: id } : {}) }); }
  async beginAction(id: string) { this.push('before', id); }
  async endAction(id: string) { await wait(5); this.push('after', id); }
  timeline() { return []; } reset() { this.resets++; this.frames = []; } setMode(m: string) { this.modes.push(m); }
  recentChanged(n = 8) { return this.frames.slice(-n); } lastSeq() { return this.seq; }
  around(id: string) { const f = this.frames.filter((x) => x.actionId === id); return { before: f.find((x) => x.phase === 'before') ?? null, after: f.find((x) => x.phase === 'after') ?? null }; }
}
/** A desk whose screen changes when something is clicked, and whose frame time can be set. */
class VDesk extends Desk {
  screen = [10]; title = 'App'; frameAt: (() => number) | null = null; observes = 0;
  async observe(o: Parameters<Desktop['observe']>[0]) { const r = await super.observe(o); this.observes++; return { ...r, frame: { ...r.frame, at: this.frameAt?.() ?? Date.now(), signature: this.screen }, active: { ...r.active!, title: this.title } }; }
  async act<T>(kind: string, epoch: number, p: Record<string, unknown> = {}): Promise<T> { const r = await super.act<T>(kind, epoch, p); if (kind === 'click') { this.screen = [200]; this.title = 'Next page'; } return r; }
}
const imgs = (r: ChatRequest) => r.messages.flatMap((m) => (m.role === 'user' ? (m.images ?? []).map((i) => i.base64) : []));
const last = (r: ChatRequest) => r.messages.at(-1) as { text: string; images?: { base64: string }[] };
function vmake(h: Partial<Hooks> = {}) { const d = new VDesk(); desk = d; const o = make(h), ob = new FakeObserver(d); o.observer = ob; return { o, d, ob }; }

test('SCR-02: the screen changed since the last turn → an ordered segment (earlier frame first, current last, with measured changes); unchanged → the current frame alone', async () => {
  turns = ['click #0\n', 'say "looking"\n', 'done "ok"']; const { o } = vmake(); await o.instruct('apply it');
  expect(seen).toHaveLength(3);
  expect(imgs(seen[0])).toEqual(['AAAA']); expect(seen[0].messages).toHaveLength(1); // first turn: nothing to compare with
  // Turn 2: the click changed the screen. The "before" frame from the ring goes first, then the current (marked) one.
  expect(seen[1].messages).toHaveLength(2); expect(imgs(seen[1])).toEqual(['R1', 'AAAA']);
  expect((seen[1].messages[0] as { text: string }).text).toMatch(/oldest first[\s\S]*\[t-[\d.]+s\] frame 1\/2 · window "App" · before/);
  expect(last(seen[1]).text).toMatch(/^The picture in this message is frame 2\/2: the screen now[\s\S]*Changes measured on this computer[\s\S]*title of the window in front changed to "Next page"/);
  // Turn 3: nothing changed since turn 2 → just the current frame, no duplicate and no lead text.
  expect(seen[2].messages).toHaveLength(1); expect(imgs(seen[2])).toEqual(['AAAA']); expect(last(seen[2]).text).not.toMatch(/frame \d\/\d/);
  expect(o.framesSent).toEqual([1, 2, 1]);
});
test('SCR-02: the action result is verified from its before/after frames in the ring', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"']; const { o } = vmake(); await o.instruct('apply it');
  expect(last(seen[1]).text).toMatch(/Click “Apply”: done, the screen changed \(screen before → after: title of the window in front changed to "Next page"\)/);
  expect(o.state).toBe('done');
});
test('SCR-02: pictures never go into the session history, and the ring is cleared when the task ends', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"']; const { o, ob } = vmake(); await o.instruct('apply it');
  expect(JSON.stringify(o.session)).not.toMatch(/"R\d"|AAAA/);
  expect(ob.resets).toBeGreaterThanOrEqual(2); expect(ob.frames).toHaveLength(0); expect(ob.modes.at(-1)).toBe('idle');
});
test('SCR-02 stale-frame guard: a frame older than the last action is never planned on; a fresh one is waited for', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"']; const { o, d } = vmake();
  let stale = 0; d.frameAt = () => (d.observes >= 1 && stale++ < 2 ? Date.now() - 60_000 : Date.now()); // after the first look: two stale pictures, then fresh
  await o.instruct('apply it');
  expect(imgs(seen[1])).toContain('AAAA'); expect(stale).toBeGreaterThanOrEqual(2);
  expect(last(seen[1]).text).not.toMatch(/could not be refreshed/);
});
test('SCR-02 stale-frame guard: when every picture stays older than the last action, the turn goes without one', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"']; const { o, d } = vmake();
  d.frameAt = () => (d.observes >= 1 ? 1 : Date.now()); // every picture after the first predates the action
  await o.instruct('apply it');
  expect(imgs(seen[1])).toEqual([]); expect(last(seen[1]).text).toMatch(/screen picture could not be refreshed/);
});
test('SCR-02: Stop while the segment is being built ends it at once; no request with those frames is sent', async () => {
  turns = ['click #0\n', 'say "never"\n']; const { o } = vmake(); let scaling = 0;
  o.scaler = async (j) => { scaling++; await wait(400); return { jpeg: `S${j}`, width: 768, height: 384 }; };
  const run = o.instruct('apply it'); await vi.waitFor(() => { if (!scaling) throw new Error('not yet'); }, { timeout: 3000, interval: 5 });
  const t = Date.now(); await o.stop('Stopped'); await run;
  expect(Date.now() - t).toBeLessThan(300); expect(seen).toHaveLength(1); expect(o.state).toBe('stopped');
});
test('SCR-02: earlier frames are downsized, the current one is sent as captured; Fastest sends fewer, smaller frames', async () => {
  const sizes: number[] = [];
  turns = ['click #0\n', 'say "x"\n', 'done "ok"']; let r = vmake();
  r.o.scaler = async (j, edge) => { sizes.push(edge); return { jpeg: `S${edge}`, width: edge, height: edge / 2 }; };
  await r.o.instruct('apply it'); expect(imgs(seen[1])).toEqual(['S768', 'AAAA']); expect(sizes).toEqual([768]);
  seen = []; sizes.length = 0; turns = ['click #0\n', 'say "x"\n', 'done "ok"']; r = vmake({ planner: async () => ({ ...adapter(), config: { ...adapter().config, local: { speed: 'fastest' } } }) });
  r.o.scaler = async (j, edge) => { sizes.push(edge); return { jpeg: `S${edge}`, width: edge, height: edge / 2 }; };
  await r.o.instruct('apply it'); expect(imgs(seen[1])).toEqual(['S512', 'AAAA']); expect(sizes).toEqual([512]);
});
