import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, safeStorage, screen, session as webSession, shell, Tray } from 'electron';
import { electronScaler } from './agent/video-scale';
import { ELEVATED_MESSAGE, isElevated } from './windows/elevation';
import { join } from 'node:path';
import type { Api, Events, Name } from '../shared/api';
import { speedProfile } from './providers/speed';
import { LOCAL_DEFAULTS, type Attachment, type Confirmation, type Drawing, type LocalLimits, type ModelConfig, type OllamaStatus, type OverlayUpdate, type PanelState, type Rect, type Settings } from '../shared/types';
import { LiveDesktop } from './agent/desktop-live';
import { isStop } from './agent/decide';
import { clearMarks, countMarks } from '../shared/marks';
import { displayLayout, markInterrupted, isInterrupted, QUIT_REASON, resumeBlocked, wasCutOff } from './agent/progress';
import { recordingIntent, ScreenRecorder } from './recorder';
import { Orchestrator } from './agent/orchestrator';
import { frontWindow, otherWindows, pick } from './windows/locate';
import { VisualObserver } from './agent/observer';
import { Helper } from './helper';
import * as ollama from './providers/ollama';
import { assertQwen, createAdapter, ProviderError, QWEN_LABEL, type Adapter } from './providers';
import { testModel } from './providers/check';
import { adoptOld, QWEN_MODEL, setProtector, Store } from './store';
import { SpidyBridge } from './spidy/bridge';
import { MemoryStore } from './spidy/memory';
import { fullCheck, quickCheck } from './spidy/engine-check';
import { SpidyStt, engineAt } from './spidy/voice';
import { mayStartMedia, VoiceSession } from './voice/session';
import { micAccess } from './voice/mic-access';
import { stopEndsListening } from './voice/stop-policy';

// Development and test overrides (data folder, recordings folder, test mode). An installed app ignores them, so another
// program cannot redirect SPIDY's settings, memory or recordings by setting a variable (Deep Audit #10).
const env = (k: string) => (app.isPackaged ? undefined : process.env[`SPIDY_${k}`] ?? process.env[`SLIPSTREAM_${k}`]);
const TEST = env('TEST') === '1' && !app.isPackaged;
const NAME = 'SPIDY COMPUTER';
if (env('DATA')) app.setPath('userData', env('DATA')!); else { const to = join(app.getPath('appData'), NAME); adoptOld(join(app.getPath('appData'), 'Slipstream'), to); app.setPath('userData', to); }
app.setAppUserModelId('app.spidy.computer');
if (!app.requestSingleInstanceLock()) app.quit(); else void app.whenReady().then(start).catch((e) => { dialog.showErrorBox(`${NAME} could not start`, String((e as Error).message)); app.quit(); });

const dist = __dirname, asset = (f: string) => join(dist, f);
const helperExe = () => (app.isPackaged ? join(process.resourcesPath, 'bin', 'spidy-helper.exe') : join(dist, '..', 'resources', 'bin', 'spidy-helper.exe'));
/** The speech engine ships with the app (resources/bin/spidy-asr.exe + resources/models/tinyasr): nothing outside the install runs. */
const sttEngine = () => engineAt(app.isPackaged ? process.resourcesPath : join(dist, '..', 'resources'));
const PANEL = { width: 460, height: 560 };
type Role = 'panel' | 'overlay' | 'workspace' | 'capture';

