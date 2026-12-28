import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';
import { JsonlProcess } from './sidecar';

export interface SpidyPaths { sttRoot?: string; wakeRoot: string; sidecars: string }
export const venvPython = (root: string) => join(root, '.venv', 'Scripts', 'python.exe');
/**
 * The STT engine workspace (owner's, read-only): the clone of github.com/kameshwaransrinivasan/STT at C:\SPIDY-STT, with
 * its own venv. The older Google Drive copy (same model weights) remains a selectable alternative.
 */
export const DEFAULT_STT_ROOT = 'C:\\SPIDY-STT';
export const ALT_STT_ROOT = 'G:\\My Drive\\SPIDY-STT';
export const STT_ROOTS = [DEFAULT_STT_ROOT, ALT_STT_ROOT] as const;
/** Kili's own virtual environment inside the engine workspace. */
export const sttPython = (root: string) => join(root, 'third_party', 'parakeet-tamil-kili', '.venv', 'Scripts', 'python.exe');

// ---------------------------------------------------------------------------------------------------------------- STT
// Event protocol of sidecars/spidy_stt_service.py. Every event carries t: the sidecar's monotonic clock in ms.
export interface SttWord { w: string; start: number; end: number }
/**
 * Listening mode. command: partials, commits and a final for every utterance. wake: the same VAD-gated path (the model
 * runs only while someone speaks), partials only for the first seconds of an utterance, then the final. There is no
 * wake-word engine: the app spots "Spidy" / "Hey Spidy" in wake-mode TRANSCRIPTS; the words after it are in the same utterance.
 */
export type SttListen = 'command' | 'wake';
/** listen: the listening mode when the event was emitted (absent from sidecars older than wake mode). */
interface Base { t: number; source?: 'microphone' | 'file' | 'replay'; listen?: SttListen }
/** Softmax probability of each token the greedy TDT decoder chose, from its own joint logits. Uncalibrated: rank, do not threshold blindly. */
export interface SttConfidence { mean: number; min: number; tokens: number; kind: 'greedy-token-softmax' }
/** Words counted by writing system. A SCRIPT estimate, not language identification (romanized Tamil counts as latin). */
export interface SttScript { tamil: number; latin: number; other: number; tamilShare: number; label: 'tamil' | 'latin' | 'mixed' | 'none'; basis: 'word-script-estimate' }
export interface SttFeatures { pause?: boolean; health?: boolean; cancel?: boolean; modes?: SttListen[]; confidence?: string; script?: string }
export interface SttReady extends Base { type: 'ready'; loadMs: number; threads: number; model: string; rssMb: number; mode: 'chunked-rolling-window'; config: Record<string, number>; features?: SttFeatures }
export interface SttSpeaking extends Base { type: 'speaking'; utt: number }
/** committed and tentative are raw Parakeet text; normalized = normalizer(committed + ' ' + tentative). */
export interface SttPartial extends Base { type: 'partial'; utt: number; seq: number; committed: string; tentative: string; normalized: string; at: number }
/** Only words that were not committed before. Committed words never change within the live path. */
export interface SttCommit extends Base { type: 'commit'; utt: number; seq: number; words: SttWord[]; raw: string; normalized: string }
/** The authoritative final disagrees with words already committed (before = committed, after = final, same time span). */
export interface SttRevision extends Base { type: 'revision'; utt: number; before: string; after: string }
/** mode is the decode kind. confidence is null for rolling/too-short finals or when no token was emitted. */
export interface SttFinal extends Base { type: 'final'; utt: number; raw: string; normalized: string; corrections: unknown[]; requiresConfirmation: boolean; words: SttWord[]; audioMs: number; decodeMs: number; at: number; mode: 'full' | 'rolling' | 'too-short'; confidence?: SttConfidence | null; script?: SttScript }
export interface SttTiming extends Base { type: 'timing'; utt: number; seq: number; stepMs: number; encodeMs: number; audioMs: number; lagMs: number; last?: boolean }
export interface SttDevice { index: number; name: string; api: string }
/** Runtime health of the sidecar. droppedBlocks: 50 ms microphone blocks dropped this session because inference fell behind. */
export interface SttHealth { loaded: boolean; listening: boolean; listen: SttListen; paused: boolean; muted: boolean; device: string | null; index: number | null; rssMb: number; lastError: { message: string; stage?: string; t: number } | null; queueDepth: number; queueMax: number; droppedBlocks: number; droppedTotal: number; busy: 'file' | 'decode' | 'replay' | null; utterance: number | null; uptimeMs: number; listeningMs: number; cpuS?: number }
export type SttEvent = SttReady | SttSpeaking | SttPartial | SttCommit | SttRevision | SttFinal | SttTiming
  | (Base & { type: 'listening'; device: string; index: number; rate: number }) | (Base & { type: 'level'; value: number })
  | (Base & { type: 'stopped' }) | (Base & { type: 'muted'; on: boolean }) | (Base & { type: 'devices'; list: SttDevice[] })
  | (Base & { type: 'paused'; on: boolean; discard: boolean }) | (Base & { type: 'mode' }) | (Base & { type: 'discarded'; utt: number; audioMs: number })
  | (Base & { type: 'health' } & SttHealth) | (Base & { type: 'cancelled'; op: 'file' | 'decode' | 'replay' | null; path: string | null })
  | (Base & { type: 'replay_done'; path: string; paths: number; blocks: number; dropped: number; queueMax: number; cancelled: boolean })
  | (Base & { type: 'file_done'; path: string; failed?: boolean; cancelled?: boolean }) | (Base & { type: 'decoded'; path: string; raw: string; decodeMs: number; confidence?: SttConfidence | null; script?: SttScript })
  | (Base & { type: 'stats'; rssMb: number }) | (Base & { type: 'error'; message: string; stage?: string; fatal?: boolean; op?: string });

