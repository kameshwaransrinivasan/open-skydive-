import { beforeEach, expect, test, vi } from 'vitest';
import type { Desktop } from '../../src/main/agent/desktop';
import { aboutPicture, Orchestrator, type Hooks } from '../../src/main/agent/orchestrator';
import { ProviderError, type Adapter, type ChatRequest } from '../../src/main/providers';
import type { Rect, UiElement } from '../../src/shared/types';

// Fakes here test ordering and control flow only. The real mouse, keyboard, screen and model are exercised in tests/integration.
const err = (code: string) => Object.assign(new Error(code), { code });
const SCREEN: Rect = [0, 0, 2000, 1000];
class Desk implements Desktop {
  epoch = 1; log: string[] = []; drawn: unknown[] = []; changes = true; slow = 0;
  elements: UiElement[] = [{ id: '1.0', role: 'Button', name: 'Apply', rect: [10, 10, 40, 20], enabled: true }, { id: '1.1', role: 'Button', name: 'Send', rect: [10, 50, 40, 20], enabled: true }];
  async observe() {
    this.log.push('observe');
    return { frame: { at: Date.now(), jpeg: 'AAAA', width: 1000, height: 500, region: SCREEN, signature: [1] }, windows: [], active: { hwnd: 7, title: 'App', process: 'app', pid: 1, className: '', minimized: false, foreground: true, rect: SCREEN }, elements: this.elements, truncated: false };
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
let desk: Desk, turns: Turn[], seen: ChatRequest[], answers: string[], states: string[], ok: boolean, confirms: string[];
const adapter = (id = 'm'): Adapter => ({
  config: { id, label: id, kind: 'lmstudio', model: 'x', hasKey: false, coords: 'pixels' },
  async *stream(req) { seen.push(req); const t = turns.shift() ?? 'done "ok"'; if (typeof t === 'string') yield { type: 'text', text: t }; else for await (const s of t()) yield { type: 'text', text: s }; },
  listModels: async () => [], capabilities: async () => ({}) as never,
});
const make = (h: Partial<Hooks> = {}) => new Orchestrator(desk, {
  planner: async () => adapter(), decider: async () => null, fallback: async () => null,
  options: async () => ({ cursorSpeed: 1, pauseMs: 0, sendScreenshots: true, custom: '', appHwnd: null, resumeAfterMs: 60 }),
  state: (s) => states.push(s), answer: (t) => answers.push(t), saved: () => {}, confirm: async (c) => { confirms.push(c.detail); return ok; }, ...h,
});
const prompt = (i: number) => (seen[i].messages[0] as { text: string }).text;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => { desk = new Desk(); turns = []; seen = []; answers = []; states = []; confirms = []; ok = true; });

test('observes, acts, observes again, then finishes', async () => {
  turns = ['click #0\n', 'done "Applied"'];
  const o = make(); await o.instruct('apply it');
  expect(desk.log).toEqual(['observe', 'click 30,20', 'observe']);
  expect(o.state).toBe('done'); expect(answers).toEqual(['Applied']);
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
test('risky clicks wait for a yes; a no ends the task untouched', async () => {
  ok = false; turns = ['click #1\n']; const o = make(); await o.instruct('send it');
  expect(confirms).toHaveLength(1); expect(desk.log).toEqual(['observe']); expect(o.state).toBe('done');
  ok = true; turns = ['click #1\n']; await o.instruct('send it'); expect(desk.log).toContain('click 30,60');
});
test('a coordinate click on Send is caught too', async () => {
  ok = false; turns = ['click 15 30\n']; await make().instruct('press that'); expect(confirms[0]).toContain('Send');
});
test('show me never clicks', async () => {
  turns = ['click #0\nbox #0 "Here"\nanswer "It is here"\ndone ""']; await make().instruct('show me where Apply is');
  if (!desk.drawn.length) { /* the refused click ended the turn; the next one draws */ }
  expect(desk.log.filter((l) => l !== 'observe')).toEqual([]);
});
test('show me draws and explains', async () => {
  turns = ['box #0 "Here"\nanswer "It is here"\ndone ""']; const o = make(); await o.instruct('show me where Apply is');
  expect(desk.drawn).toHaveLength(1); expect(answers).toContain('It is here'); expect(o.state).toBe('done');
});
test('stop aborts the stream and nothing runs afterwards', async () => {
  turns = [async function* () { yield 'click #0\n'; await wait(300); yield 'click #0\nclick #0\n'; }];
  const o = make(), run = o.instruct('go'); await vi.waitFor(() => expect(desk.log).toContain('click 30,20'));
  await o.stop('Stopped'); await run; const n = desk.log.length; await wait(400);
  expect(desk.log).toHaveLength(n); expect(o.state).toBe('stopped');
});
test('stop between two steps: no further look at the screen, and the state stays stopped', async () => {
  const plain = make(), base = (plain as any).hooks.options; const o = make({ options: async () => { await wait(80); return base(); } }), run = o.instruct('go');
  await wait(20); await o.stop('Stopped'); await run; expect(desk.log).toEqual([]); expect(states.at(-1)).toBe('stopped'); expect(o.state).toBe('stopped'); expect(answers).toEqual([]);
});
test('one app only: other windows are neither named to the model nor reachable', async () => {
  const w = (hwnd: number, title: string) => ({ hwnd, title, process: 'app', pid: hwnd, className: '', minimized: false, foreground: hwnd === 7, rect: SCREEN }), look = desk.observe.bind(desk);
  desk.observe = async () => ({ ...(await look()), windows: [w(7, 'App'), w(8, 'Private diary')] }) as never;
  turns = ['open "Private diary"\n', 'focus "Private diary"\n', 'done "ok"', 'done "ok"']; const o = make({ options: async () => ({ cursorSpeed: 1, pauseMs: 0, sendScreenshots: true, custom: '', appHwnd: 7, resumeAfterMs: 60 }) });
  await o.instruct('go'); expect(prompt(0)).not.toContain('Private diary'); expect(desk.log.filter((l) => l !== 'observe')).toEqual([]);
});
test('opening the same app over and over is stopped', async () => {
  turns = Array(12).fill('open "Calculator"\n'); const o = make(); await o.instruct('go'); expect(desk.log.filter((l) => l.startsWith('open')).length).toBe(2); expect(o.state).toBe('failed');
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
test('open one app: done at once without a model, and saved as done', async () => {
  const kept: string[] = []; const o = make({ saved: (s) => kept.push(s.state) }); await o.instruct('Open Calculator.'); expect(seen).toHaveLength(0); expect(desk.log).toEqual(['open Calculator']); expect(o.state).toBe('done'); expect(kept.at(-1)).toBe('done'); expect(answers).toEqual(['Calculator is open.']);
});
test('open an app that is not there: the model takes over', async () => {
  desk.open = async () => ({ ok: false, detail: 'no installed app has that name' }); turns = ['fail "not installed"']; const o = make(); await o.instruct('Open Zzyzx'); expect(seen.length).toBe(1); expect(o.state).toBe('failed');
});
test('show me: a control the model only talked about is still pointed at, never clicked', async () => {
  turns = ['answer "It is at the top"\ndone ""']; const o = make(); await o.instruct('show me where the Apply button is'); expect(desk.drawn).toHaveLength(1); expect((desk.drawn[0] as { label: string }).label).toBe('Apply'); expect(desk.log.filter((l) => l !== 'observe')).toEqual([]);
});
test('an app already in front is not opened again, and a small model stops being offered to', async () => {
  const small = adapter(); small.config = { ...small.config, kind: 'ollama' }; turns = ['open "app"\n', 'open "app"\n', 'click #0\n', 'done "ok"']; const o = make({ planner: async () => small }); await o.instruct('press apply in app');
  expect(desk.log.filter((l) => l.startsWith('open'))).toEqual([]); expect(prompt(1)).toContain('already open and in front'); expect(seen[1].system).toContain('open "Name"'); expect(seen[2].system).not.toContain('open "Name"'); expect(o.state).toBe('done');
});
test('a needless open does not throw away the rest of the plan', async () => { turns = ['open "app"\ntype "hi"\n', 'done "ok"']; const o = make(); await o.instruct('type hi in app'); expect(desk.log.filter((l) => l !== 'observe')).toEqual(['typehi']); });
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
  expect(states).toContain('paused'); expect(desk.log.filter((l) => l === 'observe')).toHaveLength(2); expect(o.state).toBe('done');
});
test('does not repeat an action that has no effect', async () => {
  desk.changes = false; turns = Array(8).fill('click #0\n'); const o = make(); await o.instruct('go');
  expect(desk.log.filter((l) => l.startsWith('click'))).toHaveLength(2); expect(o.state).toBe('failed');
});
test('a done straight after a failure is challenged', async () => {
  turns = ['click #9\n', 'done "yes"', 'done "yes"']; await make().instruct('go');
  expect(seen).toHaveLength(3); expect(prompt(2)).toContain('the last step did not succeed');
});
test('the checking model can reject a false done', async () => {
  const replies = ['NO, dark mode is still off', 'YES'];
  const checker: Adapter = { ...adapter('d'), async *stream() { yield { type: 'text', text: replies.shift()! }; } };
  turns = ['done "ok"', 'click #0\ndone "ok"']; const o = make({ decider: async () => checker }); await o.instruct('dark mode on');
  expect(desk.log).toContain('click 30,20'); expect(o.state).toBe('done');
});
test('a failing model stops the task; a fallback is used only when set, and is announced', async () => {
  // eslint-disable-next-line require-yield
  const bad: Adapter = { ...adapter('bad'), async *stream() { throw new ProviderError('auth', 'key rejected'); } };
  const o = make({ planner: async () => bad }); await o.instruct('go'); expect(o.state).toBe('failed'); expect(answers).toHaveLength(1); expect(answers[0]).toMatch(/^Main model bad \(LM Studio at .*\): key rejected Check or replace the key/);
  answers = []; const p = make({ planner: async () => bad, fallback: async () => adapter('spare') }); await p.instruct('go');
  expect(p.state).toBe('done'); expect(answers[0]).toContain('fallback model, spare');
});
test('a fallback model’s coordinates are read in its own grid', async () => {
  // eslint-disable-next-line require-yield
  const bad: Adapter = { ...adapter('bad'), async *stream() { throw new ProviderError('server', 'down'); } }, spare = adapter('spare'); spare.config = { ...spare.config, coords: 'norm1000' };
  desk.elements = []; turns = ['click 500 500\n']; const o = make({ planner: async () => bad, fallback: async () => spare }); await o.instruct('go'); expect(desk.log).toContain('click 1000,500');
}, 15_000);
test('automatic resume off: after a takeover it waits for Resume (or "continue"), never resuming by itself', async () => {
  desk.slow = 80; turns = ['click #0\n', 'done "ok"'];
  const o = make({ options: async () => ({ cursorSpeed: 1, pauseMs: 0, sendScreenshots: true, custom: '', appHwnd: null, resumeAfterMs: 60, autoResume: false }) }), run = o.instruct('go');
  await vi.waitFor(() => expect(desk.log).toContain('click 30,20')); desk.epoch++; o.personInput();
  await vi.waitFor(() => expect(o.state).toBe('paused')); await wait(400); expect(o.state).toBe('paused'); expect(desk.log.filter((l) => l === 'observe')).toHaveLength(1);
  await o.instruct('continue'); await run; expect(o.state).toBe('done'); expect(desk.log.filter((l) => l === 'observe')).toHaveLength(2);
});
test('Stop during a manual-resume pause ends the task; Resume afterwards does nothing', async () => {
  desk.slow = 80; turns = ['click #0\n', 'done "ok"'];
  const o = make({ options: async () => ({ cursorSpeed: 1, pauseMs: 0, sendScreenshots: true, custom: '', appHwnd: null, resumeAfterMs: 60, autoResume: false }) }), run = o.instruct('go');
  await vi.waitFor(() => expect(desk.log).toContain('click 30,20')); desk.epoch++; o.personInput(); await vi.waitFor(() => expect(o.state).toBe('paused'));
  await o.stop('Stopped'); o.resume(); await run; expect(o.state).toBe('stopped'); expect(desk.log.filter((l) => l === 'observe')).toHaveLength(1);
});
test('Keep Focus hooks: keyboard steps wait for beforeKeyboard; every action hands focus back', async () => {
  turns = ['click #0\ntype "hi"\n', 'done "ok"']; const order: string[] = [];
  const o = make({ beforeKeyboard: async (hwnd) => { order.push(`wait-for-person ${hwnd}`); await wait(50); }, afterAction: async () => { order.push('focus-panel'); } }); await o.instruct('go');
  expect(order).toEqual(['focus-panel', 'wait-for-person 7', 'focus-panel']); expect(desk.log.filter((l) => l !== 'observe')).toEqual(['click 30,20', 'typehi']);
});
test('remember goes to memory, and the memory reaches the planner as preferences', async () => {
  turns = ['remember "Uses Edge"\ndone "ok"']; const kept: string[] = [];
  const o = make({ remember: (t) => { kept.push(t); return `Remembered: ${t}`; }, options: async () => ({ cursorSpeed: 1, pauseMs: 0, sendScreenshots: true, custom: '', appHwnd: null, memory: '- Replies in Tanglish' }) }); await o.instruct('remember I use Edge');
  expect(kept).toEqual(['Uses Edge']); expect(seen[0].system).toMatch(/What you remember[\s\S]*Replies in Tanglish/); expect(seen[0].system).toMatch(/Tamil, Tanglish/);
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
  expect(o.state).toBe('done'); expect(o.session!.events.find((e) => e.kind === 'answer')?.text).toMatch(/Photo Organizer/); expect(seen).toHaveLength(1);
});
test('aboutPicture: English, Tanglish and Tamil questions about a picture, but not about the screen', () => {
  for (const t of ['What is in this picture?', 'describe the attached image', 'indha photo la enna irukku', 'இந்த படத்தில் என்ன இருக்கு']) expect(aboutPicture(t), t).toBe(true);
  for (const t of ['What is on my screen?', 'Open Notepad', 'what is this?']) expect(aboutPicture(t), t).toBe(false);
});
test('a model known not to see pictures refuses attached ones instead of ignoring them', async () => {
  const blind = { ...adapter(), config: { id: 'b', label: 'Blind', kind: 'ollama' as const, model: 'x', hasKey: false, coords: 'pixels' as const, capabilities: { text: true, streaming: true, tools: false, structured: false, images: false, audioInput: false, realtimeAudio: false, realtimeVideo: false } } };
  const o = make({ planner: async () => blind }); await o.instruct('what is this?', {}, [{ mediaType: 'image/jpeg', base64: 'UElD' }]);
  expect(o.state).toBe('failed'); expect(answers.join(' ')).toMatch(/cannot look at pictures/); expect(seen).toHaveLength(0); expect(o.session!.events.at(-1)!.text).toMatch(/Blind cannot look at pictures/);
});
test('REA and Craft Anything run inside the task: their result is the answer, a failure ends it as failed', async () => {
  const calls: string[] = []; turns = ['investigate "C:\\\\app.exe" "How does it import files?"\n'];
  const o = make({ engine: async (k, t, q) => { calls.push(`${k}|${t}|${q}`); return { ok: true, text: 'Uses GetOpenFileName [observed] (evidence ev_1)' }; } });
  await o.instruct('investigate how this app imports files'); expect(calls).toEqual(['investigate|C:\\app.exe|How does it import files?']);
  expect(o.state).toBe('done'); expect(answers).toEqual(['Uses GetOpenFileName [observed] (evidence ev_1)']);
  answers = []; turns = ['rebuild "https://example.com" "Recreate this website"\n'];
  const f = make({ engine: async () => ({ ok: false, text: 'Craft Anything could not start: not installed' }) }); await f.instruct('recreate this website');
  expect(f.state).toBe('failed'); expect(answers).toEqual(['Craft Anything could not start: not installed']); expect(confirms).toHaveLength(1);
});
test('Stop during an engine run aborts the engine and reports nothing as finished', async () => {
  let aborted = false; turns = ['investigate "C:\\\\app.exe" "q"\n'];
  const o = make({ engine: (_k, _t, _q, signal) => new Promise((ok) => signal.addEventListener('abort', () => { aborted = true; ok({ ok: false, text: 'REA was stopped' }); })) });
  const run = o.instruct('go'); await vi.waitFor(() => expect(states).toContain('acting')); await o.stop('You said stop'); await run;
  expect(aborted).toBe(true); expect(answers).toEqual([]); expect(o.state).toBe('stopped');
});
test('TXT-03 / TXT-04: voice then text, and text then voice, stay in one running task with both recorded', async () => {
  for (const [first, second] of [['voice', 'text'], ['text', 'voice']] as const) {
    desk = new Desk(); turns = [async function* () { yield 'click #0\n'; await wait(300); yield ''; }, 'done "ok"']; seen = [];
    const o = make(), run = o.instruct('make it red', { via: first, raw: first === 'voice' ? 'make it red' : undefined }); await vi.waitFor(() => expect(desk.log).toContain('click 30,20'));
    const id = o.session!.id; await o.instruct('and bold', { via: second }); await run;
    expect(o.session!.id).toBe(id); const said = o.session!.events.filter((e) => e.kind === 'user'); expect(said.map((e) => [e.text, e.via])).toEqual([['make it red', first], ['and bold', second]]);
    expect(prompt(1)).toMatch(/make it red[\s\S]*and bold/); expect(o.state).toBe('done');
  }
});