async function start() {
  // Chat sessions and memory are encrypted at rest with Windows DPAPI for this user (Deep Audit #10).
  if (safeStorage.isEncryptionAvailable()) setProtector({ encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b) });
  const store = new Store(app.getPath('userData'), app.getPath('documents')), helper = new Helper(helperExe(), TEST ? { SPIDY_TEST_INPUT: '1' } : {});
  const roles = new Map<number, Role>(); const overlays = new Map<number, BrowserWindow>(); let panel: BrowserWindow, capture: BrowserWindow, workspace: BrowserWindow | null = null, tray: Tray, quitting = false, tab = 'work';
  let drawings: Drawing[] = [], cursor: OverlayUpdate['cursor'], draftTimer: NodeJS.Timeout | null = null, idleCapture: NodeJS.Timeout | null = null, panelAnswerTimer: NodeJS.Timeout | null = null;
  const pending = new Map<string, (ok: boolean) => void>();
  const state: PanelState = { run: 'idle', status: '', captureActive: false, confirmation: null, answer: '', error: '', sessionId: null, modelLabel: '', modelLocal: true, ready: { model: false, consent: false }, shortcut: store.settings.shortcut, theme: store.settings.theme, muted: store.settings.micMuted, wake: 'OFF', listening: false, heard: null, marks: { drawings: 0, pointers: 0, notes: 0 } };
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
  // The panel stepped aside for a step it covered: to the other side of the display it is on. It goes home when shown again.
  // Round 11 (head-to-head, 31 Dec): with a canvas fitted to the whole window the panel covered strokes on both sides and
  // the drawing stalled. The first time it is in the way it steps to the other side; the second time in the same task no
  // side is free, so it tucks away until the task ends and then comes back (Skydive keeps its controls out of the picture).
  let avoidsThisTask = 0, tucked = false;
  const avoidPanel = async () => { if (!panel.isVisible()) return false; avoidsThisTask++;
    if (avoidsThisTask >= 2) { tucked = true; panel.hide(); return true; }
    const b = panel.getBounds(), a = screen.getDisplayMatching(b).workArea; const right = a.x + a.width - b.width - 12, left = a.x + 12; panel.setPosition(b.x >= right - 4 ? left : right, b.y); return true; };
  const untuck = () => { avoidsThisTask = 0; if (tucked) { tucked = false; panel.showInactive(); } };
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
    if (u.drawings) { drawings = u.drawings; push({ marks: countMarks(drawings) }); } if (u.cursor) cursor = u.cursor; const any = drawings.length > 0 || (cursor?.visible && store.settings.overlay.companion);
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
  // Continuous observation while a task runs: timestamped frames in memory only (24 frames, 60 s), never written to disk.
  const observer = new VisualObserver(live.observerSource());
  live.drawingsNow = () => drawings;
  // Round 11: a task that was running when SPIDY last closed (crash, quit, restart) is marked as interrupted, so Sessions
  // shows it and Continue resumes it from its progress notes (agent/progress.ts). Nothing is redone without the person.
  const cutOff = store.sessions().filter(wasCutOff); for (const s of cutOff) store.saveSession(markInterrupted(s));
  const agent: Orchestrator = new Orchestrator(live, {
    avoid: () => avoidPanel(),
    planner: requirePlanner,
    options: async () => {
      const s = store.settings; let appHwnd: number | null = null;
      if (s.capture === 'app') { const w = pick(await live.windows(), s.captureApp); if (!s.captureApp || !w) throw new ProviderError('bad_request', `SPIDY COMPUTER is limited to “${s.captureApp || 'one app'}”, which is not open. Open it, or change this in Settings → Privacy.`); appHwnd = w.hwnd; }
      // Encoding a large picture takes the small local model most of its time (docs/MODEL_COMPATIBILITY_REPORT.md); Fastest sends a smaller one (SET-05, providers/speed.ts).
      live.maxEdge = speedProfile(s.models.find((x) => x.id === s.plannerId)?.local?.speed).imageEdge;
      return { cursorSpeed: s.cursorSpeed, pauseMs: s.pace === 'deliberate' ? 600 : s.pace === 'fast' ? 0 : 120, sendScreenshots: s.sendScreenshots, custom: s.customInstructions, appHwnd, displayId: s.displayId, autoResume: s.autoResume, resumeAfterMs: s.resumeAfterMs, memory: s.memory.enabled ? memory.forPrompt() : '' };
    },
    state: (run, status) => { if (run === 'done' || run === 'failed' || run === 'stopped') untuck(); if (run === 'thinking' && coldModel && /^Thinking|^Working out/.test(status)) status = `${status} (loading ${QWEN_LABEL} into memory first${lowRam ? `; only ${lowRam} MB of RAM is free, so this can take a few minutes. Closing other programs helps` : ''})`; push({ run, status, sessionId: agent.session?.id ?? null, ...(run === 'observing' ? { error: '' } : {}) }); if (['done', 'failed', 'stopped'].includes(run)) releaseCapture(); voice?.activity(); if (['done', 'failed', 'stopped', 'idle'].includes(run)) observer.setMode('idle'); else if (observer.state === 'idle') observer.setMode('waiting'); if (run === 'done' || run === 'failed') voice?.ended(run); },
    answer: (text) => { push({ answer: text }); if (panelAnswerTimer) clearTimeout(panelAnswerTimer); if (!panel.isVisible()) panel.showInactive(); }, saved: (s) => { s.screens ??= displayLayout(screen.getAllDisplays()); store.saveSession(s); send('session', s); }, confirm,
    beforeKeyboard: async (hwnd, signal) => {
      if (!store.settings.keepFocus) return; // without Keep Focus, typing to SPIDY pauses the task as any other typing does
      while (drafting && !signal.aborted) { push({ status: 'Waiting for you to finish typing to SPIDY' }); await new Promise((r) => setTimeout(r, 150)); }
      if (hwnd && panel.isFocused()) await helper.act('focusWindow', helper.epoch, { hwnd }).catch(() => {});
    },
    afterAction: async () => { voice?.activity(); await echoGuard().catch(() => {}); if (store.settings.keepFocus && panel.isVisible() && !panel.isFocused()) { await helper.act('focusWindow', helper.epoch, { hwnd: panelHwnd() }).catch(() => {}); } },
    remember: (text) => { if (!store.settings.memory.enabled) return 'Memory is turned off, so nothing was kept.'; try { memory.add(text, 'agent'); sendMemory(); return `Remembered: ${text}`; } catch (e) { return (e as Error).message; } },
  });
  agent.observer = observer; agent.scaler = electronScaler();

  const showError = (e: unknown) => push({ error: (e as Error).message, run: agent.active ? state.run : 'idle', status: '' });
  /** Before a new task: permission to see and control the screen, and the keyboard given back to the app the person was in. */
  const prepare = async (): Promise<boolean> => {
    const s = store.settings; if (!s.consent.screen || !s.consent.control) { push({ error: 'SPIDY COMPUTER needs your permission to see and control the screen.' }); openWorkspace('settings:privacy'); return false; }
    if (idleCapture) clearTimeout(idleCapture); push({ answer: '', error: '' });
    // Give the keyboard back to the app the person was in, so the first keystroke lands there and not in our panel.
    if (!agent.active) { const own = app.getAppMetrics().map((m) => m.pid), top = frontWindow(await live.windows(), own); if (top && panel.isFocused()) { panel.blur(); await helper.act('focusWindow', helper.epoch, { hwnd: top.hwnd }).catch(() => {}); } }
    return true;
  };
  const recorder = new ScreenRecorder(live, () => env('RECORDINGS') ?? join(app.getPath('documents'), NAME, 'Recordings'), (f, why) => push({ answer: `The screen recording stopped because ${why}. It is saved as ${f}.` }));
  const recordCommand = async (what: 'start' | 'stop') => {
    try {
      if (what === 'stop') { const f = await recorder.stop(); push({ answer: f ? `Screen recording saved: ${f}` : 'No screen recording is running.', error: '' }); return; }
      if (!store.settings.consent.screen) { push({ error: 'Allow SPIDY COMPUTER to see the screen first (Settings \u203a Privacy), then ask again.' }); return; }
      const f = await recorder.start(); push({ answer: `Recording the screen (no sound; SPIDY's panel is left out). Say "stop recording" to finish. File: ${f}`, error: '' });
    } catch (e) { push({ error: (e as Error).message }); }
  };
  /** Typed (panel) and SPIDY-link words: classified like spoken ones (follow-up, correction, new task) by the voice session. */
  const instruct = async (text: string, from: { raw?: string; via?: 'voice' | 'text' | 'spidy' } = {}, attachments: Attachment[] = []) => {
    // Round 11: "record the screen" / "stop recording" go to the recorder, never to the agent, and need screen consent.
    const rec = recordingIntent(text); if (rec) { await recordCommand(rec); return; }
    if (isStop(text) || (from.raw && isStop(from.raw))) { await stopAll('You said stop'); return; }
    if (!agent.active && !(await prepare())) return;
    void voice.typed(text, attachments, from.via === 'spidy' ? 'spidy' : 'text').catch(showError);
  };
  /** Pictures from the panel: at most 3, JPEG or PNG, each under 6 MB once encoded. Kept in memory for the task only. */
  const checkAttachments = (a: unknown): Attachment[] => { if (a == null) return []; if (!Array.isArray(a) || a.length > 3) throw new Error('Attach up to 3 pictures.'); return a.map((x: any) => { if (!['image/jpeg', 'image/png'].includes(x?.mediaType) || typeof x.base64 !== 'string' || x.base64.length > 8_000_000 || !/^[A-Za-z0-9+/=]+$/.test(x.base64.slice(0, 200))) throw new Error('That picture could not be used. Use a JPEG or PNG under 6 MB.'); return { mediaType: x.mediaType, base64: x.base64, name: typeof x.name === 'string' ? x.name.slice(0, 80) : undefined }; }); };
  const stopAll = async (why: string) => {
    for (const f of [...pending.values()]) f(false); voice?.stopped(); await agent.stop(why); observer.setMode('idle'); observer.reset();
    // Voice round V4 (Skydive: Esc Esc stops actions, listening and seeing): a stop by the person also ends a spoken-command
    // session; with the wake word on, the microphone goes back to waiting for "Hey Spidy".
    if (stopEndsListening(why) && stt?.listening && voice?.listenMode !== 'wake') { await listen(false).catch(() => {}); push({ status: `${why}. Listening ended too; press the mic to speak again.` }); }
  };

  // ---- Microphone: TinyASR (spidy-asr.exe, shipped with the app) for spoken instructions; the wake word is spotted in its transcripts.
  // Qwen3.5-2B takes no audio itself; it receives the normalized transcript. Answers are text only (no speech output).
  let drafting = false;
  const panelHwnd = () => { const b = panel.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : b.readUInt32LE(0); };
  const sendMemory = () => send('memory', memory.list());
  /**
   * Wake word: "Spidy" / "Hey Spidy" is spotted in the speech engine's own transcripts, biased toward those phrases (wake mode: one
   * microphone owner, the words after the wake phrase are kept). There is no second wake-word engine. When the speech engine
   * is unavailable, voice is reported unavailable with the reason (panel and Settings) and the rest of SPIDY keeps working.
   */
  let voiceProblem = '';
  const setVoiceProblem = (why: string) => { if (why === voiceProblem) return; voiceProblem = why; push({ voiceUnavailable: why }); };
  /** The quick engine check (sidecar, model manifest, model files at their exact sizes); clears an earlier problem once it is fixed. */
  const voiceReady = () => { const c = quickCheck(stt.engine); setVoiceProblem(c.ok ? '' : `Voice is unavailable: ${c.reason}.`); wakeState(); return c.ok; };
  /** The full check (SHA-256 of the model files against manifest.json) runs once, alongside the first model load. */
  let verified = false;
  const verifyEngine = () => {
    if (verified) return; verified = true;
    void fullCheck(stt.engine).then(async (c) => {
      if (c.ok) return;
      setVoiceProblem(`Voice is unavailable: ${c.reason}.`); voice.setMode('push'); await stt.stop(); push({ listening: false, heard: null }); wakeState();
    }).catch(() => { verified = false; });
  };
  /** The panel's wake indicator, from the one engine's real state. */
  const wakeState = () => push({ wake: voiceProblem ? 'UNAVAILABLE' : state.muted ? 'PAUSED' : stt?.listening && voice?.listenMode === 'wake' ? (voice.sessionOpen ? 'WAKE_DETECTED' : 'LISTENING') : 'OFF' });
  const wakeWanted = () => { const s = store.settings; return s.wakeWord && s.consent.microphone && !s.micMuted; };
  const wakeSync = () => {
    if (!wakeWanted()) { if (voice.listenMode === 'wake') { voice.setMode('push'); void stt.stop().then(() => { push({ listening: false, heard: null }); wakeState(); }); } else wakeState(); return; }
    if (!voiceReady()) return;
    if (!stt.listening) void listen(true, 'wake').catch(showError); else wakeState();
  };
  const setMute = (on: boolean) => { push({ muted: on }); store.update({ micMuted: on }); stt.mute(on); if (!on) wakeSync(); wakeState(); send('settings', store.settings); };
  // ---- Voice input: TinyASR native streaming recognition (Tamil model, English words kept in Latin script) in
  // its own sidecar process (spidy-asr.exe, which owns the microphone). STT events → stop check → stable clauses → rules → task context → orchestrator (voice/session.ts).
  // The microphone is open only while voice is on; audio stays in the sidecar's memory.
  const voice: VoiceSession = new VoiceSession(agent, {
    heard: (h) => push({ heard: h }), status: (t) => push({ status: t }), stopAll, prepare,
    options: () => ({ earlyStart: store.settings.voice.earlyStart, private: store.settings.capture === 'app' }),
    session: (x) => { if (voice.listenMode === 'wake') void stt.setListenMode(x.open ? 'command' : 'wake').catch(() => {}); push({ status: x.open ? 'Listening… speak step by step.' : 'Say “Hey Spidy” to start.' }); wakeState(); },
  }, { mode: 'push', quietMs: 15_000 });
  const makeStt = () => {
    const x = new SpidyStt({ engine: sttEngine(), endMs: store.settings.voice.endOfSpeechMs }); x.muted = state.muted;
    x.on('event', (e: { type: string }) => { if (!state.muted) void voice.handle(e as never).catch(showError); });
    x.on('listening', (e?: { reopened?: boolean; device?: string }) => { push({ listening: true, ...(e?.reopened ? { error: '', status: `The microphone is back (${e.device}). Listening again.` } : {}) }); wakeState(); }); x.on('stopped', () => { push({ listening: false, heard: null }); wakeState(); });
    // A fatal error (the model could not load, or the sidecar crashed past its restarts) makes voice unavailable with that
    // reason; the next press of the microphone checks the engine again and retries (recovery after an STT failure).
    x.on('error', (e: { message: string; fatal?: boolean }) => { push({ error: `Speech: ${e.message}`, ...(e.fatal ? { listening: false } : {}) }); if (e.fatal) { setVoiceProblem(`Voice is unavailable: ${e.message}`); wakeState(); } });
    return x;
  };
  let stt = makeStt();
  /**
   * Architecture rule 8 (echo): media SPIDY starts can be heard as commands. Without a wake-word engine, listening pauses
   * after SPIDY clicks or presses in a media window, until the person presses the mic again. The Stop button and Esc Esc
   * still work while listening is paused.
   */
  const echoGuard = async () => {
    if (!stt.listening || !store.settings.voice.pauseForMedia) return;
    const last = agent.ledger.records.at(-1), front = frontWindow(await live.windows(), app.getAppMetrics().map((m) => m.pid));
    if (!last || !front || !mayStartMedia(last.kind, `${front.process} ${front.title}`)) return;
    // In wake mode the microphone stays open but the session closes: only “Hey Spidy …” (or stop) is heard over the media.
    if (voice.listenMode === 'wake') { voice.closeSession('closed'); push({ status: 'Media is playing: say “Hey Spidy” before the next command.' }); return; }
    await stt.stop(); push({ listening: false, heard: null, status: 'Listening paused so the sound SPIDY started is not taken as a command. Press the mic to listen again.' });
  };
  const listen = async (on: boolean, mode: 'push' | 'wake' = 'push') => {
    // Mic off while the wake word is on goes back to waiting for "Hey Spidy" instead of closing the microphone.
    if (!on) { if (wakeWanted() && quickCheck(stt.engine).ok) { mode = 'wake'; } else { voice.setMode('push'); await stt.stop(); push({ listening: false, heard: null }); wakeState(); return; } }
    if (!store.settings.consent.microphone) { push({ error: 'SPIDY COMPUTER needs your permission to use the microphone.' }); openWorkspace('settings:privacy'); return; }
    if (state.muted) { push({ status: 'The microphone is muted. Unmute it to speak.' }); return; }
    if (!voiceReady()) { push({ error: voiceProblem }); return; }
    // Voice round V1 (Skydive: "Allow microphone access to use voice"): with Windows microphone access off the engine would
    // hear only silence, so say why and do not open it.
    const access = micAccess(); if (!access.ok) { if (stt.listening) { voice.setMode('push'); await stt.stop(); } push({ error: access.reason!, listening: false, heard: null }); wakeState(); return; }
    voice.setMode(mode);
    if (stt.listening) { await stt.setListenMode(mode === 'wake' ? 'wake' : 'command'); }
    else {
      push({ status: 'Loading speech recognition…' }); verifyEngine();
      try { await stt.start({ device: store.settings.voice.device, endMs: store.settings.voice.endOfSpeechMs, mode: mode === 'wake' ? 'wake' : 'command' }); }
      catch (e) { setVoiceProblem(`Voice is unavailable: ${(e as Error).message}`); push({ listening: false }); wakeState(); throw e; }
    }
    push({ listening: true, status: mode === 'wake' ? 'Say “Hey Spidy” to start.' : 'Listening. Speak step by step; say “stop” to stop.' }); wakeState();
  };
  ipcMain.on('capture:lost', (e, what: string) => { if (roles.get(e.sender.id) !== 'capture') return; if (what === 'screen') live.captureLost(); });

  helper.on('user_input', () => agent.personInput());
  helper.on('esc_esc', () => { if (agent.active || (stt.listening && voice.listenMode !== 'wake')) void stopAll('Stopped with Esc Esc'); });
  helper.on('hooks_lost', (e?: { reinstalling?: boolean }) => { if (agent.active) void stopAll('Windows turned off input monitoring, so SPIDY COMPUTER stopped to stay safe'); if (e?.reinstalling) push({ status: 'Input monitoring was lost and is being turned back on.' }); });
  helper.on('lost', () => { void stopAll('The desktop helper stopped').catch(() => {}); push({ error: 'The desktop helper stopped and is restarting.' }); setTimeout(() => void helper.start().then(() => { syncKeepFocus(); push({ error: '' }); }).catch(showError), 800); }); // a new helper knows nothing: re-send SPIDY's own processes (GB-04) and Keep Focus


  // ---- API
  let lastMain = store.settings.plannerId;
  const saved = (s: Settings) => { send('settings', s); refreshReady(); paint({}); if (s.plannerId !== lastMain) { lastMain = s.plannerId; push({ error: '' }); void checkMainModel(); } return s; };
  const cleanLocal = (l: LocalLimits): LocalLimits => ({ contextTokens: Math.min(32768, Math.max(2048, Math.round(Number(l.contextTokens) || LOCAL_DEFAULTS.contextTokens))), maxOutput: Math.min(4096, Math.max(128, Math.round(Number(l.maxOutput) || LOCAL_DEFAULTS.maxOutput))), keepAliveMin: Math.min(60, Math.max(0, Number(l.keepAliveMin ?? LOCAL_DEFAULTS.keepAliveMin))), speed: l.speed === 'fastest' ? 'fastest' : 'default' });
  /** Only Qwen3.5-2B on a local Ollama server passes; anything else is refused with the reason. */
  const cleanModel = (c: ModelConfig): ModelConfig => { const m: ModelConfig = { id: QWEN_MODEL.id, label: QWEN_LABEL, kind: 'ollama', model: String(c?.model || QWEN_MODEL.model).trim(), baseUrl: c?.baseUrl?.trim() || undefined, hasKey: false, coords: c?.coords === 'pixels' || c?.coords === 'norm1000' ? c.coords : 'auto', capabilities: c?.capabilities, ...(c?.local ? { local: cleanLocal(c.local) } : {}) }; assertQwen(m); return m; };
  /**
   * VOI-08: the main shortcut (default Ctrl+Shift+Space) starts or ends the spoken command session, following the UI state:
   * listening for a command → end it (back to waiting for "Hey Spidy" when the wake word is on); otherwise show the panel and
   * start listening. Muted, no permission or no engine: the panel opens and says why, so the shortcut is never silent.
   */
  const voiceShortcut = async () => {
    const commandListening = stt.listening && voice.listenMode !== 'wake';
    if (commandListening) { await listen(false); push({ status: 'Voice session ended. Press the shortcut again to speak.' }); return; }
    showPanel();
    if (store.settings.micMuted) { push({ status: 'The microphone is muted. Unmute it to speak, or type here.' }); return; }
    await listen(true, 'push');
  };
  const registerShortcut = (accel: string) => { let ok = false; try { ok = globalShortcut.register(accel, () => void voiceShortcut().catch(showError)); } catch { /* not a valid combination */ } return ok; };
  const registerStop = (accel: string) => { let ok = false; try { ok = globalShortcut.register(accel, () => void stopAll('Stopped with the stop shortcut')); } catch { /* not valid */ } return ok; };
  const syncKeepFocus = () => void helper.call('input.keepFocus', { on: store.settings.keepFocus, pids: [process.pid, ...app.getAppMetrics().map((m) => m.pid)] }).catch(() => {});
  // The main SPIDY assistant reaches SPIDY COMPUTER through a local, token-protected named pipe; requests use the same
  // agent, safety gate and confirmations as the person's own instructions.
  const bridge = new SpidyBridge(store.dir, { instruct: (t) => instruct(t, { via: 'spidy' }), stop: () => stopAll('Stopped by SPIDY'), status: () => ({ run: state.run, status: state.status, answer: state.answer, sessionId: state.sessionId, wake: state.wake, model: state.modelLabel }), show: showPanel }, helper);
  let drag: { x: number; y: number; wx: number } | null = null;
  const api: { [K in Name]: (...a: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>> } = {
    boot: async () => ({ settings: store.settings, panel: state, version: app.getVersion(), tab }),
    updateSettings: (patch) => {
      const allowed = new Set(['shortcut', 'stopShortcut', 'cursorSpeed', 'pace', 'keepFocus', 'autoResume', 'resumeAfterMs', 'overlay', 'panelPosition', 'theme', 'wakeWord', 'capture', 'captureApp', 'displayId', 'sendScreenshots', 'keepHistory', 'customInstructions', 'memory', 'spidy', 'voice']);
      const p = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.has(k))) as Partial<Settings>;
      if (p.shortcut && p.shortcut !== store.settings.shortcut) { const old = store.settings.shortcut; if (!registerShortcut(p.shortcut)) throw new Error('Another app already uses that shortcut, or it is not valid.'); globalShortcut.unregister(old); }
      if (p.stopShortcut && p.stopShortcut !== store.settings.stopShortcut) { const old = store.settings.stopShortcut; if (!registerStop(p.stopShortcut)) throw new Error('Another app already uses that shortcut, or it is not valid.'); globalShortcut.unregister(old); }
      if (p.cursorSpeed !== undefined) p.cursorSpeed = Math.min(4, Math.max(0.25, Number(p.cursorSpeed) || 1)); if (p.resumeAfterMs !== undefined) p.resumeAfterMs = Math.min(10_000, Math.max(500, Number(p.resumeAfterMs) || 1500));
      if (p.memory) p.memory = { enabled: p.memory.enabled === true }; if (p.spidy) p.spidy = { ...store.settings.spidy, bridge: p.spidy.bridge === true }; // only the bridge switch is settable: a setting must never choose which program runs
      // No voice setting chooses a program or a folder: the engine is the one shipped with the app.
      if (p.voice) { const v = p.voice as Partial<Settings['voice']>, cur = store.settings.voice;
        p.voice = { device: typeof v.device === 'string' ? v.device.slice(0, 80) : cur.device,
          endOfSpeechMs: v.endOfSpeechMs !== undefined ? Math.min(1500, Math.max(300, Number(v.endOfSpeechMs) || 550)) : cur.endOfSpeechMs,
          earlyStart: v.earlyStart !== undefined ? v.earlyStart === true : cur.earlyStart, pauseForMedia: v.pauseForMedia !== undefined ? v.pauseForMedia === true : cur.pauseForMedia }; }
      if (p.displayId !== undefined) p.displayId = Number.isInteger(p.displayId) && screen.getAllDisplays().some((d) => d.id === p.displayId) ? p.displayId : null; if (p.keepHistory !== undefined) p.keepHistory = p.keepHistory === true;
      const s = store.update(p); if (p.theme) nativeTheme.themeSource = p.theme; if (p.panelPosition && panel.isVisible()) panel.setPosition(panelHome().x, panelHome().y);
      if (p.wakeWord !== undefined) wakeSync(); if (p.keepFocus !== undefined) syncKeepFocus(); if (p.spidy?.bridge !== undefined) void (p.spidy.bridge ? bridge.start() : bridge.stop()); return saved(s);
    },
    setConsent: async (kind, on) => { const s = store.update({ consent: { ...store.settings.consent, [kind]: on === true } }); if (!on) { if (kind === 'microphone') { voice.setMode('push'); await stt.stop(); push({ listening: false, heard: null }); wakeState(); } else await stopAll('Permission was turned off'); if (kind === 'screen') await live.endCapture(); } else if (kind === 'microphone') wakeSync(); return saved(s); },
    saveModel: async (config) => { const m = cleanModel(config); return saved(store.update({ models: [m], plannerId: m.id })); },
    testModel: async (c) => { try { return await testModel(createAdapter(cleanModel(c))); } catch (e) { return { ok: false, message: (e as Error).message }; } },
    displays: () => live.displays(),
    // Ollama: connection, download, loaded/unloaded and GPU state; unload now; download through Ollama (progress to Settings).
    ollamaStatus: async (c): Promise<OllamaStatus> => ollama.status(cleanModel(c)),
    ollamaUnload: async (c) => { const m = cleanModel(c); await ollama.unload(m); return ollama.status(m); },
    ollamaPull: async (c) => { const m = cleanModel(c); await ollama.pull(m, (p) => send('ollamaPull', { model: m.model, status: String(p.status ?? ''), completed: p.completed, total: p.total }, workspace)); return ollama.status(m); },
    instruct: (t, att) => instruct(t, { via: 'text' }, checkAttachments(att)), stop: () => stopAll('Stopped'), resumeTask: () => agent.resume(), setMute: (on) => setMute(on === true), listen: (on) => listen(on === true), endSession: async () => { await stopAll('Session closed'); paint({ drawings: [] }); agent.newSession(); push({ answer: '', error: '', sessionId: null, run: 'idle', status: '' }); hidePanel(); },
    minimizePanel: () => { panel.hide(); push({ status: '' }); },
    clearOverlay: (what) => { if (!['drawings', 'pointers', 'notes', 'all'].includes(what)) return; agent.forgetMarks(what); paint({ drawings: clearMarks(drawings, what), ...(what === 'pointers' || what === 'all' ? { cursor: { x: 0, y: 0, ms: 0, visible: false } } : {}) }); },
    memoryList: () => memory.list(), memoryAdd: (t) => { const l = memory.add(t, 'person'); sendMemory(); return l; }, memoryEdit: (id, t) => { const l = memory.edit(id, t); sendMemory(); return l; }, memoryDelete: (id) => { const l = memory.remove(id); sendMemory(); return l; }, memoryReset: () => { const l = memory.reset(); sendMemory(); return l; },
    voiceStatus: async () => ({ wake: { state: state.wake, phrases: ['Spidy', 'Hey Spidy'], spottedIn: 'engine-transcripts' as const }, available: !voiceProblem && quickCheck(stt.engine).ok, problem: voiceProblem || (quickCheck(stt.engine).ok ? '' : `Voice is unavailable: ${quickCheck(stt.engine).reason}.`), stt: { engineFound: stt.engineFound, engine: 'TinyASR', model: stt.info.model ?? null, language: 'Tamil (with English words)', listening: stt.listening, loaded: stt.alive, loadMs: stt.info.loadMs ?? null, rssMb: stt.info.rssMb ?? null, device: stt.info.device ?? null } }),
    bridgeInfo: () => bridge.info(), newSession: () => { agent.newSession(); push({ answer: '', error: '', sessionId: null, run: 'idle', status: '' }); }, answerConfirmation: (id, ok) => pending.get(id)?.(ok === true),
    // While the person is writing to SPIDY COMPUTER it waits, exactly as when they use another app.
    // While the person is writing to SPIDY it waits, exactly as when they use another app, unless Keep Focus is on:
    // then mouse work goes on and only keyboard steps wait for the person to finish (see beforeKeyboard).
    draft: (typing) => { drafting = typing === true; if (draftTimer) clearInterval(draftTimer); draftTimer = null; if (typing && agent.active && !store.settings.keepFocus) { const hold = () => agent.personInput(); hold(); draftTimer = setInterval(hold, 400); } },
    hidePanel, panelHit: (over) => panel.setIgnoreMouseEvents(!over, { forward: true }),
    dragPanel: (phase) => { const c = screen.getCursorScreenPoint(); if (phase === 'start') drag = { x: c.x, y: c.y, wx: panel.getPosition()[0] }; else if (drag && phase === 'move') panel.setPosition(drag.wx + c.x - drag.x, panel.getPosition()[1]); else if (drag) { drag = null; const a = screen.getDisplayNearestPoint(c).workArea, r = (c.x - a.x) / a.width; saved(store.update({ panelPosition: r < 0.33 ? 'left' : r > 0.67 ? 'right' : 'center' })); const h = panelHome(screen.getDisplayNearestPoint(c)); panel.setPosition(h.x, h.y); } },
    openWorkspace: (t) => openWorkspace(String(t)), openPanel: showPanel, dismissAnswer: () => push({ answer: '', error: '' }),
    sessions: () => store.sessions(), deleteSession: (id) => { if (agent.session?.id === id) { if (agent.active) throw new Error('Stop this session first.'); agent.newSession(); } store.deleteSession(id); return store.sessions(); }, continueSession: (id) => { const s = store.session(id); if (s) { if (agent.active) throw new Error('Stop the current task first.'); if (isInterrupted(s)) { const no = resumeBlocked(s, displayLayout(screen.getAllDisplays())); if (no) throw new Error(no); agent.resumeInterrupted(s); } else agent.resumeSession(s); push({ sessionId: s.id, answer: '', error: '' }); showPanel(); } },
    openApps: async () => otherWindows(await live.windows(), app.getAppMetrics().map((m) => m.pid)),
    removeDrawing: (id) => paint({ drawings: drawings.filter((d) => d.id !== id) }), overlayHit: () => {},
  };
  const PANEL_API = new Set<Name>(['boot', 'instruct', 'stop', 'newSession', 'answerConfirmation', 'draft', 'hidePanel', 'panelHit', 'dragPanel', 'openWorkspace', 'dismissAnswer', 'resumeTask', 'setMute', 'listen', 'endSession', 'minimizePanel', 'clearOverlay']), OVERLAY_API = new Set<Name>(['removeDrawing', 'overlayHit']);
  ipcMain.handle('api', async (e, name: Name, args: unknown[]) => {
    const role = roles.get(e.sender.id); if (!Object.hasOwn(api, name) || !role || role === 'capture' || (role === 'panel' && !PANEL_API.has(name)) || (role === 'overlay' && !OVERLAY_API.has(name))) return { ok: false, error: 'Not allowed' };
    if (name === 'overlayHit') { BrowserWindow.fromWebContents(e.sender)?.setIgnoreMouseEvents(args[0] !== true, { forward: true }); return { ok: true }; }
    try { return { ok: true, value: await (api[name] as (...a: unknown[]) => unknown)(...args) }; } catch (err) { return { ok: false, error: (err as Error).message }; }
  });

  // ---- start
  nativeTheme.themeSource = store.settings.theme; await helper.start(); await captureReady; layoutOverlays(); refreshReady(); void isElevated().then((up) => { if (up) push({ error: ELEVATED_MESSAGE }); }); // GB-11
  screen.on('display-added', layoutOverlays); screen.on('display-removed', layoutOverlays); screen.on('display-metrics-changed', layoutOverlays);
  // Window understanding (Skydive parity, REA 30 Dec: session-lock, sleep and display-layout checks). A running task pauses
  // and sends nothing while the PC is locked or asleep, and looks again after the screen layout changes.
  if (cutOff.length) push({ answer: `${cutOff.length === 1 ? `The task "${cutOff[0].title}" was` : `${cutOff.length} tasks were`} still running when SPIDY COMPUTER closed. Open Sessions and press Continue to resume.` });
  powerMonitor.on('lock-screen', () => agent.hold('the PC was locked.')); powerMonitor.on('unlock-screen', () => agent.release());
  powerMonitor.on('suspend', () => agent.hold('the PC went to sleep.')); powerMonitor.on('resume', () => agent.release());
  let layoutTimer: ReturnType<typeof setTimeout> | null = null;
  const layoutChanged = () => { if (!agent.active) return; agent.hold('the screen layout changed.'); if (layoutTimer) clearTimeout(layoutTimer); layoutTimer = setTimeout(() => { layoutTimer = null; agent.release(); }, 2000); };
  screen.on('display-added', layoutChanged); screen.on('display-removed', layoutChanged);
  screen.on('display-metrics-changed', (_e, _d, changed) => { if (changed.some((c) => c === 'bounds' || c === 'scaleFactor' || c === 'rotation')) layoutChanged(); });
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
  app.on('window-all-closed', () => {}); app.on('before-quit', () => { quitting = true; void agent.stop(QUIT_REASON); void recorder.stop().catch(() => {}); void stt.close(); void bridge.stop(); helper.stop(); }); app.on('will-quit', () => globalShortcut.unregisterAll());
  if (TEST) (globalThis as any).slipstreamTest = (globalThis as any).spidyTest = { helper, live, agent, stt, store, memory, bridge, showPanel, openWorkspace, paint, state, instruct, stopAll, api, setMute, recorder };
}