/** Anything that behaves like JsonlProcess (tests pass a fake). */
export interface JsonlLike extends EventEmitter { readonly alive: boolean; readonly lastLog: string; start(): void; send(cmd: Record<string, unknown>): void; stop(ms?: number): Promise<void>; wait<T = any>(test: (e: any) => boolean, ms: number): Promise<T> }

export interface SttOptions { root?: string; sidecars: string; threads?: number; endMs?: number; env?: Record<string, string>; proc?: JsonlLike; maxRestarts?: number }

export interface SttStartOptions { device?: string; endMs?: number; mode?: SttListen }

/**
 * SPIDY speech: Parakeet Tamil Kili INT8 + SPIDY Tanglish Normalizer from the owner's SPIDY-STT workspace (read-only),
 * in a Python sidecar that owns the WASAPI microphone. Recognition is chunked rolling-window inference (not native
 * streaming): partial (committed + tentative), commit (new committed words), revision, final, timing.
 *
 * Emits each protocol event under its own type name ('partial', 'commit', 'final', ...) and also as 'event'.
 * The model stays loaded between sessions; the microphone is open only between start() and stop().
 * Also: wake/command listening modes (setListenMode), pause()/resume(), health(), cancel() of a file()/decode(), and per
 * final a token confidence (uncalibrated) and a script estimate (not language ID). See docs/STT_INTEGRATION_REPORT.md.
 * If the sidecar crashes it is restarted (at most maxRestarts times, default 3; then 'error' with fatal).
 */
