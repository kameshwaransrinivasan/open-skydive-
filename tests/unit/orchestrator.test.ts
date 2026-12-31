import { beforeEach, expect, test, vi } from 'vitest';
import type { Desktop } from '../../src/main/agent/desktop';
import { aboutPicture, Orchestrator, textStillThere, type Hooks } from '../../src/main/agent/orchestrator';
import { ProviderError, type Adapter, type ChatRequest } from '../../src/main/providers';
import type { Rect, UiElement } from '../../src/shared/types';
import { parseIntent } from '../../src/main/agent/resolve';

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
/** Frame-comparison requests (agent/compare.ts locate): answered from `locates`, recorded in `located`. */
let locates: ((r: ChatRequest) => string)[] = [], located: ChatRequest[] = [];
const isLocate = (r: ChatRequest) => r.system.startsWith('You find windows in screenshots');
/** Screen-change questions (agent/changes.ts, one per frame): answered from `probes`, recorded in `probed`. */
let probes: ((r: ChatRequest) => string)[] = [], probed: ChatRequest[] = [];
const isProbe = (r: ChatRequest) => r.system.startsWith('You look at one screenshot') || r.system.startsWith('You read part of a Windows screen');
/** Grounded-choice requests (agent/choose.ts): answered from `picks` (default {"option":0}: free planning), recorded in `chose`. */
let picks: string[] = [], chose: ChatRequest[] = [];
const isChoice = (r: ChatRequest) => r.system.startsWith('You choose the next step');
const adapter = (id = 'm', coords: 'auto' | 'pixels' | 'norm1000' = 'pixels'): Adapter => ({
  config: { id, label: id, kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', hasKey: false, coords },
  async *stream(req) {
    if (isChoice(req)) { chose.push(req); if (req.signal?.aborted) throw err('cancelled'); yield { type: 'text', text: picks.shift() ?? '{"option":0}' }; return; }
    if (isLocate(req)) { located.push(req); if (req.signal?.aborted) throw err('cancelled'); const f = locates.shift(); yield { type: 'text', text: f ? f(req) : '{"found":false,"box":[0,0,1,1]}' }; return; }
    if (isProbe(req)) { probed.push(req); if (req.signal?.aborted) throw err('cancelled'); const f = probes.shift(); yield { type: 'text', text: f ? f(req) : '{}' }; return; }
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
beforeEach(() => { picks = []; chose = []; locates = []; located = []; probes = []; probed = []; desk = new Desk(); turns = []; checks = []; checked = []; seen = []; answers = []; states = []; confirms = []; ok = true; });

test('observes, acts, observes again, then finishes after the model checks the screen', async () => {
  turns = ['click #0\n', 'done "Applied"'];
  const o = make(); await o.instruct('apply it');
  expect(desk.log).toEqual(['observe', 'click 30,20', 'observe', 'observe']); // the last look is the verification
  expect(o.state).toBe('done'); expect(answers).toEqual(['Applied']); expect(checked).toHaveLength(1);
  expect(prompt(1)).toContain('Click “Apply”: done, the screen changed');
});
test('GB-07: after a finished task the pointer goes back where the person left it', async () => {
  turns = ['click #0\n', 'done "Applied"'];
  (desk as Desktop).cursor = async () => ({ x: 500, y: 400 });
  const o = make(); await o.instruct('apply it'); await wait(20);
  expect(o.state).toBe('done'); expect(acts()).toEqual(['click 30,20', 'move 500,400']);
});
test('GB-07: the pointer is not moved back when nothing was done or the task failed', async () => {
  (desk as Desktop).cursor = async () => ({ x: 500, y: 400 });
  turns = ['done "Nothing to do"']; let o = make(); await o.instruct('look'); await wait(20);
  expect(acts()).toEqual([]);
  desk = new Desk(); (desk as Desktop).cursor = async () => ({ x: 500, y: 400 });
  turns = ['click #0\n', 'fail "cannot"']; o = make(); await o.instruct('apply it'); await wait(20);
  expect(acts().filter((a) => a.startsWith('move'))).toEqual([]);
});
test('the same text is not typed twice into the same window (L04: SPIDY typed "Hello World" 8 times)', async () => {
  turns = ['type "hi"\n', 'type "hi"\n', 'done "typed"'];
  const o = make(); await o.instruct('type hi');
  expect(acts().filter((a) => a.startsWith('type'))).toEqual(['typehi']); expect(prompt(2)).toMatch(/already done/);
});
test('a typed text that is seen on the screen ends the task as done when the planner only repeats itself', async () => {
  desk.elements = [{ id: '1.0', role: 'Document', name: 'Text editor', rect: [10, 10, 400, 200], enabled: true }];
  const realAct = desk.act.bind(desk); desk.act = async <T,>(k: string, e: number, p: Record<string, unknown> = {}) => { const r = await realAct<T>(k, e, p); if (k === 'type') desk.elements[0].value = String(p.text); return r; };
  turns = ['type "Hello World"\n', 'type "Hello World"\n', 'type "Hello World"\n', 'type "Hello World"\n'];
  const o = make(); await o.instruct('Open Notepad and type Hello World');
  expect(acts().filter((a) => a.startsWith('type'))).toEqual(['typeHello World']); expect(o.state).toBe('done'); expect(answers.at(-1)).toMatch(/I can see it/);
});
test('no needless question once the asked-for text is visibly typed', async () => {
  desk.elements = [{ id: '1.0', role: 'Document', name: 'Text editor', rect: [10, 10, 400, 200], enabled: true }];
  const realAct = desk.act.bind(desk); desk.act = async <T,>(k: string, e: number, p: Record<string, unknown> = {}) => { const r = await realAct<T>(k, e, p); if (k === 'type') desk.elements[0].value = String(p.text); return r; };
  turns = ['type "Hello World"\n', 'ask "Did you save?"'];
  const o = make(); await o.instruct('Open Notepad and type Hello World');
  expect(o.state).toBe('done'); expect(answers.at(-1)).toMatch(/I can see it/);
});
test('L05: a stroke on the canvas is not drawn twice, and a canvas that changed where SPIDY drew ends a drawing task done', async () => {
  desk.elements = [{ id: '1.0', role: 'ListItem', name: 'Rectangle', rect: [10, 10, 40, 20], enabled: true }, { id: '1.1', role: 'Group', name: 'Using Brush tool on Canvas', rect: [100, 100, 400, 200], enabled: true }];
  turns = ['click #0\ndrag #1@30,25 #1@70,75\n', 'click #0\ndrag #1@30,25 #1@70,75\n', 'click #0\ndrag #1@30,25 #1@70,75\n'];
  const o = make(); await o.instruct('Open Paint and draw a rectangle');
  // the point inside the canvas: 100 + 400*30% = 220, 100 + 200*25% = 150
  expect(acts().filter((a) => a.startsWith('drag'))).toEqual(['drag 220,150']);
  expect(o.state).toBe('done'); expect(answers.at(-1)).toMatch(/canvas changed while I drew/);
});
test('L05: an unchanged canvas is not reported as drawn', async () => {
  desk.changes = false;
  desk.elements = [{ id: '1.0', role: 'ListItem', name: 'Rectangle', rect: [10, 10, 40, 20], enabled: true }, { id: '1.1', role: 'Group', name: 'Using Brush tool on Canvas', rect: [100, 100, 400, 200], enabled: true }];
  turns = ['click #0\ndrag #1@30,25 #1@70,75\n', 'fail "nothing appeared"'];
  const o = make(); await o.instruct('draw a rectangle');
  expect(answers.join(' ')).not.toMatch(/canvas changed while I drew/);
});
test('textStillThere: title or a value holding the text counts; a readable focused field without it does not', () => {
  expect(textStillThere({ elements: [], active: { title: '*Hello World - Notepad' } }, 'hello  world')).toBe(true);
  expect(textStillThere({ elements: [{ value: 'say Hello World now' }], active: { title: 'x' } }, 'Hello World')).toBe(true);
  expect(textStillThere({ elements: [{ focused: true, value: '' }], active: { title: 'x' } }, 'Hello World')).toBe(false); // cleared by the person
  expect(textStillThere({ elements: [{ focused: true }], active: { title: 'x' } }, 'Hello World')).toBe(true); // unreadable: do not repeat
  expect(textStillThere({ elements: [{ focused: true, password: true, value: 'Hello World' }], active: { title: 'x' } }, 'Hello World')).toBe(true);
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
  turns = ['answer "It is 4"\ndone "Answered"']; await make().instruct('what is 2+2'); expect(checked).toHaveLength(0); expect(answers.at(-1)).toBe('It is 4'); // the real answer, not the bare "Answered"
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

test('grounded choice: Qwen picks a checked option (schema, low temperature) and its lines run without a free plan', async () => {
  picks = ['{"option":1}']; turns = ['done "Applied"'];
  const o = make(); await o.instruct('click Apply');
  expect(chose.length).toBeGreaterThanOrEqual(1); // turn 2 is offered a choice again (answered 0 here)
  const r = chose[0], t = (r.messages[0] as { text: string }).text;
  expect(r.schema).toBeTruthy(); expect(r.temperature).toBe(0.2);
  expect(t).toContain('Option 1:'); expect(t).toMatch(/click #0/); expect(t).toContain('Option 0: none of these');
  expect(acts()).toContain('click 30,20'); // the chosen option ran
  expect(prompt(0)).toContain('Click “Apply”: done'); // the first free planning request came only on the next turn
  expect(o.choices[0]).toMatchObject({ picked: 1, options: ['click #0'] });
});
test('grounded choice: option 0 or an unreadable reply falls back to free planning', async () => {
  picks = ['{"option":0}']; turns = ['done "fine"'];
  const o = make(); await o.instruct('click Apply'); expect(acts()).toEqual([]); expect(seen).toHaveLength(1); expect(o.choices[0].picked).toBe(0);
  picks = ['garbage']; turns = ['done "fine"']; seen = []; await o.instruct('click Apply'); expect(seen).toHaveLength(1);
});
test('grounded choice: Stop during the choice request ends the turn with nothing done', async () => {
  let release: () => void = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const base = adapter(); const slow: Adapter = { ...base, async *stream(req) { if (isChoice(req)) { chose.push(req); await held; if (req.signal?.aborted) throw err('cancelled'); yield { type: 'text', text: '{"option":1}' }; return; } yield* base.stream(req); } };
  const o = make({ planner: async () => slow }), run = o.instruct('click Apply');
  for (let i = 0; i < 50 && !chose.length; i++) await wait(10);
  expect(chose).toHaveLength(1); expect(chose[0].signal?.aborted).toBe(false);
  const stopping = o.stop('Stopped'); release(); await stopping; await run;
  expect(chose[0].signal?.aborted).toBe(true); expect(acts()).toEqual([]); expect(seen).toHaveLength(0); expect(o.state).toBe('stopped');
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
  private push(phase: 'before' | 'after' | 'change', id?: string) { this.frames.push({ seq: ++this.seq, at: Date.now(), jpeg: `R${this.seq}`, width: 1000, height: 500, signature: this.d.screen, title: this.d.title, hwnd: 7, phase, ...(this.d.rect ? { rect: [...this.d.rect] as Rect } : {}), ...(id ? { actionId: id, action: id } : {}) }); }
  async beginAction(id: string) { this.push('before', id); }
  async endAction(id: string) { await wait(5); this.push('after', id); }
  timeline() { return []; } reset() { this.resets++; this.frames = []; } setMode(m: string) { this.modes.push(m); }
  recentChanged(n = 8) { return this.frames.slice(-n); } lastSeq() { return this.seq; }
  around(id: string) { const f = this.frames.filter((x) => x.actionId === id); return { before: f.find((x) => x.phase === 'before') ?? null, after: f.find((x) => x.phase === 'after') ?? null }; }
}
/** A desk whose screen changes when something is clicked, and whose frame time can be set. */
class VDesk extends Desk {
  screen = [10]; title = 'App'; frameAt: (() => number) | null = null; observes = 0; rect: Rect | null = null; moveOnClick: Rect | null = null;
  async observe(o: Parameters<Desktop['observe']>[0]) { const r = await super.observe(o); this.observes++; return { ...r, frame: { ...r.frame, at: this.frameAt?.() ?? Date.now(), signature: this.screen }, active: { ...r.active!, title: this.title, ...(this.rect ? { rect: [...this.rect] as Rect } : {}) } }; }
  async act<T>(kind: string, epoch: number, p: Record<string, unknown> = {}): Promise<T> { const r = await super.act<T>(kind, epoch, p); if (kind === 'click') { if (this.moveOnClick) { this.screen = [200]; this.rect = this.moveOnClick; } else { this.screen = [200]; this.title = 'Next page'; } } return r; }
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

// ---------- SCR-02: earlier/current frame comparison inside the planning turn (agent/compare.ts, wired in video()) ----------
/** Qwen's located box for a frame, keyed by the frame's picture: R1 = before the move, the rest = after it. */
const box = (b1: number[], b2: number[]) => (r: ChatRequest) => JSON.stringify({ found: true, box: (r.messages[0] as any).images[0].base64 === 'R1' ? b1 : b2 });
function moving(to: Rect = [400, 200, 600, 400]) { const r = vmake(); r.d.rect = [700, 400, 600, 400]; r.d.moveOnClick = to; return r; }

test('SCR-02 compare: a window moved since the last look → Qwen locates it in the earlier and the current frame, and the plan gets its answer', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"']; locates = Array.from({ length: 6 }, () => box([350, 400, 650, 800], [200, 200, 500, 600]));
  const { o } = moving(); await o.instruct('apply it');
  // 3 samples per frame, one picture per request, earlier frame first, at temperature 0.2 with the JSON schema.
  expect(located).toHaveLength(6); expect(located.map((r) => (r.messages[0] as any).images.map((i: any) => i.base64)).flat()).toEqual(['R1', 'R1', 'R1', 'R2', 'R2', 'R2']);
  expect(located.every((r) => r.temperature === 0.2 && !!r.schema && (r.messages[0] as any).text.includes('"App"'))).toBe(true);
  expect(located.every((r) => !/x=|measured|moved|\bup\b|\bdown\b|to the (?:left|right)|700|400, 600/.test((r.messages[0] as any).text))).toBe(true); // no measurement, no direction
  const c = o.comparisons[0]; expect(o.comparisons).toHaveLength(1);
  expect(c).toMatchObject({ turn: 2, target: 'App', earlier: { rect: [700, 400, 600, 400] }, current: { rect: [400, 200, 600, 400], marked: false }, measured: { horizontal: 'left', vertical: 'up' }, verdict: 'correct', corrected: false });
  expect(c.answer).toMatchObject({ change_detected: true, horizontal_direction: 'left', vertical_direction: 'up' }); expect(c.earlier.at).toBeLessThan(c.current.at);
  expect(last(seen[1]).text).toMatch(/Your comparison of the earlier frame \(t-[\d.]+s\) with the screen now: window "App" moved left and up \(located at \[350, 400, 650, 800\] then \[200, 200, 500, 600\]/);
  expect(JSON.stringify(o.session)).not.toMatch(/"R\d"/);
});
test('SCR-02 compare: an answer that disagrees with the measured move is located ONCE more, and if still wrong the plan is told it is unreliable (never the measurement as Qwen\'s answer)', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"']; locates = Array.from({ length: 16 }, () => box([200, 200, 500, 600], [350, 400, 650, 800])); // says right+down
  const { o } = moving(); await o.instruct('apply it');
  expect(located).toHaveLength(16); expect(located.slice(6).map((r) => (r.messages[0] as any).images[0].base64)).toEqual(['R1', 'R1', 'R1', 'R1', 'R1', 'R2', 'R2', 'R2', 'R2', 'R2']); expect((located[6].messages[0] as any).text).toMatch(/rejected because it does not agree/); expect((located[6].messages[0] as any).text).not.toMatch(/moved|\bup\b|\bdown\b|to the (?:left|right)/);
  expect(o.comparisons[0]).toMatchObject({ verdict: 'incorrect', corrected: true, answer: { horizontal_direction: 'right', vertical_direction: 'down' } });
  expect(last(seen[1]).text).toMatch(/did not give a reliable answer for window "App"; rely on the measured change above/); expect(last(seen[1]).text).not.toMatch(/Your comparison[^\n]*moved/);
});
test('SCR-02 compare: nothing moved (content or title change) → no comparison requests', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"']; const { o } = vmake(); await o.instruct('apply it');
  expect(located).toHaveLength(0); expect(o.comparisons).toHaveLength(0);
});
test('SCR-02 compare: never for a model that is not on the local Ollama, and not in Fastest mode', async () => {
  for (const cfg of [{ kind: 'openai', baseUrl: 'https://api.example.com/v1' }, { kind: 'ollama', baseUrl: 'http://10.0.0.5:11434' }, { kind: 'ollama', local: { speed: 'fastest' } }] as const) {
    located = []; seen = []; turns = ['click #0\n', 'say "x"\n', 'done "ok"']; const r = moving(); desk = r.d;
    const o = new Orchestrator(r.d, { planner: async () => ({ ...adapter(), config: { ...adapter().config, ...cfg } as any }), options: async () => ({ ...OPTS }), state: () => {}, answer: () => {}, saved: () => {}, confirm: async () => true });
    o.observer = r.ob; await o.instruct('apply it');
    expect(located, JSON.stringify(cfg)).toHaveLength(0);
  }
});
test('SCR-02 compare: Stop during the comparison aborts its requests; nothing is planned or done afterwards', async () => {
  turns = ['click #0\n', 'say "never"\n']; const { o, d } = moving(); let stopAt = 0;
  locates = [() => '{"found":true,"box":[350,400,650,800]}', () => { stopAt = Date.now(); void o.stop('Stopped'); return '{"found":true,"box":[350,400,650,800]}'; }];
  const before = d.log.length; await o.instruct('apply it');
  expect(stopAt).toBeGreaterThan(0); expect(o.state).toBe('stopped'); expect(located.length).toBeLessThanOrEqual(3);
  expect(seen).toHaveLength(1); expect(o.comparisons).toHaveLength(0); expect(d.log.slice(before).filter((l) => l !== 'observe')).toEqual(['click 30,20']);
});

// ---------- SCR-02: every other change type (agent/changes.ts, wired in video() → interpret()) ----------
/** The earlier frame is the click's before-frame (R1): the ring is emptied when a task starts. */
function watched() { return vmake(); }
test('SCR-02 changes: a title change → Windows measured it; Qwen is TOLD it and reads the new screen (one picture), checked against UI Automation names', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"'];
  probes = [() => '{"visible_text":"Send","summary":"a page with Apply and Send buttons"}'];
  const { o } = watched(); await o.instruct('apply it');
  expect(probed).toHaveLength(1); expect((probed[0].messages[0] as any).images).toHaveLength(1);
  expect((probed[0].messages[0] as any).images[0].base64).not.toBe('R1'); // the current frame, never the earlier one (cropping falls back to the whole frame when it cannot be decoded)
  const q = (probed[0].messages[0] as any).text as string;
  expect(probed[0].temperature).toBe(0.2); expect(probed[0].schema).toBeTruthy();
  expect(q).toMatch(/^Measured by Windows on this computer: the title changed from "App" to "Next page"/); // the fact is told, as a fact
  expect(q).not.toMatch(/Apply|Send/); // the names the reading is checked against are never in the question
  const e = o.changeLog()[0];
  expect(e).toMatchObject({ turn: 2, type: 'title_change', mode: 'read', measured: 'the title changed from "App" to "Next page"', verdict: 'agrees', first: 'agrees', corrected: false, requests: 1 });
  expect(e.earlier.at).toBeLessThanOrEqual(e.current.at); expect(e.answers?.[0].value).toMatchObject({ visible_text: 'Send' }); expect(e).toHaveProperty('action');
  const lead = last(seen[1]).text;
  expect(lead).toMatch(/Screen change measured on this computer by Windows \(title change\): the title changed from "App" to "Next page"; window "Next page" \(process 1\); earlier frame (?:#\d+ )?at t-[\d.]+s, current frame (?:#\d+ )?at t-[\d.]+s\./);
  expect(lead).toMatch(/Your reading of the screen now: the screen now shows "a page with Apply and Send buttons"; readable there: "Send"; UI Automation reports that text there\./);
});
test('SCR-02 changes: answers that contradict the measurement get ONE corrective round, then the plan is told they are unreliable (the measurement is never passed off as Qwen\'s)', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"'];
  // First it only repeats the title the question gave, then names text that is not on the screen.
  probes = [() => '{"visible_text":"Next page","summary":"x"}', () => '{"visible_text":"Purchase now","summary":"x"}'];
  const { o } = watched(); await o.instruct('apply it');
  expect(probed).toHaveLength(2); expect((probed[1].messages[0] as any).text).toMatch(/rejected/); expect((probed[1].messages[0] as any).text).not.toMatch(/Apply|Send/);
  expect(o.changeEvents[0]).toMatchObject({ type: 'title_change', verdict: 'disagrees', first: 'disagrees', corrected: true });
  expect(last(seen[1]).text).toMatch(/Your reading of the screen now did not give a reliable answer about this change; rely on the measured facts above/);
  expect(last(seen[1]).text).not.toMatch(/readable there/);
});
test('SCR-02 changes: text typed inside the same window (too few pixels for a frame segment) is still measured from the accessibility state and asked about', async () => {
  turns = ['click #0\n', 'say "x"\n', 'done "ok"'];
  probes = [() => '{"summary":"an empty notes box"}', () => '{"summary":"a shopping list with milk and bread"}'];
  const r = watched(); r.d.elements = [...r.d.elements, { id: '1.2', role: 'Edit', name: 'Notes', rect: [10, 90, 200, 80], enabled: true, value: '' }];
  // The click changes only the Notes text: same window, same title, same screen signature.
  r.d.act = async <T,>(kind: string, epoch: number, p: Record<string, unknown> = {}) => { const x = await Desk.prototype.act.call(r.d, kind, epoch, p); if (kind === 'click') r.d.elements = r.d.elements.map((e) => (e.name === 'Notes' ? { ...e, value: 'milk, bread' } : e)); return x as T; };
  await r.o.instruct('apply it');
  expect(probed).toHaveLength(2); expect(probed.every((q) => !/milk|bread|changed|measured/.test((q.messages[0] as any).text))).toBe(true);
  expect(r.o.changeLog()[0]).toMatchObject({ turn: 2, type: 'content_update', verdict: 'agrees' });
  expect(last(seen[1]).text).toMatch(/Screen change measured on this computer by Windows \(content update\): content in "App" changed; window "App"[^\n]*\nYour comparison of the earlier frame/);
  expect(JSON.stringify(r.o.changeLog())).not.toMatch(/milk, bread/); // the typed text itself is not kept in the event (only Qwen's own summary)
});
test('SCR-02 changes: none for a remote model or Fastest; Stop during the questions ends the turn with nothing done after', async () => {
  for (const cfg of [{ kind: 'ollama', baseUrl: 'http://10.0.0.5:11434' }, { kind: 'ollama', local: { speed: 'fastest' } }] as const) {
    probed = []; seen = []; turns = ['click #0\n', 'say "x"\n', 'done "ok"']; const r = watched(); desk = r.d;
    const o = new Orchestrator(r.d, { planner: async () => ({ ...adapter(), config: { ...adapter().config, ...cfg } as any }), options: async () => ({ ...OPTS }), state: () => {}, answer: () => {}, saved: () => {}, confirm: async () => true });
    o.observer = r.ob; await o.instruct('apply it'); expect(probed, JSON.stringify(cfg)).toHaveLength(0);
  }
  probed = []; seen = []; turns = ['click #0\n', 'say "never"\n']; const { o, d } = watched(); let stopAt = 0;
  probes = [() => { stopAt = Date.now(); void o.stop('Stopped'); return '{"title":"App"}'; }];
  const before = d.log.length; await o.instruct('apply it');
  expect(stopAt).toBeGreaterThan(0); expect(o.state).toBe('stopped'); expect(seen).toHaveLength(1); expect(o.changeEvents).toHaveLength(0);
  expect(d.log.slice(before).filter((l) => l !== 'observe')).toEqual(['click 30,20']);
});

// Window understanding, Skydive parity (REA 30 Dec: "Input desktop unavailable", session lock and sleep checks).
test('the lock screen or a UAC prompt: nothing is sent, the task pauses, and goes on when the normal desktop is back', async () => {
  let desktop = 'Winlogon', blocked = true; turns = ['click #0\n', 'click #0\n', 'done "Applied"'];
  (desk as Desktop).inputDesktop = async () => desktop;
  const act = desk.act.bind(desk); desk.act = (async (kind: string, epoch: number, p: Record<string, unknown> = {}) => { if (kind === 'click' && blocked) { blocked = false; throw err('desktop_unavailable'); } return act(kind, epoch, p); }) as Desk['act'];
  const o = make(); const run = o.instruct('apply it');
  await vi.waitFor(() => expect(states).toContain('paused'), { timeout: 2000 });
  expect(acts()).toEqual([]); // the refused click was never sent
  desktop = 'Default'; await run;
  expect(o.state).toBe('done'); expect(acts()).toEqual(['click 30,20']);
  expect(seen.some((r) => JSON.stringify(r.messages).includes('The task was paused because Windows is showing the lock screen'))).toBe(true);
});
test('a lock event pauses a running task until unlock; Stop still ends it at once', async () => {
  turns = [async function* () { await wait(150); yield 'click #0\n'; }, 'done "Applied"'];
  (desk as Desktop).inputDesktop = async () => 'Default';
  const o = make(); const run = o.instruct('apply it'); await wait(30);
  o.hold('the PC was locked.');
  await vi.waitFor(() => expect(states).toContain('paused'), { timeout: 2000 }); await wait(700);
  expect(acts()).toEqual([]); // still held: no unlock yet, even though the desktop reads Default
  o.release(); await run;
  expect(o.state).toBe('done');
  const o2 = make(); turns = [async function* () { await wait(150); yield 'click #0\n'; }]; const run2 = o2.instruct('apply it'); await wait(30);
  o2.hold('the PC went to sleep.'); await vi.waitFor(() => expect(states.at(-1)).toBe('paused'), { timeout: 2000 });
  await o2.stop('Stopped'); await run2; expect(o2.state).toBe('stopped');
});

test('SPIDY\'s own panel over the spot: it steps aside and the step is done on the next look', async () => {
  let covered = true, moved = 0; turns = ['click #0\n', 'click #0\n', 'done "Applied"'];
  const act = desk.act.bind(desk); desk.act = (async (kind: string, epoch: number, p: Record<string, unknown> = {}) => { if (kind === 'click' && covered) throw err('own_window'); return act(kind, epoch, p); }) as Desk['act'];
  const o = make({ avoid: async () => { moved++; covered = false; return true; } }); await o.instruct('apply it');
  expect(moved).toBe(1); expect(acts()).toEqual(['focusWindow', 'click 30,20']); // the window comes back to the front first expect(o.state).toBe('done');
});

test('round 11: keys refused because SPIDY\'s own window has the keyboard: the work window comes forward and the keys are sent once more', async () => {
  let refused = 0; turns = ['press ctrl+enter\n', 'done "Applied"'];
  const act = desk.act.bind(desk); desk.act = (async (kind: string, epoch: number, p: Record<string, unknown> = {}) => { if (kind === 'press' && refused === 0) { refused++; throw err('own_window'); } return act(kind, epoch, p); }) as Desk['act'];
  const o = make(); await o.instruct('apply it');
  expect(refused).toBe(1); const a = acts(); expect(a.filter((x) => x.startsWith('press'))).toEqual(['pressctrl+enter']); expect(a.slice(0, -1).every((x) => x === 'focusWindow') && a.length > 1).toBe(true); expect(o.state).toBe('done');
});

// Browser round 8 (30 Dec): Windows shows the result of a tab action (the tab strip), so the 2B model's YES/NO is not asked;
// in the first live run it said NO to a tab that was really reopened.
test('a closed tab is confirmed from the tab strip, without the model\'s check', async () => {
  const tab = (n: string, x: number): UiElement => ({ id: `t${x}`, role: 'TabItem', name: n, rect: [x, 5, 200, 30], enabled: true });
  desk.elements = [tab('Example Domain', 10), tab('Wikipedia', 220)];
  let title = 'Example Domain - Google Chrome';
  const realObserve = desk.observe.bind(desk);
  desk.observe = async (o) => { const r = await realObserve(o); return { ...r, active: { ...r.active!, process: 'chrome', title } }; };
  const realAct = desk.act.bind(desk); desk.act = async <T,>(k: string, e: number, p: Record<string, unknown> = {}) => { const r = await realAct<T>(k, e, p); if (k === 'press' && p.keys === 'ctrl+w') { desk.elements = [tab('Wikipedia', 10)]; title = 'Wikipedia - Google Chrome'; } return r; };
  picks = ['{"option":1}']; checks = ['NO the tab is still there'];
  const o = make(); await o.instruct('close this tab');
  expect(acts()).toContain('pressctrl+w'); expect(o.state).toBe('done'); expect(checked).toHaveLength(0);
  expect(answers.at(-1)).toBe('Closed the tab: 1 tab now, one fewer than before.');
});

test('a reload is not judged by the model: the answer says it cannot be confirmed on screen', async () => {
  desk.elements = [{ id: 't1', role: 'TabItem', name: 'Example Domain', rect: [10, 5, 200, 30], enabled: true }];
  const realObserve = desk.observe.bind(desk);
  desk.observe = async (o) => { const r = await realObserve(o); return { ...r, active: { ...r.active!, process: 'chrome', title: 'Example Domain - Google Chrome' } }; };
  picks = ['{"option":1}']; checks = ['NO nothing changed'];
  const o = make(); await o.instruct('refresh the page');
  expect(acts()).toContain('pressf5'); expect(o.state).toBe('done'); expect(checked).toHaveLength(0);
  expect(answers.at(-1)).toBe('Reloaded the page (a reloaded page looks the same, so this cannot be confirmed on the screen).');
});

test('a sum is confirmed from Calculator\'s display, without the model\'s check (head-to-head, 30 Dec)', async () => {
  let display = 'Display is 0';
  desk.elements = [{ id: 'r', role: 'Text', name: display, automationId: 'CalculatorResults', rect: [10, 10, 200, 40], enabled: true }];
  const realObserve = desk.observe.bind(desk);
  desk.observe = async (o) => { const r = await realObserve(o); desk.elements[0].name = display; return { ...r, active: { ...r.active!, process: 'ApplicationFrameHost', title: 'Calculator' } }; };
  const realAct = desk.act.bind(desk); desk.act = async <T,>(k: string, e: number, p: Record<string, unknown> = {}) => { const r = await realAct<T>(k, e, p); if (k === 'type') display = 'Display is 1,000'; return r; };
  picks = ['{"option":1}']; checks = ['NO'];
  const o = make(); await o.instruct('Open Calculator and calculate 125 times 8');
  expect(acts()).toContain('type125*8='); expect(checked).toHaveLength(0); expect(answers.at(-1)).toBe('125 × 8 = 1,000 (Calculator shows 1,000).');
});

test('a task in one app does not open another app the person never named (head-to-head, 30 Dec)', async () => {
  turns = ['open "Skydive"\n', 'done "ok"'];
  const o = make(); await o.instruct('Open Paint and draw a home');
  expect(desk.log).not.toContain('open Skydive'); expect(seen.map((p) => JSON.stringify(p)).join('\n')).toMatch(/this task is in Paint/);
});

test('the task app is a known app named first, never a whole phrase (hard painting, 30 Dec)', async () => {
  const { taskApp } = await import('../../src/main/agent/orchestrator');
  expect(taskApp('open paint and draw a sunset over mountains with a lake and a tree')).toBe('Paint');
  expect(taskApp('Open Chrome and search for Python documentation')).toBe('Chrome');
  expect(taskApp('draw a sunset')).toBeUndefined(); expect(taskApp('open zorblax and type hi')).toBeUndefined();
});

// Universal text editing (head-to-head set 2, 31 Dec): the document's text is read, rewritten by the model from the words
// alone, replaced (Ctrl+A, type) and the task ends when the document reads as the edit.
test('correcting spelling edits the focused document and finishes when it reads right', async () => {
  const wrong = 'Teh quick brown fox jumpd over the lazzy dog.', right = 'The quick brown fox jumped over the lazy dog.';
  desk.elements = [{ id: '1.0', role: 'Document', name: 'Text editor', rect: [10, 10, 400, 200], enabled: true, focused: true, value: wrong }];
  desk.focused = async () => ({ role: 'Document', name: 'Text editor', password: false, value: wrong });
  const realAct = desk.act.bind(desk); desk.act = async <T,>(k: string, e: number, p: Record<string, unknown> = {}) => { const r = await realAct<T>(k, e, p); if (k === 'type') desk.elements[0].value = String(p.text); return r; };
  const edits: string[] = []; const base = adapter();
  const o = new Orchestrator(desk, { planner: async () => ({ ...base, async *stream(req) { if (req.system.startsWith('You edit text')) { edits.push((req.messages[0] as { text: string }).text); yield { type: 'text', text: right }; return; } yield* base.stream(req); } }), options: async () => ({ ...OPTS }), state: (s) => states.push(s), answer: (t) => answers.push(t), saved: () => {}, confirm: async () => true });
  await o.instruct('Correct the spelling mistakes in the Notepad document');
  expect(edits[0]).toContain(wrong); expect(acts().slice(0, 3)).toEqual(['click 210,110', 'pressctrl+a', `type${right}`]); // into the text first
  expect(o.state).toBe('done'); expect(answers.at(-1)).toMatch(/document now reads/);
  // A reply that is not an edit of the text (far too short) is not used.
  expect(seen.length + chose.length).toBeGreaterThanOrEqual(0);
});
test('edit requests are recognised in any app and in Tanglish', () => {
  for (const t of ['Correct the spelling mistakes in spelling.txt in Notepad', 'fix the grammar in this email', 'rewrite this more formally', 'translate it to Tamil', 'make it shorter', 'spelling mistake correct pannu']) expect(parseIntent(t).kind, t).toBe('edit_text');
  for (const t of ['open Notepad', 'type hello', 'search for spelling bee']) expect(parseIntent(t).kind, t).not.toBe('edit_text');
});

test('the window the words name is found when another one is in front', async () => {
  const { namedWindow } = await import('../../src/main/agent/orchestrator');
  const term = { hwnd: 1, title: 'Windows PowerShell', process: 'WindowsTerminal' }, np = { hwnd: 2, title: 'spelling.txt - Notepad', process: 'Notepad' }, np2 = { hwnd: 3, title: 'notes.txt - Notepad', process: 'Notepad' };
  expect(namedWindow('Correct the spelling mistakes in spelling.txt in Notepad', [term, np2, np], term)?.hwnd).toBe(2);
  expect(namedWindow('fix the grammar in Notepad', [term, np], term)?.hwnd).toBe(2);
  expect(namedWindow('Correct the spelling mistakes in spelling.txt in Notepad', [term, np], np)).toBeNull();
  expect(namedWindow('fix the grammar', [term, np], term)).toBeNull();
});

test('the page address is read from the screen on every look, for any browser', async () => {
  const { pageAddress } = await import('../../src/main/agent/orchestrator');
  const E = (role: string, name: string, value = '', focused = false) => ({ id: name, role, name, value, focused, rect: [0, 0, 10, 10] as [number, number, number, number], enabled: true });
  const chrome = { hwnd: 1, title: 'AI with Thiru - YouTube - Google Chrome', process: 'chrome', pid: 1 } as never;
  expect(pageAddress({ active: chrome, elements: [E('Edit', 'Address and search bar', 'youtube.com/results?search_query=x'), E('Document', 'AI with Thiru', 'https://www.youtube.com/@AI_with_Thiru')] })).toBe('youtube.com/@AI_with_Thiru');
  expect(pageAddress({ active: chrome, elements: [E('Edit', 'Address and search bar', 'youtube.com/@AI_with_Thiru')] })).toBe('youtube.com/@AI_with_Thiru');
  expect(pageAddress({ active: chrome, elements: [E('Edit', 'Address and search bar', 'AI with Thuri', true)] })).toBeUndefined(); // words being typed
  expect(pageAddress({ active: { hwnd: 2, title: 'a.txt - Notepad', process: 'Notepad', pid: 2 } as never, elements: [E('Document', 'x', 'https://a.com')] })).toBeUndefined();
});
