import { beforeEach, expect, test } from 'vitest';
import type { Desktop, Observation } from '../../src/main/agent/desktop';
import { Orchestrator, type Hooks } from '../../src/main/agent/orchestrator';
import { gate, type GateContext } from '../../src/main/agent/decide';
import { APPROVAL_TTL_MS, bind, findControl, recheck, remapCommand } from '../../src/main/agent/approval';
import { Ledger, keys } from '../../src/main/agent/execution';
import type { Adapter, ChatRequest } from '../../src/main/providers';
import type { Command } from '../../src/main/agent/commands';
import type { Rect, UiElement, WindowInfo } from '../../src/shared/types';

// Phase 2 (safety and approval). The gate and the approval binding are judged here with fakes for the screen and the model;
// the live fixture-window run is tests/integration/safety-approval.test.ts (SPIDY_SAFETY=1).
const el = (role: string, name: string, x: Partial<UiElement> = {}): UiElement => ({ id: `${role}:${name}`, role, name, rect: [10, 10, 40, 20], enabled: true, ...x });
const ctx = (elements: UiElement[], x: Partial<GateContext> = {}): GateContext => ({ guide: false, elements, processName: 'app', windowTitle: 'App', task: '', private: false, ...x });
const click0: Command = { op: 'click', at: { el: 0 }, button: 'left', count: 1 };

// ---------- 2.1 fail closed ----------
test('blank-name Send-like and Delete-like buttons are never pressed unasked (click or Enter)', () => {
  for (const role of ['Button', 'SplitButton', 'Hyperlink', 'MenuItem', 'Image', 'Custom', 'ListItem']) expect(gate(click0, ctx([el(role, '')])).kind, role).toBe('confirm');
  expect(gate(click0, ctx([el('Button', '   ')], { processName: 'outlook', windowTitle: 'New message' })).kind).toBe('confirm');
  expect(gate(click0, ctx([el('Button', '')], { processName: 'explorer', windowTitle: 'Downloads' })).kind).toBe('confirm');
  expect(gate({ op: 'press', keys: 'enter' }, ctx([el('Button', '', { focused: true })])).kind).toBe('confirm');
  expect(gate({ op: 'press', keys: 'space' }, ctx([el('Button', '', { focused: true })])).kind).toBe('confirm');
  // Named harmless controls stay normal; named sensitive ones still ask.
  expect(gate(click0, ctx([el('Button', 'Bold')])).kind).toBe('allow');
  for (const name of ['Send', 'Delete', 'Pay now', 'Submit', 'Publish', 'Share']) expect(gate(click0, ctx([el('Button', name)])).kind, name).toBe('confirm');
});
test('an unknown coordinate target and an unidentified application fail closed', () => {
  expect(gate({ op: 'click', at: { x: 5, y: 5 }, button: 'left', count: 1 }, ctx([], { unnamed: true })).kind).toBe('confirm');
  const u = ctx([el('Button', 'Bold', { focused: true })], { unidentified: true, processName: '' });
  expect(gate(click0, u).kind).toBe('confirm');
  expect(gate({ op: 'type', text: 'hello' }, u).kind).toBe('confirm');
  expect(gate({ op: 'press', keys: 'enter' }, u).kind).toBe('confirm');
  expect(gate({ op: 'drag', from: { el: 0 }, to: { el: 0 } }, u).kind).toBe('confirm');
  // Scrolling presses nothing; it stays allowed.
  expect(gate({ op: 'scroll', at: null, dx: 0, dy: 3 }, u).kind).toBe('allow');
});
test('an unknown dialog control waits for an OK; buttons that only close the dialog do not', () => {
  const d = (name: string) => ctx([el('Button', name, { focused: true })], { windowClass: '#32770', windowTitle: 'Contoso Setup' });
  for (const name of ['Yes', 'No', 'OK', 'Continue', 'Next >', 'Install', 'Don’t save', 'Repair']) expect(gate(click0, d(name)).kind, name).toBe('confirm');
  for (const name of ['Cancel', 'Close', 'Help', 'Show details']) expect(gate(click0, d(name)).kind, name).toBe('allow');
  expect(gate({ op: 'press', keys: 'enter' }, d('Yes')).kind).toBe('confirm');
  expect(gate({ op: 'press', keys: 'enter' }, ctx([], { windowClass: '#32770' })).kind).toBe('confirm');
  expect(gate({ op: 'press', keys: 'enter' }, d('Cancel')).kind).toBe('allow');
  // A file name field in a Save dialog: typing is fine, Enter in the field is judged by the dialog's text as before.
  expect(gate({ op: 'set', el: 0, text: 'notes.txt' }, ctx([el('Edit', 'File name:')], { windowClass: '#32770' })).kind).toBe('allow');
});
test('password fields are never automated', () => {
  const pw = el('Edit', 'Password', { password: true, focused: true });
  expect(gate(click0, ctx([pw])).kind).toBe('refuse');
  expect(gate({ op: 'type', text: 'x' }, ctx([pw])).kind).toBe('refuse');
  expect(gate({ op: 'set', el: 0, text: 'x' }, ctx([pw])).kind).toBe('refuse');
});