export class SpidyStt extends EventEmitter {
  readonly root: string; private proc: JsonlLike; private ready: Promise<SttReady> | null = null; private wantListen: SttStartOptions | null = null;
  private restarts = 0; private maxRestarts: number; private closing = false;
  listening = false; muted = false; paused: false | { discard: boolean } = false; listenMode: SttListen = 'command';
  info: { loadMs?: number; rssMb?: number; device?: string; threads?: number; features?: SttFeatures } = {};
  constructor(opts: SttOptions) {
    super();
    this.root = opts.root ?? DEFAULT_STT_ROOT; this.maxRestarts = opts.maxRestarts ?? 3;
    const env: Record<string, string> = { SPIDY_STT_ROOT: this.root, SPIDY_STT_THREADS: String(Math.min(4, Math.max(1, opts.threads ?? 4))), ...(opts.endMs ? { SPIDY_STT_END_MS: String(opts.endMs) } : {}), ...opts.env };
    this.proc = opts.proc ?? new JsonlProcess('SPIDY STT', sttPython(this.root), ['-u', join(opts.sidecars, 'spidy_stt_service.py')], env, this.root);
    // Measured: with Qwen and the screen observer busy at once, STT lag doubled (p50 384 → 665 ms, p95 547 → 1125 ms;
    // docs/FINAL_PERFORMANCE_REPORT.md). The person's voice comes first, so the recognizer gets the CPU before them.
    if (this.proc instanceof JsonlProcess) this.proc.priority = constants.priority.PRIORITY_ABOVE_NORMAL;
    this.proc.on('event', (e: SttEvent) => this.onEvent(e));
    this.proc.on('exit', (code: number) => this.onExit(code));
  }
  /** Whether the engine's Python environment is on this computer. */
  get engineFound() { return existsSync(sttPython(this.root)); }
  get alive() { return this.proc.alive; }
  get log() { return this.proc.lastLog; }

  private onEvent(e: SttEvent) {
    if (!e || typeof e !== 'object' || typeof (e as any).type !== 'string') return;
    switch (e.type) {
      case 'ready': this.info = { ...this.info, loadMs: e.loadMs, rssMb: e.rssMb, threads: e.threads, features: e.features }; this.restarts = 0; break;
      case 'listening': this.listening = true; this.info.device = e.device; if (e.listen) this.listenMode = e.listen; break;
      case 'mode': if (e.listen) this.listenMode = e.listen; break;
      case 'health': this.info.rssMb = e.rssMb; break;
      case 'stopped': this.listening = false; break;
      case 'stats': this.info.rssMb = e.rssMb; break;
      case 'error': if (e.fatal) this.ready = null; break;
    }
    this.emit('event', e); this.fire(e);
  }
  /** 'error' has special meaning on an EventEmitter (it throws without a listener), so it is only fired when heard. */
  private fire(e: SttEvent) { if (e.type !== 'error' || this.listenerCount('error') > 0) this.emit(e.type, e); }
  private onExit(code: number) {
    const was = this.listening; this.listening = false; this.ready = null;
    if (this.closing) return;
    this.fire({ type: 'stopped', t: -1 });
    if (!was && !this.wantListen) return; // idle exit (for example after a fatal load error): nothing to restore
    if (this.restarts >= this.maxRestarts) { this.wantListen = null; this.fire({ type: 'error', t: -1, message: `The speech engine stopped (exit ${code}) and was restarted ${this.maxRestarts} times; it is off now.`, fatal: true }); return; }
    this.restarts++; const again = this.wantListen;
    this.fire({ type: 'error', t: -1, message: `The speech engine stopped (exit ${code}); restarting (${this.restarts}/${this.maxRestarts}).` });
    setTimeout(() => { if (again && this.wantListen === again && !this.closing) void this.start(again).catch((err) => this.fire({ type: 'error', t: -1, message: String((err as Error).message ?? err) })); }, 500 * this.restarts);
  }

