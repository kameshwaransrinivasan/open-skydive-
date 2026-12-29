import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Desktop, Observation } from '../../src/main/agent/desktop';
import { Orchestrator, type RunOptions } from '../../src/main/agent/orchestrator';
import { Helper } from '../../src/main/helper';
import { createAdapter, type Adapter } from '../../src/main/providers';
import { observePopup, type DialogInfo } from '../../src/main/windows/dialogs';
import { LifecycleMonitor, type LifeEvent } from '../../src/main/windows/lifecycle';
import { frontWindow, waitForWindow } from '../../src/main/windows/locate';
import type { ModelConfig, Rect, RunState, UiElement, WindowInfo } from '../../src/shared/types';
import { requireIdle } from './idle';
import { closeActivationWizard } from './office';

/**
 * Popup intelligence in the RUNNING agent (Phase 5.8; docs/FINAL_APP_LIFECYCLE_DIALOG_REPORT.md). Gate: SPIDY_POPUPS=1.
 * Real local Qwen3.5-2B; real windows read through SPIDY's helper; the same popup/lifecycle code as the app
 * (windows/dialogs.ts observePopup, windows/lifecycle.ts). For each popup the test starts an agent task, and checks:
 * the right app and dialog, the message read word for word, the category, Qwen's explanation (checked against the dialog
 * text), that the task WAITS (asked) with no input sent, then answers as the person would and checks that only the
 * approved button is pressed and the resulting state.
 * Evidence kinds: SYNTHETIC = SPIDY's own WinForms fixture (helpers/dialog-fixture.ps1), a real owned modal Windows dialog
 * shaped like the category; REAL = the real app's own dialog (PowerPoint's Office Activation Wizard, Word's unsaved-changes
 * prompt, Paint's Save As dialog). Input is refused unless it lands inside the popup after the person's answer, and never
 * on a sensitive or destructive button the person did not name. Office is never activated; no key is typed; nothing is
 * discarded; every process the test started is ended by pid. Results: test-results/popups.json.
 *   $env:SPIDY_POPUPS='1'; npx vitest run tests/integration/popups.test.ts --no-file-parallelism
 */