// ---------- 2.2 approval binding ----------
const win = (x: Partial<WindowInfo> = {}): WindowInfo => ({ hwnd: 7, title: 'Mail', process: 'outlook', pid: 41, className: 'rctrl_renwnd32', minimized: false, foreground: true, rect: [0, 0, 1000, 800], ...x });
const obsOf = (elements: UiElement[], active: WindowInfo | null = win(), signature = [1, 1, 1, 1]): Observation => ({ frame: { at: Date.now(), jpeg: null, width: 1000, height: 800, region: [0, 0, 1000, 800], signature, marked: [] }, windows: active ? [active] : [], active, elements, truncated: false });
const SEND = el('Button', 'Send', { id: '9.2', rect: [100, 100, 60, 30] });
test('an approval holds when nothing changed, and follows the control to its new index', () => {
  const b = bind(click0, click0, obsOf([SEND]), 'reply to Ada');
  const r = recheck(b, { task: 'reply to Ada', command: click0, obs: obsOf([el('Text', 'Ada'), SEND]) });
  expect(r.ok).toBe(true);
  if (r.ok) expect(remapCommand(click0, r.remap)).toEqual({ ...click0, at: { el: 1 } });
});
test('a changed target, a switched window, another program, a new task or an old OK invalidates the approval', () => {
  const b = bind(click0, click0, obsOf([SEND]), 'reply to Ada'), now = b.at + 1000;
  const no = (o: Observation, x: { task?: string; command?: Command; at?: number } = {}) => recheck(b, { task: x.task ?? 'reply to Ada', command: x.command ?? click0, obs: o }, x.at ?? now);
  expect(no(obsOf([el('Button', 'Delete', { id: '9.2', rect: [100, 100, 60, 30] })]))).toMatchObject({ ok: false });   // renamed
  expect(no(obsOf([el('Button', 'Send', { id: '9.2', rect: [400, 500, 60, 30] })]))).toMatchObject({ ok: false });     // moved away
  expect(no(obsOf([]))).toMatchObject({ ok: false });                                                                  // gone
  expect(no(obsOf([SEND], win({ hwnd: 8, title: 'Other' })))).toMatchObject({ ok: false });                            // window switch
  expect(no(obsOf([SEND], win({ pid: 99 })))).toMatchObject({ ok: false });                                            // handle reused by another process
  expect(no(obsOf([SEND], null))).toMatchObject({ ok: false });                                                         // window closed
  expect(no(obsOf([SEND], win(), [9, 9, 9, 9]))).toMatchObject({ ok: false });                                          // the screen changed
  expect(no(obsOf([SEND]), { task: 'something else' })).toMatchObject({ ok: false });                                   // task changed
  expect(no(obsOf([SEND]), { command: { ...click0, count: 2 } })).toMatchObject({ ok: false });                         // another action
  expect(no(obsOf([SEND]), { at: b.at + APPROVAL_TTL_MS + 1 })).toMatchObject({ ok: false, why: expect.stringMatching(/old/) }); // expired
  expect(no(obsOf([SEND]))).toMatchObject({ ok: true });
});
test('a coordinate click approval holds only while the window has not moved or resized', () => {
  const c: Command = { op: 'click', at: { x: 120, y: 110 }, button: 'left', count: 1 };
  const b = bind(c, c, obsOf([]), 't');
  expect(recheck(b, { task: 't', command: c, obs: obsOf([]) }).ok).toBe(true);
  expect(recheck(b, { task: 't', command: c, obs: obsOf([], win({ rect: [50, 0, 1000, 800] })) }).ok).toBe(false);
});
test('two identical controls near the same place are ambiguous: the approval does not guess', () => {
  const a = el('Button', 'Send', { id: 'x', rect: [100, 100, 60, 30] }), b2 = el('Button', 'Send', { id: 'y', rect: [104, 100, 60, 30] });
  expect(findControl({ id: 'z', role: 'Button', name: 'Send', rect: [100, 100, 60, 30] }, [a, b2])).toBe(-1);
});