  /** Starts the sidecar and waits for the model (about 4–8 s). */
  load(): Promise<SttReady> {
    return (this.ready ??= (async () => {
      this.proc.start();
      const e = await this.proc.wait<SttEvent>((x) => x.type === 'ready' || (x.type === 'error' && x.fatal), 180_000);
      if (e.type === 'error') throw new Error(e.message);
      return e as SttReady;
    })().catch((err) => { this.ready = null; void this.proc.stop(); throw err; }));
  }
  /**
   * Opens the microphone (device: a WASAPI name fragment or index; default the Realtek array). mode 'wake' listens for
   * the wake phrase (see SttListen). The sidecar owns at most one microphone stream: start() while listening reopens
   * it, and setListenMode() switches modes without reopening it.
   */
  async start(opts: SttStartOptions = {}) {
    this.wantListen = opts; await this.load();
    const w = this.proc.wait<SttEvent>((e) => e.type === 'listening' || (e.type === 'error' && (e as any).op === 'start'), 15_000);
    this.proc.send({ op: 'start', device: opts.device ?? '', ...(opts.endMs ? { endMs: opts.endMs } : {}), ...(opts.mode ? { mode: opts.mode } : {}) });
    const e = await w; if (e.type === 'error') { this.wantListen = null; throw new Error(`The microphone could not be opened: ${e.message}`); }
    if (!e.listen) this.listenMode = opts.mode ?? 'command';
    if (this.muted) this.proc.send({ op: 'mute', on: true });
    if (this.paused) this.proc.send({ op: 'pause', discard: this.paused.discard });
  }
  /** Switches between wake and command listening in place: the microphone stays open and an utterance in progress continues. */
  async setListenMode(mode: SttListen) {
    if (this.wantListen) this.wantListen = { ...this.wantListen, mode };
    this.listenMode = mode; if (!this.proc.alive) return;
    const w = this.proc.wait<SttEvent>((e) => e.type === 'mode' || (e.type === 'error' && (e as any).op === 'mode'), 5000);
    this.proc.send({ op: 'mode', mode }); const e = await w; if (e.type === 'error') throw new Error(e.message);
  }
  /**
   * Pause: microphone audio is dropped before the VAD (nothing is recognised) while the stream stays open, so resume()
   * is instant. An utterance in progress gets its final, or with discard it is dropped ('discarded' event). Kept across restarts.
   */
  async pause(opts: { discard?: boolean } = {}) {
    this.paused = { discard: !!opts.discard }; if (!this.proc.alive) return;
    const w = this.proc.wait((e) => e.type === 'paused' && e.on === true, 5000); this.proc.send({ op: 'pause', discard: !!opts.discard }); await w;
  }
  async resume() {
    this.paused = false; if (!this.proc.alive) return;
    const w = this.proc.wait((e) => e.type === 'paused' && e.on === false, 5000); this.proc.send({ op: 'resume' }); await w;
  }
  /** Runtime health; answered while listening or while a recording is processed. Does not start the sidecar. */
  async health(): Promise<SttHealth | null> {
    if (!this.proc.alive || !this.ready) return null;
    const w = this.proc.wait<SttHealth & { type: 'health' }>((e) => e.type === 'health', 10_000); this.proc.send({ op: 'health' });
    const { type: _t, t: _tt, ...h } = (await w) as SttHealth & { type: string; t: number }; return h;
  }
  /** Stops the file()/decode() in flight; resolves with what was cancelled (null: nothing was running). That call rejects with 'cancelled'. */
  async cancel(): Promise<'file' | 'decode' | 'replay' | null> {
    if (!this.proc.alive) return null;
    const w = this.proc.wait<{ op: 'file' | 'decode' | null }>((e) => e.type === 'cancelled', 10_000); this.proc.send({ op: 'cancel' }); return (await w).op;
  }
  /** Closes the microphone. An utterance in progress still gets its final. */
  async stop() {
    this.wantListen = null;
    if (!this.proc.alive || !this.listening) { this.listening = false; return; }
    const w = this.proc.wait((e) => e.type === 'stopped', 8000).catch(() => {}); this.proc.send({ op: 'stop' }); await w; this.listening = false;
  }
  /** Mute: the sidecar hears silence (the stream stays open so unmuting is instant). */
  mute(on: boolean) { this.muted = on; if (this.proc.alive) this.proc.send({ op: 'mute', on }); }
  async devices(): Promise<SttDevice[]> { await this.load(); const w = this.proc.wait((e) => e.type === 'devices', 10_000); this.proc.send({ op: 'devices' }); return (await w).list; }
  /**
   * Test harness: runs a recording through exactly the live path (VAD, rolling windows, final) and resolves with
   * every event it produced, in order. realtime paces the audio like a microphone so latencies are real. Nothing is stored.
   */
  async file(path: string, opts: { realtime?: boolean; timeoutMs?: number; mode?: SttListen } = {}): Promise<SttEvent[]> {
    await this.load(); const events: SttEvent[] = []; let done = false;
    const f = (e: SttEvent) => { if (done || e.type === 'level') return; events.push(e); if (e.type === 'file_done' && e.path === path) done = true; };
    this.on('event', f);
    try {
      const w = this.proc.wait<SttEvent>((e) => (e.type === 'file_done' && e.path === path) || (e.type === 'error' && (e as any).op === 'file'), opts.timeoutMs ?? 300_000);
      this.proc.send({ op: 'file', path, realtime: !!opts.realtime, ...(opts.mode ? { mode: opts.mode } : {}) });
      const end = await w; if (end.type === 'error') throw new Error(end.message);
      if (end.type === 'file_done' && end.cancelled) throw new Error('cancelled');
      return events;
    } finally { this.off('event', f); }
  }
  /**
   * Test harness for the live path without a microphone: the recordings are joined in memory (gapMs of silence between
   * them) and pushed at speed x real time into the same bounded queue and worker the microphone uses, so pause(), mute(),
   * setListenMode(), health() (queue depth, dropped blocks, RSS, CPU) behave as when listening. Events carry
   * source 'replay'. Resolves with every event except 'level' (counted in levels) and the replay_done summary. Nothing is stored.
   */
  async replay(paths: string[], opts: { speed?: number; gapMs?: number; mode?: SttListen; endMs?: number; timeoutMs?: number } = {}): Promise<{ events: SttEvent[]; levels: number; done: Extract<SttEvent, { type: 'replay_done' }> }> {
    await this.load(); const events: SttEvent[] = []; let levels = 0, done = false; const label = `replay:${Date.now()}`;
    const f = (e: SttEvent) => { if (done) return; if (e.type === 'level') { levels++; return; } events.push(e); if (e.type === 'replay_done' && e.path === label) done = true; };
    this.on('event', f);
    try {
      const w = this.proc.wait<SttEvent>((e) => (e.type === 'replay_done' && e.path === label) || (e.type === 'error' && (e as any).op === 'replay' && (e as any).stage === 'command'), opts.timeoutMs ?? 3_600_000);
      this.proc.send({ op: 'replay', label, paths, speed: opts.speed ?? 1, gapMs: opts.gapMs ?? 1000, ...(opts.mode ? { mode: opts.mode } : {}), ...(opts.endMs ? { endMs: opts.endMs } : {}) });
      const end = await w; if (end.type === 'error') throw new Error(end.message);
      if (end.type === 'replay_done' && end.cancelled) throw new Error('cancelled');
      return { events, levels, done: end as Extract<SttEvent, { type: 'replay_done' }> };
    } finally { this.off('event', f); }
  }
  /** One offline decode of a whole recording (tests compare finals with it). Rejects with 'cancelled' after cancel(). */
  async decode(path: string): Promise<{ raw: string; decodeMs: number; confidence?: SttConfidence | null; script?: SttScript }> {
    await this.load();
    const w = this.proc.wait((e) => (e.type === 'decoded' && e.path === path) || (e.type === 'cancelled' && e.op === 'decode') || (e.type === 'error' && e.op === 'decode'), 120_000);
    this.proc.send({ op: 'decode', path }); const e = await w;
    if (e.type === 'error') throw new Error(e.message); if (e.type === 'cancelled') throw new Error('cancelled'); return e;
  }
  async stats(): Promise<number> { await this.load(); const w = this.proc.wait((e) => e.type === 'stats', 5000); this.proc.send({ op: 'stats' }); return (await w).rssMb; }
  async close() { this.closing = true; this.wantListen = null; await this.proc.stop(); this.ready = null; this.listening = false; this.closing = false; }
}

