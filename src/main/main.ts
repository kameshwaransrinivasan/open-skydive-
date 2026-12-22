import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, screen, session as webSession, shell, Tray } from 'electron';
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import type { Api, Events, Name } from '../shared/api';
import type { Confirmation, Drawing, ModelConfig, OverlayUpdate, PanelState, Rect, Settings } from '../shared/types';
import { LiveDesktop } from './agent/desktop-live';
import { isForAgent, isStop } from './agent/decide';
import { Orchestrator, pick } from './agent/orchestrator';
import { Craft, missingFrom } from './engines/craft';
import { Engines } from './engines/install';
import { Rea } from './engines/rea';
import { Helper } from './helper';
import { createAdapter, ProviderError, type Adapter } from './providers';
import { testModel } from './providers/check';
import { Store } from './store';
import { Voice } from './voice';

const TEST = process.env.SLIPSTREAM_TEST === '1' && !app.isPackaged;
if (process.env.SLIPSTREAM_DATA) app.setPath('userData', process.env.SLIPSTREAM_DATA); else app.setPath('userData', join(app.getPath('appData'), 'Slipstream'));
app.setAppUserModelId('app.slipstream.desktop');
if (!app.requestSingleInstanceLock()) app.quit(); else void app.whenReady().then(start).catch((e) => { dialog.showErrorBox('Slipstream could not start', String((e as Error).message)); app.quit(); });

const dist = __dirname, asset = (f: string) => join(dist, f);
const helperExe = () => (app.isPackaged ? join(process.resourcesPath, 'bin', 'slipstream-helper.exe') : join(dist, '..', 'resources', 'bin', 'slipstream-helper.exe'));
const PANEL = { width: 460, height: 560 };
type Role = 'panel' | 'overlay' | 'workspace' | 'capture';

