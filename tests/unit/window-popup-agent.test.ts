import { expect, test } from 'vitest';
import type { Desktop, Observation } from '../../src/main/agent/desktop';
import { Orchestrator } from '../../src/main/agent/orchestrator';
import type { Adapter, ChatRequest } from '../../src/main/providers';
import { readDialog } from '../../src/main/windows/dialogs';
import type { UiElement, WindowInfo } from '../../src/shared/types';

// Popup handling in the agent loop (orchestrator answerPopup / explainPopup) with fakes: control flow only. The real
// popups, apps and Qwen are exercised in tests/integration/popups.test.ts.
const win = (o: Partial<WindowInfo>): WindowInfo => ({ hwnd: 1, title: '', process: 'winword', pid: 5, className: 'OpusApp', minimized: false, foreground: false, rect: [0, 0, 1200, 800], exe: 'C:/x/WINWORD.EXE', ...o } as WindowInfo);
const DOC = win({ hwnd: 10, title: 'Document1 - Word' });
const PROMPT = win({ hwnd: 11, title: 'Microsoft Word', className: 'NUIDialog', owner: 10, foreground: true, rect: [300, 300, 400, 160] });
const EL: UiElement[] = [
  { id: 'e0', role: 'Text', name: 'Want to save your changes to Document1?', rect: [310, 320, 300, 20], enabled: true },
  { id: 'e1', role: 'Button', name: 'Save', rect: [320, 400, 80, 24], enabled: true },
  { id: 'e2', role: 'Button', name: "Don't Save", rect: [420, 400, 80, 24], enabled: true },
  { id: 'e3', role: 'Button', name: 'Cancel', rect: [520, 400, 80, 24], enabled: true },
];
class Desk implements Desktop {
  epoch = 1; log: string[] = []; shown = true;
  async observe(): Promise<Observation> {
    const windows = this.shown ? [DOC, PROMPT] : [DOC], active = this.shown ? PROMPT : DOC;
    return { frame: { at: Date.now(), jpeg: null, width: 1200, height: 800, region: [0, 0, 1200, 800], signature: [], marked: [] }, windows, active, elements: this.shown ? EL : [], truncated: false, popup: this.shown ? readDialog(PROMPT, EL, windows) : null, life: [] };
  }
  async settle() { return { changed: 0.1, signature: [] }; }
  async act<T>(kind: string, _e: number, p: Record<string, unknown> = {}): Promise<T> { this.log.push(`${kind} ${p.x ?? ''},${p.y ?? ''}`); if (kind === 'click') this.shown = false; return {} as T; }
  async windows() { return (await this.observe()).windows; }
  async focused() { return { role: 'Edit', name: '', password: false }; }
  async cancel() { return ++this.epoch; }
  overlay() {}
  async open() { return { ok: true, detail: 'opened' }; }
}
function run(explanation: string, confirm = false) {
  const desk = new Desk(), answers: string[] = [], states: string[] = [], plans: ChatRequest[] = [], confirms: string[] = [];
  const planner: Adapter = {
    config: { id: 'q', label: 'q', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', hasKey: false, coords: 'norm1000' },
    async *stream(req) { if (req.system.startsWith('You explain a popup')) { yield { type: 'text', text: explanation }; return; } plans.push(req); yield { type: 'text', text: 'done "ok"' }; },
    listModels: async () => [], capabilities: async () => ({}) as never,
  };
  const agent = new Orchestrator(desk, { planner: async () => planner, options: async () => ({ cursorSpeed: 1, pauseMs: 0, sendScreenshots: false, custom: '', appHwnd: null, resumeAfterMs: 60 }), state: (s) => states.push(s), answer: (t) => answers.push(t), saved: () => {}, confirm: async (c) => { confirms.push(c.title); return confirm; } });
  return { desk, agent, answers, states, plans, confirms };
}
const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); return f(); };

test('a save prompt is explained and the task waits; "Word close pannu" is not taken as the prompt\'s answer', async () => {
  const r = run('Word-la oru popup vandhirukku: Document1-ku changes save pannanuma nu kekkudhu. Save, Don\'t Save, Cancel irukku. Enna pannanum?');
  void r.agent.instruct('Word close pannu');
  expect(await until(() => r.states.at(-1) === 'paused')).toBe(true);
  expect(r.desk.log).toEqual([]); // nothing pressed
  expect(r.plans).toHaveLength(0); // the planner was not asked to act on the popup
  expect(r.answers[0]).toContain('Document1');
  expect(r.agent.popupExplanations[0].byQwen).toBe(true);
  r.agent.stop();
});

test('the person\'s answer presses only the button they named, and the reply ends when the popup closes', async () => {
  const r = run('Word-la save prompt irukku: Document1 changes save pannanuma? Enna pannanum?');
  void r.agent.instruct('Word close pannu');
  await until(() => r.states.at(-1) === 'paused');
  void r.agent.instruct('Cancel pannu');
  expect(await until(() => r.states.at(-1) === 'done')).toBe(true);
  expect(r.desk.log).toEqual(['click 560,412']); // Cancel's centre, nothing else
  expect(r.answers.at(-1)).toContain('Cancel');
});

test('"Don\'t Save" is destructive: it needs confirmation, and a "no" leaves the popup alone', async () => {
  const r = run('Word-la save prompt: Document1 changes save pannanuma? Enna pannanum?', false);
  void r.agent.instruct('Word close pannu');
  await until(() => r.states.at(-1) === 'paused');
  void r.agent.instruct("Don't Save pannu");
  await until(() => r.confirms.length > 0 && r.states.at(-1) === 'paused');
  expect(r.confirms[0]).toContain("Don't Save");
  expect(r.desk.log).toEqual([]);
  r.agent.stop();
});

test('an ungrounded explanation is replaced by one built from the popup\'s own text', async () => {
  const r = run('Oru popup vandhirukku, naanaa?');
  void r.agent.instruct('Word close pannu');
  await until(() => r.states.at(-1) === 'paused');
  const e = r.agent.popupExplanations[0];
  expect(e.byQwen).toBe(false); expect(e.tries).toBe(2);
  expect(r.answers[0]).toContain('Want to save your changes to Document1?');
  r.agent.stop();
});