// ------------------------------------------------------------------------------------------------- voice shortcut
/**
 * Global shortcut that starts or ends a spoken command session without the mouse. Ctrl+Alt+Space: not used by Windows 11,
 * Chrome, Edge or Office defaults, and different from SPIDY's own panel (Ctrl+Shift+Space) and stop (Ctrl+Alt+Backspace)
 * shortcuts. (Ctrl+Shift+V was rejected: it is "paste as plain text" in Chrome, Edge, Word and many other apps, and a global
 * shortcut would take it from all of them.)
 */
export const DEFAULT_VOICE_SHORTCUT = 'Control+Alt+Space';
const MOD_ORDER = ['Control', 'Alt', 'Shift', 'Super'];
const MOD_ALIAS: Record<string, string> = { control: 'Control', ctrl: 'Control', commandorcontrol: 'Control', cmdorctrl: 'Control', alt: 'Alt', option: 'Alt', altgr: 'Alt', shift: 'Shift', super: 'Super', meta: 'Super', win: 'Super', cmd: 'Super', command: 'Super' };
/** An Electron accelerator in one canonical form ("ctrl+alt+space" -> "Control+Alt+Space"), so equal shortcuts compare equal. */
export function canonicalShortcut(accel: string): string {
  const parts = accel.split('+').map((x) => x.trim()).filter(Boolean); const mods = new Set<string>(); let key = '';
  for (const p of parts) { const m = MOD_ALIAS[p.toLowerCase()]; if (m) mods.add(m); else key = p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1).toLowerCase(); }
  return [...MOD_ORDER.filter((m) => mods.has(m)), key].filter(Boolean).join('+');
}
/** Shortcuts Windows, Chrome/Edge or Office already use; registering one globally would take it away from every app. */
export const TAKEN_SHORTCUTS = ['Control+Shift+V', 'Control+Alt+V', 'Control+Shift+T', 'Control+Shift+N', 'Control+Shift+W', 'Control+Shift+Q', 'Control+Shift+B', 'Control+Shift+I', 'Control+Shift+J', 'Control+Shift+M', 'Control+Shift+O', 'Control+Shift+Delete', 'Control+Shift+Escape', 'Control+Alt+Delete', 'Control+Space', 'Control+Shift+Tab', 'Alt+Space', 'Alt+Tab', 'Alt+F4', 'Super+H', 'Super+V', 'Super+Space', 'Super+Period', 'Super+L', 'Super+D', 'Super+Alt+H', 'Super+Alt+K']
  .map(canonicalShortcut);
