import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, screen, session as webSession, shell, Tray } from 'electron';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Api, Events, Name } from '../shared/api';
import { LOCAL_DEFAULTS, type Attachment, type Confirmation, type Drawing, type LocalLimits, type ModelConfig, type OllamaStatus, type OverlayUpdate, type PanelState, type Rebuild, type Rect, type Settings } from '../shared/types';
import { LiveDesktop } from './agent/desktop-live';
import { isStop } from './agent/decide';
import { Orchestrator, pick } from './agent/orchestrator';
import { Craft, missingFrom } from './engines/craft';
import { Engines } from './engines/install';
import { investigationText, Rea } from './engines/rea';
import { Helper } from './helper';
import * as ollama from './providers/ollama';
import { assertQwen, createAdapter, ProviderError, QWEN_LABEL, QWEN_TAG, type Adapter } from './providers';
import { testModel } from './providers/check';
import { adoptOld, QWEN_MODEL, Store } from './store';
import { SpidyBridge } from './spidy/bridge';
import { MemoryStore } from './spidy/memory';
import { SpidyStt, SpidyWakeWord } from './spidy/voice';
import { VoiceSession } from './voice/session';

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
  const state: PanelState = { run: 'idle', status: '', captureActive: false, confirmation: null, answer: '', error: '', sessionId: null, modelLabel: '', modelLocal: true, ready: { model: false, consent: false }, shortcut: store.settings.shortcut, theme: store.settings.theme, muted: store.settings.micMuted, wake: 'OFF', listening: false, heard: null };
  const memory = new MemoryStore(store.dir);
  if (store.removed.length) setTimeout(() => push({ answer: `SPIDY COMPUTER now runs only ${QWEN_LABEL} on this computer, so these model settings were removed: ${store.removed.map((m) => `${m.label} (${m.kind}, ${m.model})`).join(', ')}. Any API keys saved for them are still in Windows Credential Manager; delete them there if you no longer need them.` }), 3000);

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
  const refreshReady = () => { const s = store.settings, m = s.models.find((x) => x.id === s.plannerId); push({ ready: { model: !!m, consent: s.consent.screen && s.consent.control }, modelLabel: m ? `${m.label} · Ollama on this computer` : '', modelLocal: true, shortcut: s.shortcut, theme: s.theme }); };

  const panelHome = (d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())) => { const a = d.workArea, p = store.settings.panelPosition; return { x: Math.round(p === 'left' ? a.x + 12 : p === 'right' ? a.x + a.width - PANEL.width - 12 : a.x + (a.width - PANEL.width) / 2), y: a.y }; };
  panel = make('panel', { ...float, ...PANEL, title: `${NAME} panel` }); panel.setAlwaysOnTop(true, 'screen-saver'); panel.setContentProtection(true); panel.setIgnoreMouseEvents(true, { forward: true });
  panel.on('close', (e) => { if (!quitting) { e.preventDefault(); panel.hide(); } });
  const showPanel = () => { if (!panel.isVisible()) panel.setPosition(panelHome().x, panelHome().y); panel.show(); panel.focus(); send('focusInput', null, panel); };
  const togglePanel = () => { if (panel.isVisible()) hidePanel(); else showPanel(); };
  const hidePanel = () => { panel.hide(); };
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
    const adapterFor = async (id: string): Promise<Adapter | null> => { const m = store.settings.models.find((x) => x.id === id); return m ? createAdapter(m) : null; };
  /** Said once at start, so a missing server or model is not discovered only after the first instruction. */
  const checkMainModel = async () => {
    const m = store.settings.models.find((x) => x.id === store.settings.plannerId);
    if (!m) { push({ error: `${QWEN_LABEL} is not set up. Open Settings › Model.` }); return; }
    const st = await ollama.status(m).catch((e) => ({ running: false, error: (e as Error).message, downloaded: false }) as Partial<OllamaStatus>);
    if (!st.running) push({ error: `The local model server is not running (${st.error ?? 'Ollama'}). Start Ollama; ${QWEN_LABEL} runs in it.` });
    else if (!st.downloaded) push({ error: `${QWEN_LABEL} (${m.model}) is not downloaded yet. Download it in Settings › Model.` });
  };
  let coldModel = false, lowRam = 0;
  const requirePlanner = async () => {
    const m = store.settings.models.find((x) => x.id === store.settings.plannerId); if (m) { const st = await ollama.status(m).catch(() => null); coldModel = !!st?.running && !st.loaded; lowRam = st && st.system.ramAvailableMB < 1500 ? st.system.ramAvailableMB : 0; } const a = await adapterFor(store.settings.plannerId); if (!a) throw new ProviderError('bad_request', `${QWEN_LABEL} is not set up. Open Settings › Model.`); return a; };
  const releaseCapture = () => { if (idleCapture) clearTimeout(idleCapture); idleCapture = setTimeout(() => { if (!agent.active) void live.endCapture(); }, 4000); };
  const confirm = (c: Confirmation, signal?: AbortSignal) => new Promise<boolean>((resolve) => {
    if (!panel.isVisible()) panel.showInactive(); push({ confirmation: c }); const t = setTimeout(() => end(false), 60_000), stop = () => end(false);
    const end = (ok: boolean) => { if (!pending.delete(c.id)) return; clearTimeout(t); signal?.removeEventListener('abort', stop); push({ confirmation: null }); resolve(ok); }; pending.set(c.id, end); signal?.addEventListener('abort', stop, { once: true });
  });
  const agent: Orchestrator = new Orchestrator(live, {
    planner: requirePlanner,
    options: async () => {
      const s = store.settings; let appHwnd: number | null = null;
      if (s.capture === 'app') { const w = pick(await live.windows(), s.captureApp); if (!s.captureApp || !w) throw new ProviderError('bad_request', `SPIDY COMPUTER is limited to “${s.captureApp || 'one app'}”, which is not open. Open it, or change this in Settings → Privacy.`); appHwnd = w.hwnd; }
      live.maxEdge = 1024; // encoding a large picture takes the small local model most of its time (measured: docs/MODEL_COMPATIBILITY_REPORT.md)
      return { cursorSpeed: s.cursorSpeed, pauseMs: s.pace === 'deliberate' ? 600 : s.pace === 'fast' ? 0 : 120, sendScreenshots: s.sendScreenshots, custom: s.customInstructions, appHwnd, displayId: s.displayId, autoResume: s.autoResume, resumeAfterMs: s.resumeAfterMs, memory: s.memory.enabled ? memory.forPrompt() : '' };
    },
    state: (run, status) => { if (run === 'thinking' && coldModel && /^Thinking|^Working out/.test(status)) status = `${status} (loading ${QWEN_LABEL} into memory first${lowRam ? `; only ${lowRam} MB of RAM is free, so this can take a few minutes. Closing other programs helps` : ''})`; push({ run, status, sessionId: agent.session?.id ?? null, ...(run === 'observing' ? { error: '' } : {}) }); if (['done', 'failed', 'stopped'].includes(run)) releaseCapture(); if (run === 'done' || run === 'failed') voice?.ended(run); },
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
  /** Before a new task: permission to see and control the screen, and the keyboard given back to the app the person was in. */
  const prepare = async (): Promise<boolean> => {
    const s = store.settings; if (!s.consent.screen || !s.consent.control) { push({ error: 'SPIDY COMPUTER needs your permission to see and control the screen.' }); openWorkspace('settings:privacy'); return false; }
    if (idleCapture) clearTimeout(idleCapture); push({ answer: '', error: '' });
    // Give the keyboard back to the app the person was in, so the first keystroke lands there and not in our panel.
    if (!agent.active) { const own = new Set(app.getAppMetrics().map((m) => m.pid)), top = (await live.windows()).find((w) => !w.minimized && !own.has(w.pid)); if (top && panel.isFocused()) { panel.blur(); await helper.act('focusWindow', helper.epoch, { hwnd: top.hwnd }).catch(() => {}); } }
    return true;
  };
  /** Typed (panel) and SPIDY-link words: classified like spoken ones (follow-up, correction, new task) by the voice session. */
  const instruct = async (text: string, from: { raw?: string; via?: 'voice' | 'text' | 'spidy' } = {}, attachments: Attachment[] = []) => {
    if (isStop(text) || (from.raw && isStop(from.raw))) { await stopAll('You said stop'); return; }
    if (!agent.active && !(await prepare())) return;
    void voice.typed(text, attachments, from.via === 'spidy' ? 'spidy' : 'text').catch(showError);
  };
  /** Pictures from the panel: at most 3, JPEG or PNG, each under 6 MB once encoded. Kept in memory for the task only. */
  const checkAttachments = (a: unknown): Attachment[] => { if (a == null) return []; if (!Array.isArray(a) || a.length > 3) throw new Error('Attach up to 3 pictures.'); return a.map((x: any) => { if (!['image/jpeg', 'image/png'].includes(x?.mediaType) || typeof x.base64 !== 'string' || x.base64.length > 8_000_000 || !/^[A-Za-z0-9+/=]+$/.test(x.base64.slice(0, 200))) throw new Error('That picture could not be used. Use a JPEG or PNG under 6 MB.'); return { mediaType: x.mediaType, base64: x.base64, name: typeof x.name === 'string' ? x.name.slice(0, 80) : undefined }; }); };
  const stopAll = async (why: string) => { for (const f of [...pending.values()]) f(false); voice?.stopped(); await agent.stop(why); };

  // ---- Microphone: the SPIDY wake word only (C:\SPIDY-WakeWord). There is no speech-to-text in SPIDY COMPUTER: Qwen3.5-2B
  // takes no audio and a separate recogniser is not allowed, so spoken commands are not understood. "Spidy" opens the panel
  // with the text box focused; the person types the instruction.
  let drafting = false;
  const panelHwnd = () => { const b = panel.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : b.readUInt32LE(0); };
  const wake = new SpidyWakeWord({ wakeRoot: store.settings.spidy.wakeRoot, sidecars: sidecarDir() });
  const sendMemory = () => send('memory', memory.list());
  wake.on('state', (w: string) => push({ wake: w }));
  wake.on('wake', () => { if (state.muted || !store.settings.consent.microphone) return; showPanel(); push({ status: 'Wake word heard. Type what you want me to do.' }); });
  wake.on('error', (m: string) => push({ error: `Wake word: ${m}` }));
  const wakeSync = () => { const s = store.settings; if (s.wakeWord && s.consent.microphone && !s.micMuted) wake.start(); else void wake.stop(); };
  const setMute = (on: boolean) => { push({ muted: on }); store.update({ micMuted: on }); if (on) wake.pause(); else wakeSync(); stt.mute(on); send('settings', store.settings); };
  // ---- Voice input: the owner's Parakeet Tamil Kili INT8 STT (chunked rolling-window inference, not native streaming) in
  // its own sidecar process. STT events → stop check → stable clauses → rules → task context → orchestrator (voice/session.ts).
  // The microphone is open only while voice is on; audio stays in the sidecar's memory.
  const stt = new SpidyStt({ root: store.settings.voice.sttRoot, sidecars: sidecarDir(), endMs: store.settings.voice.endOfSpeechMs });
  const voice: VoiceSession = new VoiceSession(agent, {
    heard: (h) => push({ heard: h }), status: (t) => push({ status: t }), stopAll, prepare,
    options: () => ({ earlyStart: store.settings.voice.earlyStart, private: store.settings.capture === 'app' }),
  });
  stt.on('event', (e: { type: string }) => { if (!state.muted) void voice.handle(e as never).catch(showError); });
  stt.on('listening', () => push({ listening: true })); stt.on('stopped', () => push({ listening: false, heard: null }));
  stt.on('error', (e: { message: string; fatal?: boolean }) => push({ error: `Speech: ${e.message}`, ...(e.fatal ? { listening: false } : {}) }));
  const listen = async (on: boolean) => {
    if (!on) { await stt.stop(); push({ listening: false, heard: null }); return; }
    if (!store.settings.consent.microphone) { push({ error: 'SPIDY COMPUTER needs your permission to use the microphone.' }); openWorkspace('settings:privacy'); return; }
    if (!stt.engineFound) { push({ error: `The speech engine was not found in ${stt.root}.` }); return; }
    push({ status: 'Loading speech recognition…' }); await stt.start({ device: store.settings.voice.device }); push({ status: 'Listening. Speak step by step; say “stop” to stop.' });
  };
  ipcMain.on('capture:lost', (e, what: string) => { if (roles.get(e.sender.id) !== 'capture') return; if (what === 'screen') live.captureLost(); });

  helper.on('user_input', () => agent.personInput());
  helper.on('esc_esc', () => { if (agent.active) void stopAll('Stopped with Esc Esc'); });
  helper.on('hooks_lost', (e?: { reinstalling?: boolean }) => { if (agent.active) void stopAll('Windows turned off input monitoring, so SPIDY COMPUTER stopped to stay safe'); if (e?.reinstalling) push({ status: 'Input monitoring was lost and is being turned back on.' }); });
  helper.on('lost', () => { void stopAll('The desktop helper stopped').catch(() => {}); push({ error: 'The desktop helper stopped and is restarting.' }); setTimeout(() => void helper.start().then(() => push({ error: '' })).catch(showError), 800); });

  const engines = new Engines(env('ENGINES') ?? oldOr(join(process.env.LOCALAPPDATA ?? app.getPath('userData'), 'Slipstream', 'engines'), join(process.env.LOCALAPPDATA ?? app.getPath('userData'), NAME, 'engines')), () => void engines.status().then((s) => send('engines', s)));
  engines.builderModel = () => { const m = store.settings.models.find((x) => x.id === store.settings.plannerId) ?? store.settings.models[0]; return { model: m?.model ?? QWEN_TAG, baseUrl: m?.baseUrl }; };
  const rea = new Rea(engines, join(store.dir, 'investigations'), (i) => { send('investigation', i); if (i.status === 'running') engineStatus(`REA: ${i.steps.length} tools finished${i.steps.length ? `, last ${i.steps[i.steps.length - 1].tool}` : ''}`); }), craft = new Craft(engines, join(store.dir, 'rebuilds'), () => store.settings.projectsDir, (r) => { send('rebuild', r); if (r.running) engineStatus(`Craft Anything: ${r.stage} · ${r.status}${r.waiting.length ? ' · waiting for you on the Work page' : ''}`); });

  // ---- API
  let lastMain = store.settings.plannerId;
  const saved = (s: Settings) => { send('settings', s); refreshReady(); paint({}); if (s.plannerId !== lastMain) { lastMain = s.plannerId; push({ error: '' }); void checkMainModel(); } return s; };
  const cleanLocal = (l: LocalLimits): LocalLimits => ({ contextTokens: Math.min(32768, Math.max(2048, Math.round(Number(l.contextTokens) || LOCAL_DEFAULTS.contextTokens))), maxOutput: Math.min(4096, Math.max(128, Math.round(Number(l.maxOutput) || LOCAL_DEFAULTS.maxOutput))), keepAliveMin: Math.min(60, Math.max(0, Number(l.keepAliveMin ?? LOCAL_DEFAULTS.keepAliveMin))) });
  /** Only Qwen3.5-2B on a local Ollama server passes; anything else is refused with the reason. */
  const cleanModel = (c: ModelConfig): ModelConfig => { const m: ModelConfig = { id: QWEN_MODEL.id, label: QWEN_LABEL, kind: 'ollama', model: String(c?.model || QWEN_MODEL.model).trim(), baseUrl: c?.baseUrl?.trim() || undefined, hasKey: false, coords: c?.coords === 'pixels' || c?.coords === 'norm1000' ? c.coords : 'auto', capabilities: c?.capabilities, ...(c?.local ? { local: cleanLocal(c.local) } : {}) }; assertQwen(m); return m; };
  const registerShortcut = (accel: string) => { let ok = false; try { ok = globalShortcut.register(accel, togglePanel); } catch { /* not a valid combination */ } return ok; };
  const registerStop = (accel: string) => { let ok = false; try { ok = globalShortcut.register(accel, () => void stopAll('Stopped with the stop shortcut')); } catch { /* not valid */ } return ok; };
  const syncKeepFocus = () => void helper.call('input.keepFocus', { on: store.settings.keepFocus, pids: [process.pid, ...app.getAppMetrics().map((m) => m.pid)] }).catch(() => {});
  // The main SPIDY assistant reaches SPIDY COMPUTER through a local, token-protected named pipe; requests use the same
  // agent, safety gate and confirmations as the person's own instructions.
  const bridge = new SpidyBridge(store.dir, { instruct: (t) => instruct(t, { via: 'spidy' }), stop: () => stopAll('Stopped by SPIDY'), status: () => ({ run: state.run, status: state.status, answer: state.answer, sessionId: state.sessionId, wake: state.wake, model: state.modelLabel }), show: showPanel });
  let drag: { x: number; y: number; wx: number } | null = null;
  const api: { [K in Name]: (...a: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>> } = {
    boot: async () => ({ settings: store.settings, panel: state, engines: await engines.status(), version: app.getVersion(), tab }),
    updateSettings: (patch) => {
      const allowed = new Set(['shortcut', 'stopShortcut', 'cursorSpeed', 'pace', 'keepFocus', 'autoResume', 'resumeAfterMs', 'overlay', 'panelPosition', 'theme', 'wakeWord', 'capture', 'captureApp', 'displayId', 'sendScreenshots', 'keepHistory', 'customInstructions', 'memory', 'projectsDir', 'spidy', 'voice']);
      const p = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.has(k))) as Partial<Settings>;
      if (p.shortcut && p.shortcut !== store.settings.shortcut) { const old = store.settings.shortcut; if (!registerShortcut(p.shortcut)) throw new Error('Another app already uses that shortcut, or it is not valid.'); globalShortcut.unregister(old); }
      if (p.stopShortcut && p.stopShortcut !== store.settings.stopShortcut) { const old = store.settings.stopShortcut; if (!registerStop(p.stopShortcut)) throw new Error('Another app already uses that shortcut, or it is not valid.'); globalShortcut.unregister(old); }
      if (p.cursorSpeed !== undefined) p.cursorSpeed = Math.min(4, Math.max(0.25, Number(p.cursorSpeed) || 1)); if (p.resumeAfterMs !== undefined) p.resumeAfterMs = Math.min(10_000, Math.max(500, Number(p.resumeAfterMs) || 1500));
      if (p.memory) p.memory = { enabled: p.memory.enabled === true }; if (p.spidy) p.spidy = { ...store.settings.spidy, bridge: p.spidy.bridge === true }; // the wake-word folder is fixed: a setting must never choose which program runs
      // The STT folder decides which python.exe runs, so only the two known locations of the owner's engine are accepted.
      if (p.voice) { const v = p.voice as Partial<Settings['voice']>, cur = store.settings.voice, roots = ['G:\\My Drive\\SPIDY-STT', 'C:\\SPIDY-STT'];
        p.voice = { sttRoot: roots.includes(String(v.sttRoot)) ? String(v.sttRoot) : cur.sttRoot, device: typeof v.device === 'string' ? v.device.slice(0, 80) : cur.device,
          endOfSpeechMs: v.endOfSpeechMs !== undefined ? Math.min(1500, Math.max(300, Number(v.endOfSpeechMs) || 550)) : cur.endOfSpeechMs,
          earlyStart: v.earlyStart !== undefined ? v.earlyStart === true : cur.earlyStart, keepAudio: v.keepAudio !== undefined ? v.keepAudio === true : cur.keepAudio }; }
      if (p.displayId !== undefined) p.displayId = Number.isInteger(p.displayId) && screen.getAllDisplays().some((d) => d.id === p.displayId) ? p.displayId : null; if (p.keepHistory !== undefined) p.keepHistory = p.keepHistory === true;
      const s = store.update(p); if (p.theme) nativeTheme.themeSource = p.theme; if (p.panelPosition && panel.isVisible()) panel.setPosition(panelHome().x, panelHome().y);
      if (p.wakeWord !== undefined) wakeSync(); if (p.keepFocus !== undefined) syncKeepFocus(); if (p.spidy?.bridge !== undefined) void (p.spidy.bridge ? bridge.start() : bridge.stop()); return saved(s);
    },
    setConsent: async (kind, on) => { const s = store.update({ consent: { ...store.settings.consent, [kind]: on === true } }); if (!on) { if (kind === 'microphone') await wake.stop(); else await stopAll('Permission was turned off'); if (kind === 'screen') await live.endCapture(); } else if (kind === 'microphone') wakeSync(); return saved(s); },
    saveModel: async (config) => { const m = cleanModel(config); return saved(store.update({ models: [m], plannerId: m.id })); },
    testModel: async (c) => { try { return await testModel(createAdapter(cleanModel(c))); } catch (e) { return { ok: false, message: (e as Error).message }; } },
    displays: () => live.displays(),
    // Ollama: connection, download, loaded/unloaded and GPU state; unload now; download through Ollama (progress to Settings).
    ollamaStatus: async (c): Promise<OllamaStatus> => ollama.status(cleanModel(c)),
    ollamaUnload: async (c) => { const m = cleanModel(c); await ollama.unload(m); return ollama.status(m); },
    ollamaPull: async (c) => { const m = cleanModel(c); await ollama.pull(m, (p) => send('ollamaPull', { model: m.model, status: String(p.status ?? ''), completed: p.completed, total: p.total }, workspace)); return ollama.status(m); },
    instruct: (t, att) => instruct(t, { via: 'text' }, checkAttachments(att)), stop: () => stopAll('Stopped'), resumeTask: () => agent.resume(), setMute: (on) => setMute(on === true), listen: (on) => listen(on === true), endSession: async () => { await stopAll('Session closed'); paint({ drawings: [] }); agent.newSession(); push({ answer: '', error: '', sessionId: null, run: 'idle', status: '' }); hidePanel(); },
    minimizePanel: () => { panel.hide(); push({ status: '' }); },
    clearOverlay: (what) => paint({ drawings: drawings.filter((d) => (what === 'all' ? false : what === 'drawings' ? !['box', 'circle', 'line'].includes(d.kind) : what === 'pointers' ? d.kind !== 'arrow' : !['label', 'step'].includes(d.kind))), ...(what === 'pointers' || what === 'all' ? { cursor: { x: 0, y: 0, ms: 0, visible: false } } : {}) }),
    memoryList: () => memory.list(), memoryAdd: (t) => { const l = memory.add(t, 'person'); sendMemory(); return l; }, memoryEdit: (id, t) => { const l = memory.edit(id, t); sendMemory(); return l; }, memoryDelete: (id) => { const l = memory.remove(id); sendMemory(); return l; }, memoryReset: () => { const l = memory.reset(); sendMemory(); return l; },
    voiceStatus: async () => ({ wake: { state: wake.state, phrases: wake.phrases, wakes: wake.wakes, lastScore: wake.lastScore, engineFound: wake.engineFound, root: wake.root } }),
    bridgeInfo: () => bridge.info(), newSession: () => { agent.newSession(); push({ answer: '', error: '', sessionId: null, run: 'idle', status: '' }); }, answerConfirmation: (id, ok) => pending.get(id)?.(ok === true),
    // While the person is writing to SPIDY COMPUTER it waits, exactly as when they use another app.
    // While the person is writing to SPIDY it waits, exactly as when they use another app, unless Keep Focus is on:
    // then mouse work goes on and only keyboard steps wait for the person to finish (see beforeKeyboard).
    draft: (typing) => { drafting = typing === true; if (draftTimer) clearInterval(draftTimer); draftTimer = null; if (typing && agent.active && !store.settings.keepFocus) { const hold = () => agent.personInput(); hold(); draftTimer = setInterval(hold, 400); } },
    hidePanel, panelHit: (over) => panel.setIgnoreMouseEvents(!over, { forward: true }),
    dragPanel: (phase) => { const c = screen.getCursorScreenPoint(); if (phase === 'start') drag = { x: c.x, y: c.y, wx: panel.getPosition()[0] }; else if (drag && phase === 'move') panel.setPosition(drag.wx + c.x - drag.x, panel.getPosition()[1]); else if (drag) { drag = null; const a = screen.getDisplayNearestPoint(c).workArea, r = (c.x - a.x) / a.width; saved(store.update({ panelPosition: r < 0.33 ? 'left' : r > 0.67 ? 'right' : 'center' })); const h = panelHome(screen.getDisplayNearestPoint(c)); panel.setPosition(h.x, h.y); } },
    openWorkspace: (t) => openWorkspace(String(t)), openPanel: showPanel, dismissAnswer: () => push({ answer: '', error: '' }),
    sessions: () => store.sessions(), deleteSession: (id) => { if (agent.session?.id === id) { if (agent.active) throw new Error('Stop this session first.'); agent.newSession(); } store.deleteSession(id); return store.sessions(); }, continueSession: (id) => { const s = store.session(id); if (s) { if (agent.active) throw new Error('Stop the current task first.'); agent.resumeSession(s); push({ sessionId: s.id, answer: '', error: '' }); showPanel(); } },
    openApps: async () => { const own = new Set(app.getAppMetrics().map((m) => m.pid)); return (await live.windows()).filter((w) => !own.has(w.pid)); },
    installEngine: async (w) => { await engines.install(w === 'craft' ? 'craft' : 'rea'); return engines.status(); }, engineStatus: () => engines.status(),
    pickTarget: async (folder) => { const o: Electron.OpenDialogOptions = { properties: [folder ? 'openDirectory' : 'openFile'] }, r = workspace ? await dialog.showOpenDialog(workspace, o) : await dialog.showOpenDialog(o); return r.filePaths[0] ?? null; },
    investigations: () => rea.list(), startInvestigation: async (t, q) => rea.start(t, q, await requirePlanner().catch(() => null)).investigation, stopInvestigation: (id) => rea.stop(id),
    exportInvestigation: async (id) => { const i = rea.get(id); if (!i) return null; const r = await dialog.showOpenDialog({ title: 'Export the report and evidence to…', properties: ['openDirectory', 'createDirectory'] }); if (!r.filePaths[0]) return null; const out = join(r.filePaths[0], i.id); cpSync(i.folder, out, { recursive: true, errorOnExist: false }); return out; },
    rebuilds: () => craft.list(),
    startRebuild: async (o) => { const from = o.investigationId ? rea.get(o.investigationId) ?? undefined : undefined; if (!(await confirm({ id: randomUUID(), title: 'Start this rebuild?', detail: `Craft Anything will build ${o.target === '-' ? 'a new project' : `from ${o.target}`} with ${QWEN_LABEL} on this computer. It writes and builds code in ${store.settings.projectsDir}.` }))) return null; return craft.start({ target: o.target, request: o.request, rounds: Math.min(10, Math.max(0, o.rounds | 0)), from }); },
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
  const PANEL_API = new Set<Name>(['boot', 'instruct', 'stop', 'newSession', 'answerConfirmation', 'draft', 'hidePanel', 'panelHit', 'dragPanel', 'openWorkspace', 'dismissAnswer', 'resumeTask', 'setMute', 'listen', 'endSession', 'minimizePanel', 'clearOverlay']), OVERLAY_API = new Set<Name>(['removeDrawing', 'overlayHit']);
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
  const route = (argv: string[]) => (argv.includes('--settings') ? openWorkspace('settings') : showPanel()); app.on('second-instance', (_e, argv) => route(argv));
  if (!store.settings.consent.screen || !store.settings.models.length) openWorkspace('settings:privacy'); else route(process.argv);
  app.on('window-all-closed', () => {}); app.on('before-quit', () => { quitting = true; void agent.stop(`${NAME} closed`); craft.close(); void wake.stop(); void stt.close(); void bridge.stop(); helper.stop(); }); app.on('will-quit', () => globalShortcut.unregisterAll());
  if (TEST) (globalThis as any).slipstreamTest = (globalThis as any).spidyTest = { helper, live, agent, wake, store, memory, bridge, showPanel, openWorkspace, paint, state, instruct, stopAll, rea, craft, engines, api, setMute };
}