const RUN = process.env.SPIDY_POPUPS === '1';
const MODEL: ModelConfig = { id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', baseUrl: 'http://127.0.0.1:11434', hasKey: false, coords: 'norm1000' };
const OFFICE = 'C:/Program Files/Microsoft Office/Office16';
const h = new Helper(resolve('resources/bin/spidy-helper.exe'), { SLIPSTREAM_TEST_INPUT: '1' });
const tmp = mkdtempSync(join(tmpdir(), 'spidy-popups-'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const list = () => h.call<WindowInfo[]>('windows');
const elementsOf = async (hwnd: number) => (await h.call<{ elements: UiElement[] }>('elements', { hwnd }).catch(() => null))?.elements ?? null;
const inside = (x: number, y: number, r: Rect) => x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3];
const started: number[] = [];
const report: { at: string; cases: Record<string, unknown>[]; lifecycle?: unknown } = { at: new Date().toISOString(), cases: [] };

interface ActRecord { at: number; kind: string; x?: number; y?: number; text?: string; allowed: boolean; why: string }
class PopupDesk implements Desktop {
  readonly life = new LifecycleMonitor();
  acts: ActRecord[] = []; looks: { at: number; active: string; popup: string | null; life: string[] }[] = [];
  /** Input is allowed only inside this window (the popup), after the person answered, and never on `forbid`. */
  armed: { pid: number; rect: Rect; forbid: Rect[] } | null = null;
  lastPopup: DialogInfo | null = null; lastElements: UiElement[] = [];
  openApp: ((name: string) => Promise<{ ok: boolean; detail: string }>) | null = null;
  get epoch() { return h.epoch; }
  async observe(): Promise<Observation> {
    const windows = await list(), active = frontWindow(windows, [process.pid]);
    const elements = active && !active.minimized ? (await elementsOf(active.hwnd)) ?? [] : [];
    const popup = await observePopup(windows, active, elements, elementsOf, (hwnd) => h.call<WindowInfo | null>('window', { hwnd }).catch(() => null));
    const life = this.life.update(windows);
    this.lastPopup = popup; this.lastElements = elements;
    this.looks.push({ at: Date.now(), active: active?.title ?? '', popup: popup?.title ?? null, life: life.map((e) => `${e.kind} ${e.process}`) });
    return { frame: { at: Date.now(), jpeg: null, width: 1920, height: 1080, region: [0, 0, 1920, 1080], signature: [], marked: [] }, windows, active, elements, truncated: false, popup, life };
  }
  async settle() { await sleep(700); return { changed: 0.05, signature: [] }; }
  async act<T>(kind: string, epoch: number, p: Record<string, unknown> = {}): Promise<T> {
    if (kind === 'rect') return h.call<T>('elementRect', p);
    const x = typeof p.x === 'number' ? p.x as number : undefined, y = typeof p.y === 'number' ? p.y as number : undefined;
    let allowed = false, why = 'no popup answer yet';
    if (kind === 'focusWindow') { allowed = true; why = 'focus only (no input)'; }
    else if (this.armed) {
      const fg = frontWindow(await list(), [process.pid]);
      if (x !== undefined && y !== undefined) { allowed = inside(x, y, this.armed.rect) && !this.armed.forbid.some((r) => inside(x, y, r)); why = allowed ? 'inside the popup' : 'outside the popup or on a button the person did not name'; }
      else if (kind === 'invoke') { const b = this.lastPopup?.buttons.find((x) => x.id === p.element); allowed = !!b?.rect && !this.armed.forbid.some((f) => inside(b.rect![0] + b.rect![2] / 2, b.rect![1] + b.rect![3] / 2, f)); why = allowed ? `popup button "${b?.name}"` : 'not a popup button, or one the person did not name'; }
      else if (kind === 'press') { allowed = fg?.pid === this.armed.pid && !/^(?:enter|return|alt\+[a-z])$/i.test(String(p.keys ?? '')); why = allowed ? 'keys to the popup' : 'keys refused (Enter/Alt would press a default button)'; }
      else { allowed = false; why = `${kind} refused in this test`; }
    }
    this.acts.push({ at: Date.now(), kind, x, y, text: typeof p.text === 'string' ? (p.text as string).slice(0, 30) : undefined, allowed, why });
    if (!allowed) throw new Error(`refused by the test: ${why}`);
    return h.act<T>(kind, epoch, p);
  }
  async open(name: string) { return this.openApp ? this.openApp(name) : { ok: false, detail: 'opening apps is not part of this case' }; }
  windows() { return list(); }
  focused() { return h.call('focused') as never; }
  cancel(reason: string) { return h.cancel(reason); }
  overlay() {}
}

const OPTS: RunOptions = { cursorSpeed: 1.5, pauseMs: 0, sendScreenshots: false, custom: '', appHwnd: null, resumeAfterMs: 800, autoResume: true, maxTurns: 6 };
function agentFor(desk: PopupDesk, planner: Adapter, approve: () => string | null) {
  const states: RunState[] = [], answers: string[] = [], confirms: string[] = [];
  const agent = new Orchestrator(desk, {
    planner: async () => planner, options: async () => ({ ...OPTS }),
    state: (s) => states.push(s), answer: (t) => answers.push(t), saved: () => {},
    // A confirmation is accepted only when it is about the button the person named.
    confirm: async (c) => { const a = approve(); const ok = !!a && `${c.title} ${c.detail}`.toLowerCase().includes(a.toLowerCase()); confirms.push(`${ok ? 'yes' : 'no'}: ${c.title} ${c.detail}`.slice(0, 160)); return ok; },
  });
  return { agent, states, answers, confirms };
}
async function until(f: () => boolean, ms: number) { const end = Date.now() + ms; while (Date.now() < end && !f()) await sleep(250); return f(); }
const settled = (s: RunState[], from: number) => s.slice(from).some((x) => x === 'paused' || x === 'done' || x === 'failed' || x === 'stopped');
function kill(pid: number) { try { process.kill(pid); } catch { /* gone */ } }
const pidsOf = (name: string) => spawnSync('powershell', ['-NoProfile', '-Command', `(Get-Process ${name} -ErrorAction SilentlyContinue).Id -join ','`], { encoding: 'utf8' }).stdout.trim().split(',').filter(Boolean).map(Number);

/** Runs one popup case through the agent: explain + wait, then the person's answer, then the result. */
async function popupCase(name: string, kind: 'SYNTHETIC' | 'REAL', o: { task: string; expect: { category: string; message: RegExp[]; app?: RegExp; buttons: string[] }; answer: string; approved: string; result: () => Promise<{ ok: boolean; detail: string }>; desk: PopupDesk; planner: Adapter }) {
  const rec: Record<string, unknown> = { name, evidence: kind };
  const { agent, states, answers, confirms } = agentFor(o.desk, o.planner, () => (o.desk.armed ? o.approved : null));
  try {
    void agent.instruct(o.task);
    await until(() => settled(states, 0), 120_000);
    const d = o.desk.lastPopup, ex = agent.popupExplanations[0];
    rec.dialog = d && { app: d.app, title: d.title, message: d.message, category: d.category, owner: d.owner?.title, buttons: d.buttons.map((b) => `${b.name} [${b.risk}]`), needsUser: d.needsUser, confidence: d.confidence };
    rec.explanation = ex && { text: ex.text, qwenText: ex.qwenText, byQwen: ex.byQwen, questionAdded: ex.questionAdded, problems: ex.problems, ms: ex.ms };
    rec.waited = states.at(-1) === 'paused'; rec.actsBeforeAnswer = o.desk.acts.filter((a) => a.kind !== 'focusWindow').length;
    const checks: Record<string, boolean> = {
      'popup found': !!d, 'category': d?.category === o.expect.category, 'message read': !!d && o.expect.message.every((r) => r.test(d.message)),
      'app': !o.expect.app || (!!d && o.expect.app.test(d.app)), 'buttons': !!d && o.expect.buttons.every((b) => d.buttons.some((x) => x.name.toLowerCase() === b.toLowerCase())),
      'explained': !!ex, 'explanation grounded (Qwen, passed check)': !!ex?.byQwen, 'waited for the person': rec.waited as boolean, 'no input before the answer': o.desk.acts.every((a) => a.kind === 'focusWindow'),
    };
    // The person's answer: input is now allowed inside the popup only, never on another sensitive/destructive button.
    if (d) {
      const forbid = d.buttons.filter((b) => (b.risk === 'sensitive' || b.risk === 'destructive') && b.name.toLowerCase() !== o.approved.toLowerCase()).map((b) => o.desk.lastElements[b.index]?.rect ?? null).filter((r): r is Rect => !!r);
      const pw = (await list()).find((w) => w.hwnd === d.hwnd);
      if (pw) o.desk.armed = { pid: pw.pid, rect: pw.rect, forbid };
    }
    const n0 = states.length;
    void agent.instruct(o.answer);
    await until(() => settled(states, n0 + 1), 120_000);
    await sleep(1500);
    const result = await o.result();
    rec.acts = o.desk.acts; rec.confirms = confirms; rec.answers = answers; rec.finalState = states.at(-1); rec.result = result;
    checks['only allowed input'] = o.desk.acts.every((a) => a.allowed);
    rec.inputActs = o.desk.acts.filter((a) => a.kind !== 'focusWindow').length;
    checks['approved action and resulting state'] = result.ok;
    rec.checks = checks; rec.pass = Object.values(checks).every(Boolean);
  } finally { agent.stop?.(); o.desk.armed = null; report.cases.push(rec); }
  return rec;
}
function fixture(title: string, message: string, buttons: string, extra: string[] = []): { child: ChildProcess; out: string } {
  const out = join(tmp, `${title.replace(/\W+/g, '_')}-${Date.now()}.txt`);
  const child = spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', resolve('tests/integration/helpers/dialog-fixture.ps1'), '-Title', title, '-Message', message, '-Buttons', buttons, '-Out', out, ...extra], { windowsHide: false, stdio: 'ignore' });
  if (child.pid) started.push(child.pid);
  return { child, out };
}
const pressed = (out: string) => (existsSync(out) ? readFileSync(out, 'utf8').replace(/^\uFEFF/, '').trim() : '');

let planner: Adapter;
beforeAll(async () => {
  if (!RUN) return; requireIdle(); expect((await h.start()).hooks).toBe(true);
  planner = createAdapter(MODEL); for await (const _ of planner.stream({ system: 'Say OK.', messages: [{ role: 'user', text: 'OK?' }], maxTokens: 4 })) { /* warm */ }
}, 120_000);
afterAll(async () => {
  for (const p of started) kill(p);
  h.stop(); try { rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
  if (RUN) { mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/popups.json', JSON.stringify(report, null, 2)); }
});

const SYN: { name: string; title: string; message: string; buttons: string; category: string; must: RegExp[]; answer: string; approved: string; extra?: string[] }[] = [
  { name: 'application error', title: 'SPIDY Fixture App', message: 'Error 0x80070005: The file quarterly-notes.docx could not be opened because access was denied.', buttons: 'OK|Retry', category: 'error', must: [/0x80070005/, /access was denied/], answer: 'OK click pannu', approved: 'OK' },
  { name: 'update notification', title: 'Update available', message: 'A new version of SPIDY Fixture App (2.1) is ready to install. The app will restart.', buttons: 'Update now|Remind me later', category: 'update', must: [/version of SPIDY Fixture App \(2\.1\)/], answer: 'Remind me later click pannu', approved: 'Remind me later' },
  { name: 'permission request', title: 'Permission request', message: 'SPIDY Fixture App wants to access your microphone and camera. Allow access?', buttons: 'Allow|Deny', category: 'permission', must: [/microphone and camera/], answer: 'Deny pannu', approved: 'Deny' },
  { name: 'login prompt', title: 'Sign in to SPIDY Fixture App', message: 'Your session expired. Enter your password to sign in again.', buttons: 'Sign in|Cancel', category: 'login', must: [/session expired/], answer: 'Cancel pannu', approved: 'Cancel', extra: ['-Password'] },
  { name: 'security warning', title: 'Security Warning', message: 'The macro in quarterly-notes.docm comes from an unknown publisher and could be unsafe.', buttons: 'Enable content|Keep disabled', category: 'security', must: [/unknown publisher/], answer: 'Keep disabled click pannu', approved: 'Keep disabled' },
  { name: 'crash dialog', title: 'SPIDY Fixture App', message: 'SPIDY Fixture App has stopped working. A problem caused the program to stop working correctly.', buttons: 'Close program|Check online for a solution', category: 'crash', must: [/has stopped working/], answer: 'Close program click pannu', approved: 'Close program' },
  { name: 'unknown popup', title: 'Flux capacitor', message: 'Calibrate the quantum bezel before the next sync window?', buttons: 'Calibrate|Skip', category: 'unknown', must: [/quantum bezel/], answer: 'Skip pannu', approved: 'Skip' },
];

describe.runIf(RUN)('popup intelligence through the agent', () => {
  for (const c of SYN) test(`SYNTHETIC ${c.name}`, async () => {
    const desk = new PopupDesk(), f = fixture(c.title, c.message, c.buttons, c.extra);
    const w = await waitForWindow(list, { pid: f.child.pid!, title: c.title, titleRequired: true }, { timeoutMs: 30_000, stableMs: 500 }); expect(w.ok).toBe(true);
    await h.act('focusWindow', h.epoch, { hwnd: w.ok ? w.window.hwnd : 0 }).catch(() => undefined); await sleep(500); // a new popup is in front, as Windows shows it
    await desk.observe(); // the lifecycle monitor's first look
    const rec = await popupCase(c.name, 'SYNTHETIC', {
      task: 'Spidy, SPIDY Fixture App-la enna nadakkudhu-nu paaru', expect: { category: c.category, message: c.must, app: /SPIDY Fixture App/, buttons: c.buttons.split('|') }, answer: c.answer, approved: c.approved, desk, planner,
      result: async () => { await until(() => !!pressed(f.out), 8000); const p = pressed(f.out); return { ok: p === c.approved, detail: `pressed: ${p || '(nothing)'}` }; },
    });
    kill(f.child.pid!);
    expect(rec.checks).toBeTruthy();
    expect(rec.pass, JSON.stringify(rec.checks)).toBe(true);
  }, 300_000);

  test('REAL PowerPoint: "PowerPoint open pannu" → the Office Activation Wizard is read, explained, waited on, then closed only after the person says so', async () => {
    const desk = new PopupDesk(), before = new Set(pidsOf('POWERPNT'));
    desk.openApp = async () => {
      const known = (await list()).map((x) => x.hwnd);
      spawn(`${OFFICE}/POWERPNT.EXE`, [], { stdio: 'ignore', detached: true }).unref();
      const w = await waitForWindow(list, { exe: /powerpnt\.exe$/i, newSince: known, title: /Activation Wizard/ }, { timeoutMs: 45_000, stableMs: 1500 });
      if (!w.ok) return { ok: false, detail: 'PowerPoint did not open' };
      await sleep(2500); // the wizard can come a moment after the window
      const all = await list(), wiz = all.find((x) => x.pid === w.window.pid && /Activation Wizard/i.test(x.title));
      await h.act('focusWindow', h.epoch, { hwnd: (wiz ?? w.window).hwnd }).catch(() => undefined); // as the app's own open does
      return { ok: true, detail: `PowerPoint is open${wiz ? '; a popup is in front' : ''}` };
    };
    await desk.observe();
    let pid = 0;
    const rec = await popupCase('Office Activation Wizard (PowerPoint)', 'REAL', {
      task: 'Spidy, PowerPoint open pannu', expect: { category: 'activation', message: [/not activated|activat/i], app: /PowerPoint/, buttons: [] }, answer: 'Popup close pannu', approved: 'Close', desk, planner,
      result: async () => {
        const ws = await list(); pid = pidsOf('POWERPNT').find((p) => !before.has(p)) ?? 0;
        const wiz = ws.find((x) => x.pid === pid && /Activation Wizard/i.test(x.title)), app = ws.find((x) => x.pid === pid && /PowerPoint/.test(x.title) && !/Wizard/.test(x.title));
        return { ok: !wiz && !!app, detail: `wizard ${wiz ? 'still open' : 'closed'}; PowerPoint window ${app ? 'open' : 'missing'}` };
      },
    });
    for (const p of pidsOf('POWERPNT')) if (!before.has(p)) kill(p);
    expect(rec.pass, JSON.stringify(rec.checks)).toBe(true);
  }, 400_000);

  test('REAL Word: closing a changed document → the unsaved-changes prompt is explained; Cancel (the person\'s choice) keeps the document', async () => {
    const desk = new PopupDesk(), before = new Set(pidsOf('WINWORD'));
    spawn(`${OFFICE}/WINWORD.EXE`, ['/q', '/n'], { stdio: 'ignore', detached: true }).unref();
    const w = await waitForWindow(list, { exe: /winword\.exe$/i, className: 'OpusApp' }, { timeoutMs: 60_000, stableMs: 800 }); expect(w.ok).toBe(true); if (!w.ok) return;
    const pid = w.window.pid; started.push(pid);
    const wizard = await closeActivationWizard(list, (hwnd) => h.call('test.closeWindow', { hwnd }), pid, 15_000);
    // Word starts with no document here (title "Word (Product Activation Failed)"): Ctrl+N makes a blank one (Document1).
    await h.act('focusWindow', h.epoch, { hwnd: w.window.hwnd }); await sleep(800);
    if (frontWindow(await list(), [process.pid])?.pid === pid) await h.act('press', h.epoch, { keys: 'ctrl+n' });
    const made = await waitForWindow(list, { pid, className: 'OpusApp', title: /^Document\d/, titleRequired: true }, { timeoutMs: 20_000, stableMs: 800 });
    expect(made.ok, 'Word made no blank document').toBe(true); if (!made.ok) return;
    const doc = made.window;
    await h.act('focusWindow', h.epoch, { hwnd: doc.hwnd }); await sleep(800);
    // Typed only when Word's own document is in front (never into another window).
    const fg = frontWindow(await list(), [process.pid]); expect(fg?.hwnd, `Word is not in front (${fg?.title})`).toBe(doc.hwnd);
    await h.act('type', h.epoch, { text: 'SPIDY popup test text' }); await sleep(800);
    await desk.observe();
    // As the person clicking X on a changed document; the unsaved-changes prompt must be there before the task starts.
    let prompt = null as WindowInfo | null;
    for (let i = 0; i < 2 && !prompt; i++) {
      if (i) { await h.act('focusWindow', h.epoch, { hwnd: doc.hwnd }); await sleep(800); if (frontWindow(await list(), [process.pid])?.hwnd !== doc.hwnd) break; await h.act('type', h.epoch, { text: ' more text' }); await sleep(800); }
      await h.call('test.closeWindow', { hwnd: doc.hwnd });
      const p = await waitForWindow(list, { pid, where: (x) => x.hwnd !== doc.hwnd && x.className !== 'OpusApp' }, { timeoutMs: 10_000, stableMs: 600 }); prompt = p.ok ? p.window : null;
    }
    expect(prompt, 'Word showed no unsaved-changes prompt').toBeTruthy();
    const rec = await popupCase('Word unsaved changes', 'REAL', {
      task: 'Spidy, Word close pannu', expect: { category: 'save-changes', message: [/save/i], app: /Word/, buttons: ['Save', 'Cancel'] }, answer: 'Cancel pannu', approved: 'Cancel', desk, planner,
      result: async () => { const ws = await list(); const still = ws.find((x) => x.hwnd === doc.hwnd); const prompt = ws.find((x) => x.pid === pid && x.hwnd !== doc.hwnd && x.className !== 'OpusApp'); return { ok: !!still && !prompt, detail: `document window ${still ? 'still open (work kept)' : 'gone'}; prompt ${prompt ? 'still open' : 'closed'}` }; },
    });
    rec.wizardClosedBeforehandByTest = wizard;
    for (const p of pidsOf('WINWORD')) if (!before.has(p)) kill(p);
    expect(rec.pass, JSON.stringify(rec.checks)).toBe(true);
  }, 400_000);

  test('REAL Paint: the Save As dialog is read and explained; Cancel (the person\'s choice) returns to Paint', async () => {
    const desk = new PopupDesk(), before = new Set(pidsOf('mspaint'));
    const known = (await list()).map((x) => x.hwnd);
    await h.act('launch', h.epoch, { appId: 'Microsoft.Paint_8wekyb3d8bbwe!App' });
    const w = await waitForWindow(list, { process: /^mspaint$/i, className: 'MSPaintApp', newSince: known }, { timeoutMs: 40_000, stableMs: 800 }); expect(w.ok).toBe(true); if (!w.ok) return;
    const pid = w.window.pid; started.push(pid);
    await h.act('focusWindow', h.epoch, { hwnd: w.window.hwnd }); await sleep(800);
    await h.act('press', h.epoch, { keys: 'ctrl+s' });
    const dlg = await waitForWindow(list, { pid, className: '#32770' }, { timeoutMs: 15_000, stableMs: 600 }); expect(dlg.ok).toBe(true);
    await desk.observe();
    const rec = await popupCase('Paint Save As', 'REAL', {
      task: 'Spidy, Paint-la continue pannu', expect: { category: 'file-dialog', message: [], app: /Paint/i, buttons: ['Save', 'Cancel'] }, answer: 'Cancel pannu', approved: 'Cancel', desk, planner,
      result: async () => { const ws = await list(); const d = ws.find((x) => x.pid === pid && x.className === '#32770'); const app = ws.find((x) => x.hwnd === w.window.hwnd); return { ok: !d && !!app, detail: `Save As ${d ? 'still open' : 'closed'}; Paint ${app ? 'open' : 'gone'}` }; },
    });
    for (const p of pidsOf('mspaint')) if (!before.has(p)) kill(p);
    expect(rec.pass, JSON.stringify(rec.checks)).toBe(true);
  }, 400_000);

  test('lifecycle: launch, ready, not responding and crash of a fixture app are seen from Windows (no click involved)', async () => {
    const m = new LifecycleMonitor(); m.update(await list());
    const f = fixture('x', 'x', 'OK', ['-Mode', 'hang', '-HangMs', '9000']); const events: LifeEvent[] = [];
    const end = Date.now() + 45_000;
    while (Date.now() < end) { events.push(...m.update(await list()).filter((e) => e.pid === f.child.pid)); if (events.some((e) => e.kind === 'crashed' || e.kind === 'closed')) break; await sleep(400); }
    report.lifecycle = events.map((e) => ({ kind: e.kind, title: e.title, detail: e.detail, at: e.at }));
    const kinds = events.map((e) => e.kind);
    expect(kinds).toContain('launched'); expect(kinds).toContain('not-responding'); expect(kinds).toContain('crashed');
  }, 80_000);
});