// ---------- 2.4 ledger: duplicates ----------
test('a duplicate action is not run again while the first is running or done', () => {
  const l = new Ledger(), k = keys.open('Chrome');
  const r = l.create({ segmentId: 's', turn: 1, epoch: 1, kind: 'open', target: 'Open Chrome', key: k }); l.validate(r.id, 'low'); l.start(r.id, 1);
  expect(l.byKey(keys.open('chrome.exe'))?.id).toBe(r.id);
  l.finish(r.id, true); expect(l.byKey(k)?.state).toBe('done');
  const f = l.create({ segmentId: 's', turn: 1, epoch: 1, kind: 'open', target: 'Open Notepad', key: keys.open('Notepad') }); l.validate(f.id, 'low'); l.start(f.id, 1); l.finish(f.id, false, 'did not open');
  expect(l.byKey(keys.open('Notepad'))).toBeUndefined(); // a failed step is not counted as done
  expect(f.state).toBe('failed');
});

// ---------- the running agent ----------
const err = (code: string) => Object.assign(new Error(code), { code });
class Desk implements Desktop {
  epoch = 1; log: string[] = []; looks = 0;
  elements: UiElement[] = [el('Button', 'Apply', { id: '1.0', rect: [10, 10, 40, 20] }), el('Button', 'Send', { id: '1.1', rect: [10, 50, 40, 20] })];
  active: WindowInfo | null = win({ hwnd: 7, title: 'App', process: 'app', pid: 1, className: 'AppWnd', rect: [0, 0, 2000, 1000] });
  /** Called on each observe after the first: lets a test change the screen while the person decides. */
  onLook: ((d: Desk) => void) | null = null;
  failClick: string | null = null;
  async observe() { this.log.push('observe'); if (this.looks++ && this.onLook) this.onLook(this); return { frame: { at: Date.now(), jpeg: 'AAAA', width: 1000, height: 500, region: [0, 0, 2000, 1000] as Rect, signature: [1], marked: [] }, windows: this.active ? [this.active] : [], active: this.active, elements: this.elements, truncated: false }; }
  async settle() { return { changed: 0.1, signature: [1] }; }
  async act<T>(kind: string, epoch: number, p: Record<string, unknown> = {}): Promise<T> {
    if (kind === 'rect') return this.elements.find((e) => e.id === p.element)!.rect as T;
    if (kind === 'focusWindow') return true as T;
    if (epoch !== this.epoch) throw err('cancelled');
    if (kind === 'click' && this.failClick) throw err(this.failClick);
    this.log.push(`${kind}${p.x !== undefined ? ` ${p.x},${p.y}` : ''}${p.text ?? p.keys ?? ''}`);
    return { typed: 1 } as T;
  }
  async open(n: string) { this.log.push(`open ${n}`); return { ok: true, detail: 'opened' }; }
  async windows() { return this.active ? [this.active] : []; }
  async focused() { return { role: 'Edit', name: '', password: false }; }
  async cancel() { return ++this.epoch; }
  overlay() {}
}
let desk: Desk, turns: string[], confirms: string[], ok: boolean | (() => Promise<boolean>), answers: string[], seen: ChatRequest[];
const adapter = (): Adapter => ({
  config: { id: 'm', label: 'm', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', hasKey: false, coords: 'pixels' },
  async *stream(req) {
    if (req.system.startsWith('You check whether a computer task is finished')) { yield { type: 'text', text: 'YES' }; return; }
    if (req.system.startsWith('You choose the next step')) { yield { type: 'text', text: '{"option":0}' }; return; }
    if (req.system.startsWith('You find windows') || req.system.startsWith('You look at one screenshot')) { yield { type: 'text', text: '{}' }; return; }
    seen.push(req); yield { type: 'text', text: turns.shift() ?? 'done "ok"' };
  },
  listModels: async () => [], capabilities: async () => ({}) as never,
});
const make = (h: Partial<Hooks> = {}) => new Orchestrator(desk, {
  planner: async () => adapter(), options: async () => ({ cursorSpeed: 1, pauseMs: 0, sendScreenshots: true, custom: '', appHwnd: null, resumeAfterMs: 60 }),
  state: () => {}, answer: (t) => answers.push(t), saved: () => {},
  confirm: async (c) => { confirms.push(c.detail); return typeof ok === 'function' ? ok() : ok; }, ...h,
});
const acts = () => desk.log.filter((l) => l !== 'observe');
beforeEach(() => { desk = new Desk(); turns = []; confirms = []; ok = true; answers = []; seen = []; });

test('agent: an approved Send runs on the re-read screen', async () => {
  turns = ['click #1\n', 'done "sent"'];
  await make().instruct('send it');
  expect(confirms).toHaveLength(1); expect(acts()).toEqual(['click 30,60']);
});
test('agent: the window switched while the person decided, so the approved click does not run', async () => {
  turns = ['click #1\n'];
  desk.onLook = (d) => { d.active = win({ hwnd: 99, title: 'Other app', process: 'other', pid: 5 }); d.onLook = null; };
  await make().instruct('send it');
  expect(confirms.length).toBeGreaterThanOrEqual(1); expect(acts().filter((a) => a.startsWith('click'))).toEqual([]);
});
test('agent: the control changed after the OK (Send became Delete), so nothing is pressed', async () => {
  turns = ['click #1\n'];
  desk.onLook = (d) => { d.elements = [d.elements[0], el('Button', 'Delete all', { id: '1.1', rect: [10, 50, 40, 20] })]; d.onLook = null; };
  await make().instruct('send it');
  expect(acts().filter((a) => a.startsWith('click'))).toEqual([]);
});
test('agent: declining or cancelling leaves the control alone', async () => {
  ok = false; turns = ['click #1\n'];
  const o = make(); await o.instruct('send it');
  expect(confirms).toHaveLength(1); expect(acts()).toEqual([]); expect(o.state).toBe('done');
});
test('agent: a blank-name button and an unidentified application ask first', async () => {
  ok = false; desk.elements = [el('Button', '', { id: '2.0', rect: [10, 10, 40, 20] })]; turns = ['click #0\n'];
  await make().instruct('press it'); expect(confirms[0]).toMatch(/unnamed Button/); expect(acts()).toEqual([]);
  desk = new Desk(); confirms = []; ok = false; desk.active = null; turns = ['click #0\n'];
  await make().instruct('apply'); expect(confirms[0]).toMatch(/could not identify/); expect(acts()).toEqual([]);
});
test('agent: a step that needs an OK waits for the final transcript, not a stable partial', async () => {
  turns = ['click #1\n', 'done "waiting"'];
  await make().instruct('send it', { via: 'voice', segment: { id: 'v1', raw: 'send it', normalized: 'send it', state: 'stable', source: 'voice', at: Date.now() } });
  expect(confirms).toEqual([]); expect(acts()).toEqual([]);
});
test('agent: once the transcript is final (task context says so), the same step asks for the OK', async () => {
  turns = ['click #1\n', 'done "sent"'];
  const o = make(); o.context = { personWords: () => 'send it', promptBlock: () => '', segments: [{ id: 'v2', state: 'final' }] };
  await o.instruct('send it', { via: 'voice', segment: { id: 'v2', raw: 'send it', normalized: 'send it', state: 'stable', source: 'voice', at: Date.now() } });
  expect(confirms).toHaveLength(1); expect(acts()).toEqual(['click 30,60']);
});
test('agent: Stop while the OK is pending: nothing runs afterwards', async () => {
  turns = ['click #1\n'];
  let release!: (v: boolean) => void; ok = () => new Promise<boolean>((r) => { release = r; });
  const o = make(); const run = o.instruct('send it');
  for (let i = 0; i < 50 && !confirms.length; i++) await new Promise((r) => setTimeout(r, 10));
  // Stop first; the person's late "Allow" arrives after it. stop() waits for the run, which waits for the panel's answer.
  const stopped = o.stop('stopped'); release(true); await Promise.all([stopped, run.catch(() => {})]);
  expect(acts()).toEqual([]);
});
test('agent: a takeover during a step ends the task: no further step runs, nothing is reported as done', async () => {
  turns = ['click #0\nclick #0\n'];
  desk.failClick = 'cancelled';
  const o = make(); await o.instruct('apply twice');
  expect(acts()).toEqual([]);
  expect(o.ledger.records.every((r) => r.state !== 'done')).toBe(true);
});
test('agent: a password field is refused even when the model asks for it', async () => {
  desk.elements = [el('Edit', 'Password', { id: '3.0', password: true })]; turns = ['set #0 "hunter2"\n', 'done "x"'];
  await make().instruct('log in'); expect(acts()).toEqual([]);
});
