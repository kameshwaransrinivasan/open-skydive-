import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, screen, session as webSession, shell, Tray } from 'electron';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Api, Events, Name } from '../shared/api';
import { LOCAL_DEFAULTS, type Attachment, type Confirmation, type Drawing, type LocalLimits, type ModelConfig, type ModelInfo, type OllamaStatus, type OverlayUpdate, type PanelState, type Rebuild, type Rect, type Settings } from '../shared/types';
import { LiveDesktop } from './agent/desktop-live';
import { isForAgent, isStop } from './agent/decide';
import { modelError, Orchestrator, pick } from './agent/orchestrator';
import { Craft, missingFrom } from './engines/craft';
import { Engines } from './engines/install';
import { investigationText, Rea } from './engines/rea';
import { Helper } from './helper';
import { freemem } from 'node:os';
import * as ollama from './providers/ollama';
import { createAdapter, ProviderError, type Adapter } from './providers';
import { testModel } from './providers/check';
import { evaluateLive } from './providers/live-eval';
import { drawFrame } from './providers/live-frame';
import { speak } from './providers/test-speech';
import { adoptOld, Store } from './store';
import { SpidyBridge } from './spidy/bridge';
import { stripWake } from './spidy/language';
import { MemoryStore } from './spidy/memory';
import { SpidyStt, SpidyWakeWord, type Partial as SttPartial, type Transcript } from './spidy/voice';
import { earlyOpen } from './spidy/early';

const env = (k: string) => process.env[`SPIDY_${k}`] ?? process.env[`SLIPSTREAM_${k}`];
const TEST = env('TEST') === '1' && !app.isPackaged;
const NAME = 'SPIDY COMPUTER';
if (env('DATA')) app.setPath('userData', env('DATA')!); else { const to = join(app.getPath('appData'), NAME); adoptOld(join(app.getPath('appData'), 'Slipstream'), to); app.setPath('userData', to); }
app.setAppUserModelId('app.spidy.computer');
if (!app.requestSingleInstanceLock()) app.quit(); else void app.whenReady().then(start).catch((e) => { dialog.showErrorBox(`${NAME} could not start`, String((e as Error).message)); app.quit(); });

const dist = __dirname, asset = (f: string) => join(dist, f);
const helperExe = () => (app.isPackaged ? join(process.resourcesPath, 'bin', 'spidy-helper.exe') : join(dist, '..', 'resources', 'bin', 'spidy-helper.exe'));
const oldOr = (old: string, fresh: string) => (existsSync(old) && !existsSync(fresh) ? old : fresh); // REA and Craft installed by Slipstream are reused
const sidecarDir = () => (app.isPackaged ? join(process.resourcesPath, 'sidecars') : join(dist, '..', 'sidecars'));
const PANEL = { width: 460, height: 560 };
type Role = 'panel' | 'overlay' | 'workspace' | 'capture';