/**
 * Why `accel` cannot be the voice shortcut, or null when it can. `own` are SPIDY's other shortcuts (panel, stop).
 * A shortcut must have a modifier and a key, must not be a Windows/browser default, and must not repeat SPIDY's own.
 */
export function voiceShortcutProblem(accel: string, own: string[] = []): string | null {
  const c = canonicalShortcut(accel), parts = c.split('+'), key = parts.at(-1) ?? '';
  if (!key || MOD_ORDER.includes(key) || parts.length < 2) return 'A shortcut needs at least one of Ctrl, Alt, Shift or Win and one other key.';
  if (parts.length === 2 && parts[0] === 'Shift') return 'Shift with one key types a character; add Ctrl or Alt.';
  if (own.map(canonicalShortcut).includes(c)) return 'SPIDY already uses that shortcut for something else.';
  if (TAKEN_SHORTCUTS.includes(c)) return 'Windows or your browser already uses that shortcut.';
  return null;
}
/**
 * What the voice shortcut does now. Not listening, or only waiting for "Hey Spidy": start a command session ('start').
 * A wake session is open: end it and go back to waiting for the wake phrase ('end-session'). Listening on the mic button:
 * stop ('stop'). Muted: nothing would be heard, so say so ('muted') instead of pretending to listen.
 */
export type VoiceToggle = 'start' | 'stop' | 'end-session' | 'muted';
export function voiceToggleAction(s: { listening: boolean; mode: 'push' | 'wake'; sessionOpen: boolean; muted: boolean }): VoiceToggle {
  if (s.muted) return 'muted';
  if (!s.listening) return 'start';
  if (s.mode === 'wake') return s.sessionOpen ? 'end-session' : 'start';
  return 'stop';
}