async function start() {
  const store = new Store(app.getPath('userData'), app.getPath('documents')), helper = new Helper(helperExe(), TEST ? { SLIPSTREAM_TEST_INPUT: '1' } : {});
  const roles = new Map<number, Role>(); const overlays = new Map<number, BrowserWindow>(); let panel: BrowserWindow, capture: BrowserWindow, workspace: BrowserWindow | null = null, tray: Tray, quitting = false, tab = 'work';
  let drawings: Drawing[] = [], cursor: OverlayUpdate['cursor'], draftTimer: NodeJS.Timeout | null = null, idleCapture: NodeJS.Timeout | null = null, panelAnswerTimer: NodeJS.Timeout | null = null;
  const pending = new Map<string, (ok: boolean) => void>();
  const state: PanelState = { run: 'idle', status: '', listening: false, micLevel: 0, partial: '', captureActive: false, confirmation: null, answer: '', error: '', sessionId: null, modelLabel: '', ready: { model: false, consent: false }, shortcut: store.settings.shortcut, theme: store.settings.theme };

  // ---- windows
  const make = (role: Role, o: Electron.BrowserWindowConstructorOptions) => {
    const w = new BrowserWindow({ show: false, icon: asset('icon.png'), ...o, webPreferences: { preload: asset('preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: role === 'workspace', spellcheck: false } });
    const id = w.webContents.id; roles.set(id, role); w.on('closed', () => roles.delete(id));
    w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
    w.webContents.on('will-navigate', (e) => e.preventDefault()); w.setMenu(null); void w.loadFile(asset('index.html'), { query: { view: role } }); return w;
  };
  const float = { frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000' } as const;
  const send = <K extends keyof Events>(name: K, value: Events[K], ...to: (BrowserWindow | null)[]) => { for (const w of to.length ? to : [panel, workspace]) if (w && !w.isDestroyed()) w.webContents.send(`ev:${name}`, value); };
  let pushTimer: NodeJS.Timeout | null = null; const push = (patch: Partial<PanelState>) => { Object.assign(state, patch); pushTimer ??= setTimeout(() => { pushTimer = null; send('panel', state); tray?.setToolTip(`Slipstream${state.status ? ` — ${state.status}` : ''}`); }, 30); };
  const refreshReady = () => { const s = store.settings, m = s.models.find((x) => x.id === s.plannerId); push({ ready: { model: !!m, consent: s.consent.screen && s.consent.control }, modelLabel: m?.label ?? '', shortcut: s.shortcut, theme: s.theme }); };

  const panelHome = (d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())) => { const a = d.workArea, p = store.settings.panelPosition; return { x: Math.round(p === 'left' ? a.x + 12 : p === 'right' ? a.x + a.width - PANEL.width - 12 : a.x + (a.width - PANEL.width) / 2), y: a.y }; };
  panel = make('panel', { ...float, ...PANEL, title: 'Slipstream panel' }); panel.setAlwaysOnTop(true, 'screen-saver'); panel.setContentProtection(true); panel.setIgnoreMouseEvents(true, { forward: true });
  panel.on('close', (e) => { if (!quitting) { e.preventDefault(); panel.hide(); } });
  const showPanel = () => { if (!panel.isVisible()) panel.setPosition(panelHome().x, panelHome().y); panel.show(); panel.focus(); send('focusInput', null, panel); if (store.settings.listenOnOpen && store.settings.consent.microphone && !state.listening) void voiceOn().catch(showError); };
  const togglePanel = () => { if (panel.isVisible()) hidePanel(); else showPanel(); };
  const hidePanel = () => { void voiceOff(); panel.hide(); };
  capture = make('capture', { title: 'Slipstream capture', width: 320, height: 200, skipTaskbar: true, focusable: false });
  const captureReady = new Promise<void>((ok) => ipcMain.once('capture:ready', () => ok()));

  const physical = (d: Electron.Display): Rect => { const r = screen.dipToScreenRect(null, d.bounds); return [r.x, r.y, r.width, r.height]; };
  const layoutOverlays = () => {
    for (const [id, w] of overlays) if (!screen.getAllDisplays().some((d) => d.id === id)) { w.destroy(); overlays.delete(id); }
    for (const d of screen.getAllDisplays()) { const w = overlays.get(d.id); if (w) { w.setBounds(d.bounds); continue; } const n = make('overlay', { ...float, ...d.bounds, focusable: false, title: 'Slipstream overlay' }); n.setAlwaysOnTop(true, 'screen-saver'); n.setContentProtection(true); n.setIgnoreMouseEvents(true, { forward: true }); n.webContents.on('did-finish-load', () => paint({})); overlays.set(d.id, n); }
    if (panel.isVisible()) { const h = panelHome(); panel.setPosition(h.x, h.y); }
  };
  function paint(u: OverlayUpdate) {
    if (u.drawings) drawings = u.drawings; if (u.cursor) cursor = u.cursor; const any = drawings.length > 0 || (cursor?.visible && store.settings.overlay.companion);
    for (const d of screen.getAllDisplays()) { const w = overlays.get(d.id); if (!w || w.isDestroyed()) continue; if (any && !w.isVisible()) w.showInactive(); send('overlay', { drawings, cursor: cursor ? { ...cursor, visible: cursor.visible && store.settings.overlay.companion } : undefined, style: store.settings.overlay, origin: physical(d), scale: d.scaleFactor }, w); }
    if (!any) setTimeout(() => { if (!drawings.length && !cursor?.visible) for (const w of overlays.values()) if (!w.isDestroyed()) w.hide(); }, 500);
  }
  const openWorkspace = (t?: string) => {
    if (t) tab = t; if (workspace && !workspace.isDestroyed()) { if (t) send('tab', t, workspace); if (workspace.isMinimized()) workspace.restore(); workspace.show(); workspace.focus(); return; }
    workspace = make('workspace', { width: 1080, height: 740, minWidth: 780, minHeight: 540, title: 'Slipstream', backgroundColor: nativeTheme.shouldUseDarkColors ? '#17191c' : '#f4f5f6', titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#e8eaec' : '#23272b', height: 40 } });
    const w = workspace; w.once('ready-to-show', () => w.show()); w.on('closed', () => { workspace = null; });
  };

  // ---- microphone and screen permission: only the capture window, only after consent
  webSession.defaultSession.setPermissionRequestHandler((wc, permission, done) => done(roles.get(wc.id) === 'capture' && ((permission === 'display-capture' && store.settings.consent.screen) || (permission === 'media' && store.settings.consent.microphone))));
  webSession.defaultSession.setPermissionCheckHandler((wc, permission) => !!wc && roles.get(wc.id) === 'capture' && permission === 'media');
  const askCapture = <T,>(name: string, payload: unknown, ms = 15_000) => new Promise<T>((ok, no) => { const id = randomUUID(), t = setTimeout(() => { ipcMain.removeAllListeners(`capture:${id}`); no(new Error('The capture window did not answer.')); }, ms); ipcMain.once(`capture:${id}`, (_e, r) => { clearTimeout(t); r.ok ? ok(r.value) : no(new Error(r.error)); }); capture.webContents.send(`capture:${name}`, id, payload); });

  // ---- core
  const live = new LiveDesktop(helper, () => (capture.isDestroyed() ? null : capture), paint, () => [process.pid, ...app.getAppMetrics().map((m) => m.pid)]);
  live.onCapture = (on) => push({ captureActive: on });
  const keyName = (id: string) => `model-${id}`;
  const adapterFor = async (id: string): Promise<Adapter | null> => { const m = store.settings.models.find((x) => x.id === id); return m ? createAdapter(m, m.hasKey ? await helper.call<string | null>('vault.get', { name: keyName(m.id) }) : null) : null; };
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
      if (s.capture === 'app') { const w = pick(await live.windows(), s.captureApp); if (!s.captureApp || !w) throw new ProviderError('bad_request', `Slipstream is limited to “${s.captureApp || 'one app'}”, which is not open. Open it, or change this in Settings → Privacy.`); appHwnd = w.hwnd; }
      live.maxEdge = s.models.find((m) => m.id === s.plannerId)?.kind === 'ollama' ? 1024 : 1366; // encoding a large picture takes a small local model most of its time
      return { cursorSpeed: s.cursorSpeed, pauseMs: s.pace === 'deliberate' ? 600 : s.pace === 'fast' ? 0 : 120, sendScreenshots: s.sendScreenshots, custom: s.customInstructions, appHwnd };
    },
    state: (run, status) => { push({ run, status, sessionId: agent.session?.id ?? null, ...(run === 'observing' ? { error: '' } : {}) }); if (['done', 'failed', 'stopped'].includes(run)) releaseCapture(); },
    answer: (text) => { push({ answer: text }); if (panelAnswerTimer) clearTimeout(panelAnswerTimer); if (!panel.isVisible()) panel.showInactive(); }, saved: (s) => { store.saveSession(s); send('session', s); }, confirm,
    engine: async (kind, target, text) => { if (kind === 'investigate') { const m = await requirePlanner().catch(() => null), { investigation } = rea.start(target, text, m); openWorkspace('reverse'); return `REA is investigating ${basename(investigation.target) || target}. The findings appear in the Reverse Engineer tab.`; } await craft.start({ target, request: text }); openWorkspace('rebuild'); return 'Craft Anything is studying the original. Progress is in the Rebuild tab.'; },
  });
  const showError = (e: unknown) => push({ error: (e as Error).message, run: agent.active ? state.run : 'idle', status: '' });
  const instruct = async (text: string) => {
    if (isStop(text)) { await stopAll('You said stop'); return; }
    const s = store.settings; if (!s.consent.screen || !s.consent.control) { push({ error: 'Slipstream needs your permission to see and control the screen.' }); openWorkspace('settings:privacy'); return; }
    if (idleCapture) clearTimeout(idleCapture); push({ answer: '', error: '', partial: '' });
    // Give the keyboard back to the app the person was in, so the first keystroke lands there and not in our panel.
    if (!agent.active) { const own = new Set(app.getAppMetrics().map((m) => m.pid)), top = (await live.windows()).find((w) => !w.minimized && !own.has(w.pid)); if (top && panel.isFocused()) { panel.blur(); await helper.act('focusWindow', helper.epoch, { hwnd: top.hwnd }).catch(() => {}); } }
    void agent.instruct(text).catch(showError);
  };
  const stopAll = async (why: string) => { for (const f of [...pending.values()]) f(false); await agent.stop(why); };

  const voice = new Voice(helper);
  voice.on('level', (l: number) => push({ micLevel: l }));
  // Work starts while the person is still speaking: the screen is captured at the first sound, and "stop" acts on a partial result.
  voice.on('speaking', () => { if (store.settings.consent.screen && !agent.active) void live.observe({ image: false, appHwnd: null }).catch(() => {}); });
  voice.on('partial', (t: string) => { push({ partial: t }); if (agent.active && isStop(t)) void stopAll('You said stop'); });
  voice.on('final', (t: string) => { push({ partial: '' }); if (isStop(t)) void stopAll('You said stop'); else if (isForAgent(t)) void instruct(t); }); voice.on('error', (m: string) => push({ error: m }));
  const voiceOn = async () => {
    const s = store.settings; if (!s.consent.microphone) { push({ error: 'Turn on the microphone in Settings → Privacy first.' }); openWorkspace('settings:privacy'); return; }
    let transcribe: ((w: Uint8Array) => Promise<string>) | undefined;
    if (s.speech === 'provider') { const a = await adapterFor(s.speechConfigId); if (!a?.transcribe || !s.speechModel) throw new Error('Choose a transcription model in Settings → Voice, or use Windows speech.'); transcribe = (w) => a.transcribe!(w, s.speechModel, s.speechLanguage); }
    await voice.start({ engine: s.speech, language: s.speechLanguage, transcribe }); try { await askCapture('micStart', { deviceId: s.microphoneId }); } catch (e) { await voice.stop(); throw new Error(`The microphone could not be opened: ${(e as Error).message}`); } push({ listening: true, error: '' });
  };
  const voiceOff = async () => { if (!state.listening) return; push({ listening: false, micLevel: 0, partial: '' }); await askCapture('micStop', null).catch(() => {}); await voice.stop(); releaseCapture(); };
  ipcMain.on('mic:pcm', (e, b: ArrayBuffer) => { if (roles.get(e.sender.id) === 'capture' && state.listening) voice.push(Buffer.from(b)); });
  ipcMain.on('capture:lost', (e, what: string) => { if (roles.get(e.sender.id) !== 'capture') return; if (what === 'screen') live.captureLost(); else { void voice.stop(); push({ listening: false, error: 'The microphone was disconnected.' }); } });

  helper.on('user_input', () => agent.personInput());
  helper.on('esc_esc', () => { if (agent.active) void stopAll('Stopped with Esc Esc'); });
  helper.on('hooks_lost', () => { if (agent.active) void stopAll('Windows turned off input monitoring, so Slipstream stopped to stay safe'); });
  helper.on('lost', () => { void stopAll('The desktop helper stopped').catch(() => {}); push({ error: 'The desktop helper stopped and is restarting.' }); setTimeout(() => void helper.start().then(() => push({ error: '' })).catch(showError), 800); });

  const engines = new Engines(process.env.SLIPSTREAM_ENGINES ?? join(process.env.LOCALAPPDATA ?? app.getPath('userData'), 'Slipstream', 'engines'), () => void engines.status().then((s) => send('engines', s)));
  const rea = new Rea(engines, join(store.dir, 'investigations'), (i) => send('investigation', i)), craft = new Craft(engines, join(store.dir, 'rebuilds'), () => store.settings.projectsDir, (r) => send('rebuild', r));

  // ---- API
  const saved = (s: Settings) => { send('settings', s); refreshReady(); paint({}); return s; };
  const cleanModel = (c: ModelConfig): ModelConfig => ({ id: /^[\w-]{1,40}$/.test(c.id) ? c.id : randomUUID().slice(0, 12), label: String(c.label || c.model).slice(0, 80), kind: c.kind, model: String(c.model).trim(), baseUrl: c.baseUrl?.trim() || undefined, hasKey: !!c.hasKey, coords: c.coords ?? 'auto', capabilities: c.capabilities });
  const tempAdapter = async (c: ModelConfig, key: string | null) => { const m = cleanModel(c), old = store.settings.models.find((x) => x.id === m.id); if (!key && m.hasKey && old && (old.kind !== m.kind || old.baseUrl !== m.baseUrl)) throw new Error('Enter the key again: the provider or address changed.'); return createAdapter(m, key || (m.hasKey ? await helper.call<string | null>('vault.get', { name: keyName(m.id) }) : null)); };
  const registerShortcut = (accel: string) => { let ok = false; try { ok = globalShortcut.register(accel, togglePanel); } catch { /* not a valid combination */ } return ok; };
  let drag: { x: number; y: number; wx: number } | null = null;
  const api: { [K in Name]: (...a: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>> } = {
    boot: async () => ({ settings: store.settings, panel: state, engines: await engines.status(), version: app.getVersion(), tab }),
    updateSettings: (patch) => {
      const allowed = new Set(['shortcut', 'listenOnOpen', 'cursorSpeed', 'pace', 'overlay', 'panelPosition', 'theme', 'microphoneId', 'speech', 'speechLanguage', 'speechConfigId', 'speechModel', 'capture', 'captureApp', 'sendScreenshots', 'customInstructions', 'plannerId', 'deciderId', 'fallbackId', 'projectsDir']);
      const p = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.has(k))) as Partial<Settings>;
      if (p.shortcut && p.shortcut !== store.settings.shortcut) { const old = store.settings.shortcut; if (!registerShortcut(p.shortcut)) throw new Error('Another app already uses that shortcut, or it is not valid.'); globalShortcut.unregister(old); }
      if (p.cursorSpeed !== undefined) p.cursorSpeed = Math.min(4, Math.max(0.25, Number(p.cursorSpeed) || 1)); const s = store.update(p); if (p.theme) nativeTheme.themeSource = p.theme; if (p.panelPosition && panel.isVisible()) panel.setPosition(panelHome().x, panelHome().y); return saved(s);
    },
    setConsent: async (kind, on) => { const s = store.update({ consent: { ...store.settings.consent, [kind]: on === true } }); if (!on) { if (kind === 'microphone') await voiceOff(); else await stopAll('Permission was turned off'); if (kind === 'screen') await live.endCapture(); } return saved(s); },
    saveModel: async (config, key) => {
      const m = cleanModel(config), old = store.settings.models.find((x) => x.id === m.id); if (!m.model) throw new Error('Enter a model name.');
      // A stored key belongs to the address it was entered for. It is never sent to a different one.
      if (old && !key && old.hasKey && (old.kind !== m.kind || old.baseUrl !== m.baseUrl)) { await helper.call('vault.delete', { name: keyName(m.id) }); m.hasKey = false; }
      if (key) { await helper.call('vault.set', { name: keyName(m.id), secret: key }); m.hasKey = true; } const models = old ? store.settings.models.map((x) => (x.id === m.id ? m : x)) : [...store.settings.models, m]; return saved(store.update({ models, plannerId: store.settings.plannerId || m.id }));
    },
    removeModel: async (id) => { await helper.call('vault.delete', { name: keyName(id) }).catch(() => {}); const s = store.settings, models = s.models.filter((m) => m.id !== id), drop = (x: string) => (x === id ? '' : x); return saved(store.update({ models, plannerId: drop(s.plannerId), deciderId: drop(s.deciderId), fallbackId: drop(s.fallbackId), speechConfigId: drop(s.speechConfigId) })); },
    testModel: async (c, key) => { try { return await testModel(await tempAdapter(c, key)); } catch (e) { return { ok: false, message: (e as Error).message }; } },
    listModels: async (c, key) => (await tempAdapter(c, key)).listModels(),
    instruct, stop: () => stopAll('Stopped'), newSession: () => { agent.newSession(); push({ answer: '', error: '', sessionId: null, run: 'idle', status: '' }); }, answerConfirmation: (id, ok) => pending.get(id)?.(ok === true),
    // While the person is writing to Slipstream it waits, exactly as when they use another app.
    draft: (typing) => { if (draftTimer) clearInterval(draftTimer); draftTimer = null; if (typing && agent.active) { const hold = () => agent.personInput(); hold(); draftTimer = setInterval(hold, 400); } },
    toggleVoice: (on) => (on ? voiceOn().catch(showError) : voiceOff()), hidePanel, panelHit: (over) => panel.setIgnoreMouseEvents(!over, { forward: true }),
    dragPanel: (phase) => { const c = screen.getCursorScreenPoint(); if (phase === 'start') drag = { x: c.x, y: c.y, wx: panel.getPosition()[0] }; else if (drag && phase === 'move') panel.setPosition(drag.wx + c.x - drag.x, panel.getPosition()[1]); else if (drag) { drag = null; const a = screen.getDisplayNearestPoint(c).workArea, r = (c.x - a.x) / a.width; saved(store.update({ panelPosition: r < 0.33 ? 'left' : r > 0.67 ? 'right' : 'center' })); const h = panelHome(screen.getDisplayNearestPoint(c)); panel.setPosition(h.x, h.y); } },
    openWorkspace: (t) => openWorkspace(String(t)), openPanel: showPanel, dismissAnswer: () => push({ answer: '', error: '' }),
    sessions: () => store.sessions(), deleteSession: (id) => { if (agent.session?.id === id) { if (agent.active) throw new Error('Stop this session first.'); agent.newSession(); } store.deleteSession(id); return store.sessions(); }, continueSession: (id) => { const s = store.session(id); if (s) { if (agent.active) throw new Error('Stop the current task first.'); agent.resumeSession(s); push({ sessionId: s.id, answer: '', error: '' }); showPanel(); } },
    openApps: async () => { const own = new Set(app.getAppMetrics().map((m) => m.pid)); return (await live.windows()).filter((w) => !own.has(w.pid)); }, microphones: () => (store.settings.consent.microphone ? askCapture('mics', null) : []), speechLanguages: () => helper.call('speech.languages'),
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
        case 'inspect': { const u = await craft.preview(id), from = r.investigationId ? rea.get(r.investigationId) : null; rea.start(u, from?.question ?? r.request, await requirePlanner().catch(() => null), r.id); openWorkspace('reverse'); return u; }
      } return null;
    },
    refineRebuild: async (id, text) => { await craft.refine(id, String(text)); }, answerRebuild: async (id, q, a) => { await craft.answer(id, q, a); },
    removeDrawing: (id) => paint({ drawings: drawings.filter((d) => d.id !== id) }), overlayHit: () => {},
  };
  const PANEL_API = new Set<Name>(['boot', 'instruct', 'stop', 'newSession', 'answerConfirmation', 'draft', 'toggleVoice', 'hidePanel', 'panelHit', 'dragPanel', 'openWorkspace', 'dismissAnswer']), OVERLAY_API = new Set<Name>(['removeDrawing', 'overlayHit']);
  ipcMain.handle('api', async (e, name: Name, args: unknown[]) => {
    const role = roles.get(e.sender.id); if (!Object.hasOwn(api, name) || !role || role === 'capture' || (role === 'panel' && !PANEL_API.has(name)) || (role === 'overlay' && !OVERLAY_API.has(name))) return { ok: false, error: 'Not allowed' };
    if (name === 'overlayHit') { BrowserWindow.fromWebContents(e.sender)?.setIgnoreMouseEvents(args[0] !== true, { forward: true }); return { ok: true }; }
    try { return { ok: true, value: await (api[name] as (...a: unknown[]) => unknown)(...args) }; } catch (err) { return { ok: false, error: (err as Error).message }; }
  });

  // ---- start
  nativeTheme.themeSource = store.settings.theme; await helper.start(); await captureReady; layoutOverlays(); refreshReady();
  screen.on('display-added', layoutOverlays); screen.on('display-removed', layoutOverlays); screen.on('display-metrics-changed', layoutOverlays);
  if (!registerShortcut(store.settings.shortcut)) push({ error: `${store.settings.shortcut.replace('Control', 'Ctrl')} is already used by another app. Pick another shortcut in Settings.` });
  tray = new Tray(nativeImage.createFromPath(asset('icon.png')).resize({ width: 16, height: 16 })); tray.setToolTip('Slipstream'); tray.on('click', togglePanel);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Slipstream', click: showPanel }, { label: 'Workspace', click: () => openWorkspace('work') }, { label: 'Settings', click: () => openWorkspace('settings') }, { type: 'separator' }, { label: 'Stop', click: () => void stopAll('Stopped') }, { type: 'separator' }, { label: 'Quit', click: () => app.quit() }]));
  if (app.isPackaged) app.setUserTasks([{ program: process.execPath, arguments: '--settings', iconPath: process.execPath, iconIndex: 0, title: 'Settings', description: 'Slipstream settings' }]);
  const route = (argv: string[]) => (argv.includes('--settings') ? openWorkspace('settings') : showPanel()); app.on('second-instance', (_e, argv) => route(argv));
  if (!store.settings.consent.screen || !store.settings.models.length) openWorkspace('settings:privacy'); else route(process.argv);
  app.on('window-all-closed', () => {}); app.on('before-quit', () => { quitting = true; void agent.stop('Slipstream closed'); craft.close(); helper.stop(); }); app.on('will-quit', () => globalShortcut.unregisterAll());
  if (TEST) (globalThis as any).slipstreamTest = { helper, live, agent, voice, store, showPanel, openWorkspace, paint, state, instruct, stopAll, rea, craft, engines, api };
}