async function start() {
  const store = new Store(app.getPath('userData'), app.getPath('documents')), helper = new Helper(helperExe(), TEST ? { SLIPSTREAM_TEST_INPUT: '1' } : {});
  const roles = new Map<number, Role>(); const overlays = new Map<number, BrowserWindow>(); let panel: BrowserWindow, capture: BrowserWindow, workspace: BrowserWindow | null = null, tray: Tray, quitting = false, tab = 'work';
  let drawings: Drawing[] = [], cursor: OverlayUpdate['cursor'], draftTimer: NodeJS.Timeout | null = null, idleCapture: NodeJS.Timeout | null = null, panelAnswerTimer: NodeJS.Timeout | null = null;
  const pending = new Map<string, (ok: boolean) => void>();
  const state: PanelState = { run: 'idle', status: '', listening: false, micLevel: 0, partial: '', captureActive: false, confirmation: null, answer: '', error: '', sessionId: null, modelLabel: '', modelLocal: false, ready: { model: false, consent: false }, shortcut: store.settings.shortcut, theme: store.settings.theme, raw: '', stable: '', muted: store.settings.micMuted, wake: 'OFF', speech: 'off' };
  const memory = new MemoryStore(store.dir);
  if (store.removed.length) setTimeout(() => push({ answer: `SPIDY COMPUTER uses Google Gemini, Ollama and LM Studio only, so these model settings were not carried over: ${store.removed.map((m) => `${m.label} (${m.kind})`).join(', ')}. Any API keys saved for them are still in Windows Credential Manager under “Slipstream/”; delete them there if you no longer need them.` }), 3000);

  // ---- windows
  const make = (role: Role, o: Electron.BrowserWindowConstructorOptions) => {
    const w = new BrowserWindow({ show: false, icon: asset('icon.png'), ...o, webPreferences: { preload: asset('preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: role === 'workspace', spellcheck: false } });
    const id = w.webContents.id; roles.set(id, role); w.on('closed', () => roles.delete(id));
    w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
    w.webContents.on('will-navigate', (e) => e.preventDefault()); w.setMenu(null); void w.loadFile(asset('index.html'), { query: { view: role } }); return w;
  };
  const float = { frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000' } as const;
  const send = <K extends keyof Events>(name: K, value: Events[K], ...to: (BrowserWindow | null)[]) => { for (const w of to.length ? to : [panel, workspace]) if (w && !w.isDestroyed()) w.webContents.send(`ev:${name}`, value); };
  let pushTimer: NodeJS.Timeout | null = null; const push = (patch: Partial<PanelState>) => { Object.assign(state, patch); pushTimer ??= setTimeout(() => { pushTimer = null; send('panel', state); tray?.setToolTip(`${NAME}${state.status ? ` — ${state.status}` : ''}`); }, 30); };
  const refreshReady = () => { const s = store.settings, m = s.models.find((x) => x.id === s.plannerId); push({ ready: { model: !!m, consent: s.consent.screen && s.consent.control }, modelLabel: m ? `${m.label} · ${m.kind === 'gemini' ? 'Gemini (cloud)' : m.kind === 'ollama' ? 'Ollama (this computer)' : 'LM Studio (this computer)'}` : '', modelLocal: !!m && m.kind !== 'gemini', shortcut: s.shortcut, theme: s.theme }); };

  const panelHome = (d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())) => { const a = d.workArea, p = store.settings.panelPosition; return { x: Math.round(p === 'left' ? a.x + 12 : p === 'right' ? a.x + a.width - PANEL.width - 12 : a.x + (a.width - PANEL.width) / 2), y: a.y }; };
  panel = make('panel', { ...float, ...PANEL, title: `${NAME} panel` }); panel.setAlwaysOnTop(true, 'screen-saver'); panel.setContentProtection(true); panel.setIgnoreMouseEvents(true, { forward: true });
  panel.on('close', (e) => { if (!quitting) { e.preventDefault(); panel.hide(); } });
  const showPanel = () => { if (!panel.isVisible()) panel.setPosition(panelHome().x, panelHome().y); panel.show(); panel.focus(); send('focusInput', null, panel); if (store.settings.listenOnOpen && store.settings.consent.microphone && !state.listening) void voiceOn().catch(showError); };
  const togglePanel = () => { if (panel.isVisible()) hidePanel(); else showPanel(); };
  const hidePanel = () => { void voiceOff(); panel.hide(); };
  capture = make('capture', { title: `${NAME} capture`, width: 320, height: 200, skipTaskbar: true, focusable: false });
  const captureReady = new Promise<void>((ok) => ipcMain.once('capture:ready', () => ok()));

  const physical = (d: Electron.Display): Rect => { const r = screen.dipToScreenRect(null, d.bounds); return [r.x, r.y, r.width, r.height]; };
  const layoutOverlays = () => {
    for (const [id, w] of overlays) if (!screen.getAllDisplays().some((d) => d.id === id)) { w.destroy(); overlays.delete(id); }
    for (const d of screen.getAllDisplays()) { const w = overlays.get(d.id); if (w) { w.setBounds(d.bounds); continue; } const n = make('overlay', { ...float, ...d.bounds, focusable: false, title: `${NAME} overlay` }); n.setAlwaysOnTop(true, 'screen-saver'); n.setContentProtection(true); n.setIgnoreMouseEvents(true, { forward: true }); n.webContents.on('did-finish-load', () => paint({})); overlays.set(d.id, n); }
    if (panel.isVisible()) { const h = panelHome(); panel.setPosition(h.x, h.y); }
  };
  function paint(u: OverlayUpdate) {
    if (u.drawings) drawings = u.drawings; if (u.cursor) cursor = u.cursor; const any = drawings.length > 0 || (cursor?.visible && store.settings.overlay.companion);
    for (const d of screen.getAllDisplays()) { const w = overlays.get(d.id); if (!w || w.isDestroyed()) continue; if (any && !w.isVisible()) w.showInactive(); send('overlay', { drawings, cursor: cursor ? { ...cursor, visible: cursor.visible && store.settings.overlay.companion } : undefined, style: store.settings.overlay, origin: physical(d), scale: d.scaleFactor }, w); }
    if (!any) setTimeout(() => { if (!drawings.length && !cursor?.visible) for (const w of overlays.values()) if (!w.isDestroyed()) w.hide(); }, 500);
  }
  const openWorkspace = (t?: string) => {
    if (t) tab = t; if (workspace && !workspace.isDestroyed()) { if (t) send('tab', t, workspace); if (workspace.isMinimized()) workspace.restore(); workspace.show(); workspace.focus(); return; }
    workspace = make('workspace', { width: 1080, height: 740, minWidth: 780, minHeight: 540, title: NAME, backgroundColor: nativeTheme.shouldUseDarkColors ? '#17191c' : '#f4f5f6', titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#e8eaec' : '#23272b', height: 40 } });
    const w = workspace; w.once('ready-to-show', () => w.show()); w.on('closed', () => { workspace = null; });
  };

  // ---- screen permission: only the capture window, only after consent
  // No renderer ever gets the microphone (the speech engine owns it); only the capture window gets the screen, after consent.
  webSession.defaultSession.setPermissionRequestHandler((wc, permission, done, details) => done(roles.get(wc.id) === 'capture' && store.settings.consent.screen && (permission === 'display-capture' || (permission === 'media' && !(details as { mediaTypes?: string[] }).mediaTypes?.includes('audio')))));
  webSession.defaultSession.setPermissionCheckHandler((wc, permission) => !!wc && roles.get(wc.id) === 'capture' && permission === 'media');

  // ---- core
  const live = new LiveDesktop(helper, () => (capture.isDestroyed() ? null : capture), paint, () => [process.pid, ...app.getAppMetrics().map((m) => m.pid)]);
  live.onCapture = (on) => push({ captureActive: on });
  const keyName = (id: string) => `model-${id}`;
  const adapterFor = async (id: string): Promise<Adapter | null> => { const m = store.settings.models.find((x) => x.id === id); return m ? createAdapter(m, m.hasKey ? await helper.call<string | null>('vault.get', { name: keyName(m.id) }) : null) : null; };
  /**
   * Said once at start, so a dead main model is not discovered only after the first instruction. A local main model gets one
   * quick request to its own server; a Gemini main model gets none (the first task shows Gemini's own answer, including a key problem).
   */
  const checkMainModel = async () => {
    const m = store.settings.models.find((x) => x.id === store.settings.plannerId);
    if (!m) { push({ error: store.settings.models.length ? 'No main model is chosen. Pick one in Settings › Models.' : 'Add a model in Settings › Models: Gemini, or Ollama or LM Studio on this computer.' }); return; }
    if (m.kind === 'gemini') { if (!m.hasKey) push({ error: `Main model ${m.label} (Gemini) has no API key. Enter it in Settings › Models.` }); return; }
    try { await (await adapterFor(m.id))!.listModels(AbortSignal.timeout(2500)); }
    catch (e) { push({ error: modelError(m, e instanceof ProviderError ? e : new ProviderError('network', (e as Error).message)) }); }
  };
  const requirePlanner = async () => { const a = await adapterFor(store.settings.plannerId); if (!a) throw new ProviderError('bad_request', 'Choose a model in Settings → Models first.'); return a; };
  const releaseCapture = () => { if (idleCapture) clearTimeout(idleCapture); idleCapture = setTimeout(() => { if (!agent.active && !state.listening) void live.endCapture(); }, 4000); };
  const confirm = (c: Confirmation, signal?: AbortSignal) => new Promise<boolean>((resolve) => {
    if (!panel.isVisible()) panel.showInactive(); push({ confirmation: c }); const t = setTimeout(() => end(false), 60_000), stop = () => end(false);
    const end = (ok: boolean) => { if (!pending.delete(c.id)) return; clearTimeout(t); signal?.removeEventListener('abort', stop); push({ confirmation: null }); resolve(ok); }; pending.set(c.id, end); signal?.addEventListener('abort', stop, { once: true });
  });
  const agent: Orchestrator = new Orchestrator(live, {
    planner: requirePlanner, decider: () => adapterFor(store.settings.deciderId), fallback: () => (store.settings.fallbackId ? adapterFor(store.settings.fallbackId) : Promise.resolve(null)),
    options: async () => {
      const s = store.settings; let appHwnd: number | null = null;
      if (s.capture === 'app') { const w = pick(await live.windows(), s.captureApp); if (!s.captureApp || !w) throw new ProviderError('bad_request', `SPIDY COMPUTER is limited to “${s.captureApp || 'one app'}”, which is not open. Open it, or change this in Settings → Privacy.`); appHwnd = w.hwnd; }
      live.maxEdge = s.models.find((m) => m.id === s.plannerId)?.kind === 'ollama' ? 1024 : 1366; // encoding a large picture takes a small local model most of its time
      return { cursorSpeed: s.cursorSpeed, pauseMs: s.pace === 'deliberate' ? 600 : s.pace === 'fast' ? 0 : 120, sendScreenshots: s.sendScreenshots, custom: s.customInstructions, appHwnd, autoResume: s.autoResume, resumeAfterMs: s.resumeAfterMs, speed: s.modelSpeed, memory: s.memory.enabled ? memory.forPrompt() : '' };
    },
    state: (run, status) => { push({ run, status, sessionId: agent.session?.id ?? null, ...(run === 'observing' ? { error: '' } : {}) }); if (['done', 'failed', 'stopped'].includes(run)) releaseCapture(); },
    answer: (text) => { push({ answer: text }); if (panelAnswerTimer) clearTimeout(panelAnswerTimer); if (!panel.isVisible()) panel.showInactive(); }, saved: (s) => { store.saveSession(s); send('session', s); }, confirm,
    beforeKeyboard: async (hwnd, signal) => {
      if (!store.settings.keepFocus) return; // without Keep Focus, typing to SPIDY pauses the task as any other typing does
      while (drafting && !signal.aborted) { push({ status: 'Waiting for you to finish typing to SPIDY' }); await new Promise((r) => setTimeout(r, 150)); }
      if (hwnd && panel.isFocused()) await helper.act('focusWindow', helper.epoch, { hwnd }).catch(() => {});
    },
    afterAction: async () => { if (store.settings.keepFocus && panel.isVisible() && !panel.isFocused()) { await helper.act('focusWindow', helper.epoch, { hwnd: panelHwnd() }).catch(() => {}); } },
    remember: (text) => { if (!store.settings.memory.enabled) return 'Memory is turned off, so nothing was kept.'; try { memory.add(text, 'agent'); sendMemory(); return `Remembered: ${text}`; } catch (e) { return (e as Error).message; } },
    engine: (kind, target, text, signal) => (kind === 'investigate' ? investigate(target, text, signal) : rebuild(target, text, signal)),
  });
  /** REA inside a task: the real engine runs, its progress shows as the task status, and its findings return into the session. */
  const investigate = async (target: string, question: string, signal: AbortSignal) => {
    const m = await requirePlanner().catch(() => null); let started: ReturnType<typeof rea.start>;
    try { started = rea.start(target, question, m); } catch (e) { return { ok: false, text: `REA could not start: ${(e as Error).message}` }; }
    const stop = () => rea.stop(started.investigation.id); signal.addEventListener('abort', stop, { once: true });
    const i = await started.finished.finally(() => signal.removeEventListener('abort', stop));
    return { ok: i.status === 'done', text: investigationText(i) };
  };
  /** Craft Anything inside a task: Study → Build → Check → Ready as Craft itself reports it. Questions and approvals are answered on the Work page. */
  const rebuild = async (target: string, request: string, signal: AbortSignal) => {
    let r: Rebuild; try { r = await craft.start({ target, request }); } catch (e) { return { ok: false, text: `Craft Anything could not start: ${(e as Error).message}` }; }
    const stop = () => void craft.pause(r.id, true).catch(() => {}); signal.addEventListener('abort', stop, { once: true });
    try { while (!signal.aborted) { await new Promise((ok) => setTimeout(ok, 2500)); r = craft.get(r.id); if (!r.running && r.status !== 'Pausing' && r.status !== 'Stopping') break; } }
    finally { signal.removeEventListener('abort', stop); }
    const check = r.check as { passed?: boolean; similarity?: number | null; note?: string } | undefined;
    const text = [`Craft Anything: ${r.status}${r.note && !r.note.startsWith(r.status) ? `. ${r.note}` : ''}.`, check ? `Last check: ${check.passed ? 'works' : 'failed'}${check.similarity != null ? `, ${Math.round(check.similarity)}% alike` : ''}${check.note ? ` (${check.note})` : ''}.` : 'No check has run yet.', r.folder ? `Project: ${r.folder}` : '', r.error ? `Problem: ${r.error}` : ''].filter(Boolean).join('\n');
    return { ok: r.stage === 'ready' && !r.error, text };
  };
  const engineStatus = (text: string) => { if (agent.active) push({ status: text }); };
  const showError = (e: unknown) => push({ error: (e as Error).message, run: agent.active ? state.run : 'idle', status: '' });
  const instruct = async (text: string, from: { raw?: string; via?: 'voice' | 'text' | 'spidy' } = {}, attachments: Attachment[] = []) => {
    if (isStop(text) || (from.raw && isStop(from.raw))) { await stopAll('You said stop'); return; }
    const s = store.settings; if (!s.consent.screen || !s.consent.control) { push({ error: 'SPIDY COMPUTER needs your permission to see and control the screen.' }); openWorkspace('settings:privacy'); return; }
    if (idleCapture) clearTimeout(idleCapture); push({ answer: '', error: '', partial: '' });
    // Give the keyboard back to the app the person was in, so the first keystroke lands there and not in our panel.
    if (!agent.active) { const own = new Set(app.getAppMetrics().map((m) => m.pid)), top = (await live.windows()).find((w) => !w.minimized && !own.has(w.pid)); if (top && panel.isFocused()) { panel.blur(); await helper.act('focusWindow', helper.epoch, { hwnd: top.hwnd }).catch(() => {}); } }
    void agent.instruct(text, from, attachments).catch(showError);
  };
  /** Pictures from the panel: at most 3, JPEG or PNG, each under 6 MB once encoded. Kept in memory for the task only. */
  const checkAttachments = (a: unknown): Attachment[] => { if (a == null) return []; if (!Array.isArray(a) || a.length > 3) throw new Error('Attach up to 3 pictures.'); return a.map((x: any) => { if (!['image/jpeg', 'image/png'].includes(x?.mediaType) || typeof x.base64 !== 'string' || x.base64.length > 8_000_000 || !/^[A-Za-z0-9+/=]+$/.test(x.base64.slice(0, 200))) throw new Error('That picture could not be used. Use a JPEG or PNG under 6 MB.'); return { mediaType: x.mediaType, base64: x.base64, name: typeof x.name === 'string' ? x.name.slice(0, 80) : undefined }; }); };
  const stopAll = async (why: string) => { for (const f of [...pending.values()]) f(false); await agent.stop(why); };

  // ---- SPIDY voice: WakeWord (C:\SPIDY-WakeWord) → Parakeet Tamil Kili INT8 + Tanglish Normalizer (C:\SPIDY-STT)
  let drafting = false, voiceIdle: NodeJS.Timeout | null = null, byWake = false, early = new Set<number>();
  const panelHwnd = () => { const b = panel.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : b.readUInt32LE(0); };
  const paths = () => ({ sttRoot: store.settings.spidy.sttRoot, wakeRoot: store.settings.spidy.wakeRoot, sidecars: sidecarDir() });
  const stt = new SpidyStt(paths()), wake = new SpidyWakeWord(paths());
  const sendMemory = () => send('memory', memory.list());
  const armIdle = () => { if (voiceIdle) clearTimeout(voiceIdle); if (byWake) voiceIdle = setTimeout(() => { if (state.listening && !agent.active) void voiceOff(); }, 15_000); };
  stt.on('level', (l: number) => push({ micLevel: state.muted ? 0 : l }));
  stt.on('ready', () => push({ speech: 'ready' }));
  // Work starts while the person is still speaking: the screen is captured at the first sound, "stop" acts on a partial
  // result, and a safe first step (opening a named app) starts as soon as the words for it are stable.
  stt.on('speaking', () => { if (voiceIdle) clearTimeout(voiceIdle); if (store.settings.consent.screen && !agent.active) void live.observe({ image: false, appHwnd: null }).catch(() => {}); });
  stt.on('partial', (p: SttPartial) => {
    push({ partial: p.normalized, raw: p.raw, stable: p.stableNormalized });
    if (isStop(p.normalized) || isStop(p.raw) || isStop(stripWake(p.stableNormalized))) { if (agent.active) void stopAll('You said stop'); return; }
    const name = earlyOpen(stripWake(p.stableNormalized)); const s = store.settings;
    if (name && !agent.active && !early.has(p.id) && s.consent.control && s.consent.screen && s.capture === 'display') { early.add(p.id); void live.open(name, helper.epoch, AbortSignal.timeout(8000), true).then((r) => { if (r?.ok) push({ status: `Started early: opened ${name}` }); }).catch(() => {}); }
  });
  stt.on('final', async (t: Transcript) => {
    push({ partial: '', raw: '', stable: '' }); armIdle(); const text = stripWake(t.normalized), raw = t.raw; if (!text) return;
    if (isStop(text) || isStop(raw)) { void stopAll('You said stop'); return; }
    if (!isForAgent(text)) return;
    // The normalizer marks corrections it is not sure of: show the person what was understood before acting on it.
    if (t.requiresConfirmation && !(await confirm({ id: randomUUID(), title: 'Did I hear that right?', detail: `“${text}”${raw !== t.normalized ? ` (heard: “${raw}”)` : ''}` }))) return;
    void instruct(text, { raw, via: 'voice' });
  });
  stt.on('error', (m: string) => push({ error: m })); stt.on('stopped', () => { if (state.listening) push({ listening: false, micLevel: 0 }); });
  wake.on('state', (w: string) => push({ wake: w }));
  wake.on('wake', () => { if (state.muted || !store.settings.consent.microphone) return; if (agent.active && state.listening) return; byWake = true; if (!panel.isVisible()) { panel.setPosition(panelHome().x, panelHome().y); panel.showInactive(); } if (!state.listening) void voiceOn().then(armIdle).catch(showError); else armIdle(); });
  wake.on('error', (m: string) => push({ error: `Wake word: ${m}` }));
  const wakeSync = () => { const s = store.settings; if (s.wakeWord && s.consent.microphone && !s.micMuted) wake.start(); else void wake.stop(); };
  // Speech comes first on an 8 GB machine: when voice starts while a local model sits in memory and free RAM is low,
  // the local model is unloaded (it reloads on its next request, ~7 s). The wake word is never paused for it.
  const roomForSpeech = async () => {
    const m = store.settings.models.find((x) => x.id === store.settings.plannerId); if (m?.kind !== 'ollama' || freemem() > 900 * 1048576) return;
    const st = await ollama.status(m).catch(() => null); if (!st?.loaded) return;
    await ollama.unload(m).catch(() => {}); push({ status: `Memory was low (${Math.round(freemem() / 1048576)} MB free), so ${m.label} was unloaded to make room for speech. It loads again on its next request.` });
  };
  const voiceOn = async (manual = false) => {
    await roomForSpeech().catch(() => {});
    const s = store.settings; if (!s.consent.microphone) { push({ error: 'Turn on the microphone in Settings → Privacy first.' }); openWorkspace('settings:privacy'); return; }
    if (manual) byWake = false; push({ speech: stt.alive ? 'ready' : 'loading', error: '' });
    try { await stt.start(s.microphoneId, s.noiseCancel); } catch (e) { push({ speech: 'error' }); throw e; } stt.mute(state.muted); push({ listening: true, speech: 'ready', error: '' });
  };
  const voiceOff = async () => { if (voiceIdle) clearTimeout(voiceIdle); if (!state.listening) return; push({ listening: false, micLevel: 0, partial: '', raw: '', stable: '' }); await stt.stop(); releaseCapture(); };
  const setMute = (on: boolean) => { push({ muted: on }); store.update({ micMuted: on }); stt.mute(on); if (on) wake.pause(); else wakeSync(); send('settings', store.settings); };
  ipcMain.on('capture:lost', (e, what: string) => { if (roles.get(e.sender.id) !== 'capture') return; if (what === 'screen') live.captureLost(); });

  helper.on('user_input', () => agent.personInput());
  helper.on('esc_esc', () => { if (agent.active) void stopAll('Stopped with Esc Esc'); });
  helper.on('hooks_lost', () => { if (agent.active) void stopAll('Windows turned off input monitoring, so SPIDY COMPUTER stopped to stay safe'); });
  helper.on('lost', () => { void stopAll('The desktop helper stopped').catch(() => {}); push({ error: 'The desktop helper stopped and is restarting.' }); setTimeout(() => void helper.start().then(() => push({ error: '' })).catch(showError), 800); });

  const engines = new Engines(env('ENGINES') ?? oldOr(join(process.env.LOCALAPPDATA ?? app.getPath('userData'), 'Slipstream', 'engines'), join(process.env.LOCALAPPDATA ?? app.getPath('userData'), NAME, 'engines')), () => void engines.status().then((s) => send('engines', s)));
  const rea = new Rea(engines, join(store.dir, 'investigations'), (i) => { send('investigation', i); if (i.status === 'running') engineStatus(`REA: ${i.steps.length} tools finished${i.steps.length ? `, last ${i.steps[i.steps.length - 1].tool}` : ''}`); }), craft = new Craft(engines, join(store.dir, 'rebuilds'), () => store.settings.projectsDir, (r) => { send('rebuild', r); if (r.running) engineStatus(`Craft Anything: ${r.stage} · ${r.status}${r.waiting.length ? ' · waiting for you on the Work page' : ''}`); });

  // ---- API
  let lastMain = store.settings.plannerId;
  const saved = (s: Settings) => { send('settings', s); refreshReady(); paint({}); if (s.plannerId !== lastMain) { lastMain = s.plannerId; push({ error: '' }); void checkMainModel(); } return s; };
  const cleanLocal = (l: LocalLimits): LocalLimits => ({ contextTokens: Math.min(32768, Math.max(2048, Math.round(Number(l.contextTokens) || LOCAL_DEFAULTS.contextTokens))), maxOutput: Math.min(4096, Math.max(128, Math.round(Number(l.maxOutput) || LOCAL_DEFAULTS.maxOutput))), keepAliveMin: Math.min(60, Math.max(0, Number(l.keepAliveMin ?? LOCAL_DEFAULTS.keepAliveMin))) });
  const cleanModel = (c: ModelConfig): ModelConfig => ({ id: /^[\w-]{1,40}$/.test(c.id) ? c.id : randomUUID().slice(0, 12), label: String(c.label || c.model).slice(0, 80), kind: c.kind, model: String(c.model).trim(), baseUrl: c.baseUrl?.trim() || undefined, hasKey: !!c.hasKey, coords: c.coords ?? 'auto', capabilities: c.capabilities, ...(c.kind === 'ollama' && c.local ? { local: cleanLocal(c.local) } : {}) });
  const tempAdapter = async (c: ModelConfig, key: string | null) => { const m = cleanModel(c), old = store.settings.models.find((x) => x.id === m.id); if (!key && m.hasKey && old && (old.kind !== m.kind || old.baseUrl !== m.baseUrl)) throw new Error('Enter the key again: the provider or address changed.'); return createAdapter(m, key || (m.hasKey ? await helper.call<string | null>('vault.get', { name: keyName(m.id) }) : null)); };
  const registerShortcut = (accel: string) => { let ok = false; try { ok = globalShortcut.register(accel, togglePanel); } catch { /* not a valid combination */ } return ok; };
  const registerStop = (accel: string) => { let ok = false; try { ok = globalShortcut.register(accel, () => void stopAll('Stopped with the stop shortcut')); } catch { /* not valid */ } return ok; };
  const syncKeepFocus = () => void helper.call('input.keepFocus', { on: store.settings.keepFocus, pids: [process.pid, ...app.getAppMetrics().map((m) => m.pid)] }).catch(() => {});
  // The main SPIDY assistant reaches SPIDY COMPUTER through a local, token-protected named pipe; requests use the same
  // agent, safety gate and confirmations as the person's own instructions.
  const bridge = new SpidyBridge(store.dir, { instruct: (t) => instruct(t, { via: 'spidy' }), stop: () => stopAll('Stopped by SPIDY'), status: () => ({ run: state.run, status: state.status, answer: state.answer, sessionId: state.sessionId, listening: state.listening, wake: state.wake, model: state.modelLabel }), show: showPanel });
  let drag: { x: number; y: number; wx: number } | null = null;
  const api: { [K in Name]: (...a: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>> } = {
    boot: async () => ({ settings: store.settings, panel: state, engines: await engines.status(), version: app.getVersion(), tab }),
    updateSettings: (patch) => {
      const allowed = new Set(['shortcut', 'stopShortcut', 'listenOnOpen', 'cursorSpeed', 'pace', 'modelSpeed', 'keepFocus', 'autoResume', 'resumeAfterMs', 'overlay', 'panelPosition', 'theme', 'microphoneId', 'noiseCancel', 'wakeWord', 'capture', 'captureApp', 'sendScreenshots', 'customInstructions', 'memory', 'plannerId', 'deciderId', 'fallbackId', 'projectsDir', 'spidy']);
      const p = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.has(k))) as Partial<Settings>;
      if (p.shortcut && p.shortcut !== store.settings.shortcut) { const old = store.settings.shortcut; if (!registerShortcut(p.shortcut)) throw new Error('Another app already uses that shortcut, or it is not valid.'); globalShortcut.unregister(old); }
      if (p.stopShortcut && p.stopShortcut !== store.settings.stopShortcut) { const old = store.settings.stopShortcut; if (!registerStop(p.stopShortcut)) throw new Error('Another app already uses that shortcut, or it is not valid.'); globalShortcut.unregister(old); }
      if (p.cursorSpeed !== undefined) p.cursorSpeed = Math.min(4, Math.max(0.25, Number(p.cursorSpeed) || 1)); if (p.resumeAfterMs !== undefined) p.resumeAfterMs = Math.min(10_000, Math.max(500, Number(p.resumeAfterMs) || 1500));
      if (p.memory) p.memory = { enabled: p.memory.enabled === true }; if (p.spidy) p.spidy = { ...store.settings.spidy, ...p.spidy };
      const s = store.update(p); if (p.theme) nativeTheme.themeSource = p.theme; if (p.panelPosition && panel.isVisible()) panel.setPosition(panelHome().x, panelHome().y);
      if (p.noiseCancel !== undefined) stt.noise(p.noiseCancel); if (p.wakeWord !== undefined) wakeSync(); if (p.keepFocus !== undefined) syncKeepFocus(); if (p.spidy?.bridge !== undefined) void (p.spidy.bridge ? bridge.start() : bridge.stop()); return saved(s);
    },
    setConsent: async (kind, on) => { const s = store.update({ consent: { ...store.settings.consent, [kind]: on === true } }); if (!on) { if (kind === 'microphone') { await voiceOff(); await wake.stop(); } else await stopAll('Permission was turned off'); if (kind === 'screen') await live.endCapture(); } else if (kind === 'microphone') wakeSync(); return saved(s); },
    saveModel: async (config, key, makeMain) => {
      const m = cleanModel(config), old = store.settings.models.find((x) => x.id === m.id); if (!m.model) throw new Error('Enter a model name.');
      // A stored key belongs to the address it was entered for. It is never sent to a different one.
      if (old && !key && old.hasKey && (old.kind !== m.kind || old.baseUrl !== m.baseUrl)) { await helper.call('vault.delete', { name: keyName(m.id) }); m.hasKey = false; }
      if (key) { await helper.call('vault.set', { name: keyName(m.id), secret: key }); m.hasKey = true; } const models = old ? store.settings.models.map((x) => (x.id === m.id ? m : x)) : [...store.settings.models, m]; return saved(store.update({ models, plannerId: makeMain === true ? m.id : store.settings.plannerId || m.id }));
    },
    removeModel: async (id) => { await helper.call('vault.delete', { name: keyName(id) }).catch(() => {}); const s = store.settings, models = s.models.filter((m) => m.id !== id), drop = (x: string) => (x === id ? '' : x); return saved(store.update({ models, plannerId: drop(s.plannerId), deciderId: drop(s.deciderId), fallbackId: drop(s.fallbackId) })); },
    removeModelKey: async (id) => { await helper.call('vault.delete', { name: keyName(id) }).catch(() => {}); return saved(store.update({ models: store.settings.models.map((m) => (m.id === id ? { ...m, hasKey: false } : m)) })); },
    testModel: async (c, key) => { try { return await testModel(await tempAdapter(c, key)); } catch (e) { return { ok: false, message: (e as Error).message }; } },
    listModels: async (c, key) => (await tempAdapter(c, key)).listModels(),
    // Ollama: connection, download, loaded/unloaded and GPU state; unload now; download through Ollama (progress to Settings).
    ollamaStatus: async (c): Promise<OllamaStatus> => { const m = cleanModel(c); if (m.kind !== 'ollama') throw new Error('Only for Ollama models.'); return ollama.status(m); },
    ollamaUnload: async (c) => { const m = cleanModel(c); if (m.kind !== 'ollama') throw new Error('Only for Ollama models.'); await ollama.unload(m); return ollama.status(m); },
    ollamaPull: async (c) => { const m = cleanModel(c); if (m.kind !== 'ollama' || !m.model) throw new Error('Choose an Ollama model name first.'); await ollama.pull(m, (p) => send('ollamaPull', { model: m.model, status: String(p.status ?? ''), completed: p.completed, total: p.total }, workspace)); return ollama.status(m); },
    discoverModels: async (c, key): Promise<ModelInfo[]> => { const a = await tempAdapter(c, key); return a.describeModels ? a.describeModels() : (await a.listModels()).map((id) => ({ id, methods: [], chat: true, live: false })); },
    // Gemini Live evaluation: real sessions with random test frames and synthetic speech (never the screen or the microphone).
    // Investigation only: planning and speech recognition do not use the Live API. Models: those asked for, else the Live models this key lists.
    probeLive: async (c, key, models) => {
      if (c.kind !== 'gemini') throw new Error('The Live API is a Gemini feature.'); const a = await tempAdapter(c, key), k = key || (c.hasKey ? await helper.call<string | null>('vault.get', { name: keyName(c.id) }) : null); if (!k) throw new Error('Enter the Gemini key first.');
      const names = (Array.isArray(models) && models.length ? models.map((m) => String(m).trim()).filter(Boolean) : (await a.describeModels!()).filter((m) => m.live).map((m) => m.id)).slice(0, 5); if (!names.length) throw new Error('This key lists no models that offer the Live API.');
      const frame = async (t: Parameters<typeof drawFrame>[0]) => { const f = drawFrame(t); return nativeImage.createFromBitmap(f.bgra, { width: f.width, height: f.height }).toJPEG(85).toString('base64'); };
      const out = []; for (const model of names) out.push(await evaluateLive(model, { base: c.baseUrl, key: k, frame, speak })); return out;
    },
    instruct: (t, att) => instruct(t, { via: 'text' }, checkAttachments(att)), stop: () => stopAll('Stopped'), resumeTask: () => agent.resume(), setMute: (on) => setMute(on === true), endSession: async () => { await stopAll('Session closed'); await voiceOff(); paint({ drawings: [] }); agent.newSession(); push({ answer: '', error: '', sessionId: null, run: 'idle', status: '' }); hidePanel(); },
    minimizePanel: () => { void voiceOff(); panel.hide(); push({ status: '' }); },
    clearOverlay: (what) => paint({ drawings: drawings.filter((d) => (what === 'all' ? false : what === 'drawings' ? !['box', 'circle', 'line'].includes(d.kind) : what === 'pointers' ? d.kind !== 'arrow' : !['label', 'step'].includes(d.kind))), ...(what === 'pointers' || what === 'all' ? { cursor: { x: 0, y: 0, ms: 0, visible: false } } : {}) }),
    memoryList: () => memory.list(), memoryAdd: (t) => { const l = memory.add(t, 'person'); sendMemory(); return l; }, memoryEdit: (id, t) => { const l = memory.edit(id, t); sendMemory(); return l; }, memoryDelete: (id) => { const l = memory.remove(id); sendMemory(); return l; }, memoryReset: () => { const l = memory.reset(); sendMemory(); return l; },
    voiceStatus: async () => ({ stt: { alive: stt.alive, listening: stt.listening, ...stt.info }, wake: { state: wake.state, phrases: wake.phrases, wakes: wake.wakes, lastScore: wake.lastScore }, devices: store.settings.consent.microphone ? await stt.devices().catch(() => []) : [] }),
    bridgeInfo: () => bridge.info(), newSession: () => { agent.newSession(); push({ answer: '', error: '', sessionId: null, run: 'idle', status: '' }); }, answerConfirmation: (id, ok) => pending.get(id)?.(ok === true),
    // While the person is writing to SPIDY COMPUTER it waits, exactly as when they use another app.
    // While the person is writing to SPIDY it waits, exactly as when they use another app, unless Keep Focus is on:
    // then mouse work goes on and only keyboard steps wait for the person to finish (see beforeKeyboard).
    draft: (typing) => { drafting = typing === true; if (draftTimer) clearInterval(draftTimer); draftTimer = null; if (typing && agent.active && !store.settings.keepFocus) { const hold = () => agent.personInput(); hold(); draftTimer = setInterval(hold, 400); } },
    toggleVoice: (on) => (on ? voiceOn(true).catch(showError) : voiceOff()), hidePanel, panelHit: (over) => panel.setIgnoreMouseEvents(!over, { forward: true }),
    dragPanel: (phase) => { const c = screen.getCursorScreenPoint(); if (phase === 'start') drag = { x: c.x, y: c.y, wx: panel.getPosition()[0] }; else if (drag && phase === 'move') panel.setPosition(drag.wx + c.x - drag.x, panel.getPosition()[1]); else if (drag) { drag = null; const a = screen.getDisplayNearestPoint(c).workArea, r = (c.x - a.x) / a.width; saved(store.update({ panelPosition: r < 0.33 ? 'left' : r > 0.67 ? 'right' : 'center' })); const h = panelHome(screen.getDisplayNearestPoint(c)); panel.setPosition(h.x, h.y); } },
    openWorkspace: (t) => openWorkspace(String(t)), openPanel: showPanel, dismissAnswer: () => push({ answer: '', error: '' }),
    sessions: () => store.sessions(), deleteSession: (id) => { if (agent.session?.id === id) { if (agent.active) throw new Error('Stop this session first.'); agent.newSession(); } store.deleteSession(id); return store.sessions(); }, continueSession: (id) => { const s = store.session(id); if (s) { if (agent.active) throw new Error('Stop the current task first.'); agent.resumeSession(s); push({ sessionId: s.id, answer: '', error: '' }); showPanel(); } },
    openApps: async () => { const own = new Set(app.getAppMetrics().map((m) => m.pid)); return (await live.windows()).filter((w) => !own.has(w.pid)); }, microphones: async () => (store.settings.consent.microphone ? (await stt.devices()).map((d) => ({ id: d.name, label: d.name })) : []),
    installEngine: async (w) => { await engines.install(w === 'craft' ? 'craft' : 'rea'); return engines.status(); }, engineStatus: () => engines.status(),
    pickTarget: async (folder) => { const o: Electron.OpenDialogOptions = { properties: [folder ? 'openDirectory' : 'openFile'] }, r = workspace ? await dialog.showOpenDialog(workspace, o) : await dialog.showOpenDialog(o); return r.filePaths[0] ?? null; },
    investigations: () => rea.list(), startInvestigation: async (t, q) => rea.start(t, q, await requirePlanner().catch(() => null)).investigation, stopInvestigation: (id) => rea.stop(id),
    exportInvestigation: async (id) => { const i = rea.get(id); if (!i) return null; const r = await dialog.showOpenDialog({ title: 'Export the report and evidence to…', properties: ['openDirectory', 'createDirectory'] }); if (!r.filePaths[0]) return null; const out = join(r.filePaths[0], i.id); cpSync(i.folder, out, { recursive: true, errorOnExist: false }); return out; },
    rebuilds: () => craft.list(),
    startRebuild: async (o) => { const from = o.investigationId ? rea.get(o.investigationId) ?? undefined : undefined; if (!(await confirm({ id: randomUUID(), title: 'Start this rebuild?', detail: `Craft Anything will run your coding agent on ${o.target === '-' ? 'a new project' : o.target}. It writes and builds code in ${store.settings.projectsDir} and uses your coding agent's plan or credits.` }))) return null; return craft.start({ target: o.target, request: o.request, rounds: Math.min(10, Math.max(0, o.rounds | 0)), from }); },
    controlRebuild: async (id, action) => {
      const r = craft.get(id); switch (action) {
        case 'pause': await craft.pause(id); return null; case 'stop': await craft.pause(id, true); return null; case 'resume': await craft.resume(id); return null; case 'recheck': await craft.recheck(id); return null;
        case 'refineMissing': { const m = missingFrom(r.check); if (!m) throw new Error('The last check found nothing missing.'); await craft.refine(id, `Fix what the last check found: ${m}`); return null; }
        case 'preview': { const u = await craft.preview(id); void shell.openExternal(u); return u; }
        case 'openProject': case 'openOutput': { const f = craft.outputFolder(id, action === 'openOutput' ? 'app' : 'project'); if (!existsSync(f)) throw new Error('That folder does not exist yet.'); const e = await shell.openPath(f); if (e) throw new Error(e); return f; }
        case 'inspect': { const u = await craft.preview(id), from = r.investigationId ? rea.get(r.investigationId) : null; rea.start(u, from?.question ?? r.request, await requirePlanner().catch(() => null), r.id); openWorkspace('work'); return u; }
      } return null;
    },
    refineRebuild: async (id, text) => { await craft.refine(id, String(text)); }, answerRebuild: async (id, q, a) => { await craft.answer(id, q, a); },
    removeDrawing: (id) => paint({ drawings: drawings.filter((d) => d.id !== id) }), overlayHit: () => {},
  };
  const PANEL_API = new Set<Name>(['boot', 'instruct', 'stop', 'newSession', 'answerConfirmation', 'draft', 'toggleVoice', 'hidePanel', 'panelHit', 'dragPanel', 'openWorkspace', 'dismissAnswer', 'resumeTask', 'setMute', 'endSession', 'minimizePanel', 'clearOverlay']), OVERLAY_API = new Set<Name>(['removeDrawing', 'overlayHit']);
  ipcMain.handle('api', async (e, name: Name, args: unknown[]) => {
    const role = roles.get(e.sender.id); if (!Object.hasOwn(api, name) || !role || role === 'capture' || (role === 'panel' && !PANEL_API.has(name)) || (role === 'overlay' && !OVERLAY_API.has(name))) return { ok: false, error: 'Not allowed' };
    if (name === 'overlayHit') { BrowserWindow.fromWebContents(e.sender)?.setIgnoreMouseEvents(args[0] !== true, { forward: true }); return { ok: true }; }
    try { return { ok: true, value: await (api[name] as (...a: unknown[]) => unknown)(...args) }; } catch (err) { return { ok: false, error: (err as Error).message }; }
  });

  // ---- start
  nativeTheme.themeSource = store.settings.theme; await helper.start(); await captureReady; layoutOverlays(); refreshReady();
  screen.on('display-added', layoutOverlays); screen.on('display-removed', layoutOverlays); screen.on('display-metrics-changed', layoutOverlays);
  if (!registerShortcut(store.settings.shortcut)) push({ error: `${store.settings.shortcut.replace('Control', 'Ctrl')} is already used by another app. Pick another shortcut in Settings.` });
  registerStop(store.settings.stopShortcut);
  setTimeout(() => void checkMainModel(), 2500);
  tray = new Tray(nativeImage.createFromPath(asset('icon.png')).resize({ width: 16, height: 16 })); tray.setToolTip(NAME); tray.on('click', togglePanel);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: `Open ${NAME}`, click: showPanel }, { label: 'Workspace', click: () => openWorkspace('work') }, { label: 'Settings', click: () => openWorkspace('settings') }, { type: 'separator' }, { label: 'Stop', click: () => void stopAll('Stopped') }, { label: 'Mute microphone', type: 'checkbox', checked: state.muted, click: (i) => setMute(i.checked) }, { type: 'separator' }, { label: 'Quit', click: () => app.quit() }]));
  if (app.isPackaged) app.setUserTasks([{ program: process.execPath, arguments: '--settings', iconPath: process.execPath, iconIndex: 0, title: 'Settings', description: `${NAME} settings` }]);
  // A test copy never takes the SPIDY link unless a test asks: it would receive the owner's real SPIDY voice commands.
  syncKeepFocus(); wakeSync(); if (store.settings.spidy.bridge && (!TEST || env('TEST_BRIDGE') === '1')) void bridge.start().catch((e) => push({ error: `SPIDY link: ${(e as Error).message}` }));
  if (store.settings.consent.microphone) void stt.load().then(() => push({ speech: 'ready' })).catch((e) => push({ speech: 'error', error: `Speech engine: ${(e as Error).message}` }));
  const route = (argv: string[]) => (argv.includes('--settings') ? openWorkspace('settings') : showPanel()); app.on('second-instance', (_e, argv) => route(argv));
  if (!store.settings.consent.screen || !store.settings.models.length) openWorkspace('settings:privacy'); else route(process.argv);
  app.on('window-all-closed', () => {}); app.on('before-quit', () => { quitting = true; void agent.stop(`${NAME} closed`); craft.close(); void stt.close(); void wake.stop(); void bridge.stop(); helper.stop(); }); app.on('will-quit', () => globalShortcut.unregisterAll());
  if (TEST) (globalThis as any).slipstreamTest = (globalThis as any).spidyTest = { helper, live, agent, stt, wake, store, memory, bridge, showPanel, openWorkspace, paint, state, instruct, stopAll, rea, craft, engines, api, setMute };
}