// ---------------------------------------------------------------------------------------------------------- wake word
export type WakeState = 'OFF' | 'STARTING' | 'INITIALIZING' | 'MODEL_READY' | 'LISTENING' | 'WAKE_DETECTED' | 'COOLDOWN' | 'REARMING' | 'PAUSED' | 'STOPPED' | 'ERROR';
export interface WakeEvent { score: number; timestamp: number; model: number; event_id?: string; threshold?: number }

/**
 * The existing SPIDY-WakeWord engine (C:\SPIDY-WakeWord), unchanged, through its WakeWordService adapter.
 * Phrases are fixed by that project's config validator to "Spidy" and "Hey Spidy". A wake is never authentication.
 * The engine is not on this computer at present; start() then reports that honestly (state ERROR, no fake wakes).
 * Emits: state(WakeState), wake(WakeEvent), error(msg).
 */
export class SpidyWakeWord extends EventEmitter {
  private proc: JsonlProcess; private env: Record<string, string>; state: WakeState = 'OFF'; phrases: string[] = []; wakes = 0; lastScore = 0; private wanted = false; private restarts = 0;
  constructor(paths: SpidyPaths) {
    super();
    this.env = { SPIDY_WAKEWORD_ROOT: paths.wakeRoot };
    this.proc = new JsonlProcess('SPIDY WakeWord', venvPython(paths.wakeRoot), ['-u', join(paths.sidecars, 'spidy_wakeword_host.py')], this.env, paths.wakeRoot);
    this.proc.on('event', (e: any) => {
      if (e.type === 'hello') this.phrases = e.phrases;
      else if (e.type === 'state') this.set(e.state as WakeState);
      else if (e.type === 'wake') { this.wakes++; this.lastScore = e.score; this.emit('wake', e as WakeEvent); }
      else if (e.type === 'error') { this.emit('error', String(e.message)); if (e.fatal) this.set('ERROR'); }
    });
    this.proc.on('exit', () => { this.set(this.wanted ? 'ERROR' : 'OFF'); if (this.wanted && this.restarts++ < 3) setTimeout(() => { if (this.wanted) this.start(); }, 2000 * this.restarts); });
  }
  /** Whether the wake-word engine (its Python environment) is on this computer. */
  get engineFound() { return existsSync(venvPython(this.root)); }
  get root() { return this.env.SPIDY_WAKEWORD_ROOT; }
  private set(s: WakeState) { if (s !== this.state) { this.state = s; this.emit('state', s); } if (s === 'LISTENING') this.restarts = 0; }
  start() { this.wanted = true; if (this.proc.alive) { this.proc.send({ op: 'resume' }); return; } if (!this.engineFound) { this.set('ERROR'); this.emit('error', `the wake-word engine is not installed (${this.root} was not found)`); this.wanted = false; return; } this.set('STARTING'); this.proc.start(); }
  /** Microphone mute: the wake-word stream is closed too, so a muted microphone hears nothing at all. */
  pause() { if (this.proc.alive) this.proc.send({ op: 'pause' }); }
  resume() { if (this.proc.alive) this.proc.send({ op: 'resume' }); else if (this.wanted) this.start(); }
  async stop() { this.wanted = false; await this.proc.stop(); this.set('OFF'); }
  get log() { return this.proc.lastLog; }
  /** Scores a recording with the same engine and detector settings (tests; nothing is stored). */
  async score(path: string): Promise<{ peak: number; detections: number[]; threshold: number }> { if (!this.proc.alive) { this.proc.start(); await this.proc.wait((e) => e.type === 'hello', 30_000); } const w = this.proc.wait((e) => e.type === 'score' || e.type === 'error', 60_000); this.proc.send({ op: 'score', path }); const e = await w; if (e.type === 'error') throw new Error(e.message); return e; }
  /** Starts the host without opening the microphone (tests). */
  idle() { this.env.SPIDY_WAKEWORD_IDLE = '1'; }
}
