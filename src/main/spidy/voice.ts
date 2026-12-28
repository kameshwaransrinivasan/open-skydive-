import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { JsonlProcess } from './sidecar';

export interface SpidyPaths { sttRoot?: string; wakeRoot: string; sidecars: string }
export const venvPython = (root: string) => join(root, '.venv', 'Scripts', 'python.exe');
/** The STT engine workspace (owner's, read-only). It moved from C:\SPIDY-STT to Google Drive. */
export const DEFAULT_STT_ROOT = 'G:\\My Drive\\SPIDY-STT';
/** Kili's own virtual environment inside the engine workspace. */
export const sttPython = (root: string) => join(root, 'third_party', 'parakeet-tamil-kili', '.venv', 'Scripts', 'python.exe');

// ---------------------------------------------------------------------------------------------------------------- STT
// Event protocol of sidecars/spidy_stt_service.py. Every event carries t: the sidecar's monotonic clock in ms.
export interface SttWord { w: string; start: number; end: number }
interface Base { t: number; source?: 'microphone' | 'file' }
export interface SttReady extends Base { type: 'ready'; loadMs: number; threads: number; model: string; rssMb: number; mode: 'chunked-rolling-window'; config: Record<string, number> }
export interface SttSpeaking extends Base { type: 'speaking'; utt: number }
/** committed and tentative are raw Parakeet text; normalized = normalizer(committed + ' ' + tentative). */
export interface SttPartial extends Base { type: 'partial'; utt: number; seq: number; committed: string; tentative: string; normalized: string; at: number }
/** Only words that were not committed before. Committed words never change within the live path. */
export interface SttCommit extends Base { type: 'commit'; utt: number; seq: number; words: SttWord[]; raw: string; normalized: string }
/** The authoritative final disagrees with words already committed (before = committed, after = final, same time span). */
export interface SttRevision extends Base { type: 'revision'; utt: number; before: string; after: string }
export interface SttFinal extends Base { type: 'final'; utt: number; raw: string; normalized: string; corrections: unknown[]; requiresConfirmation: boolean; words: SttWord[]; audioMs: number; decodeMs: number; at: number; mode: 'full' | 'rolling' | 'too-short' }
export interface SttTiming extends Base { type: 'timing'; utt: number; seq: number; stepMs: number; encodeMs: number; audioMs: number; lagMs: number; last?: boolean }
export interface SttDevice { index: number; name: string; api: string }
export type SttEvent = SttReady | SttSpeaking | SttPartial | SttCommit | SttRevision | SttFinal | SttTiming
  | (Base & { type: 'listening'; device: string; index: number; rate: number }) | (Base & { type: 'level'; value: number })
  | (Base & { type: 'stopped' }) | (Base & { type: 'muted'; on: boolean }) | (Base & { type: 'devices'; list: SttDevice[] })
  | (Base & { type: 'file_done'; path: string; failed?: boolean }) | (Base & { type: 'decoded'; path: string; raw: string; decodeMs: number })
  | (Base & { type: 'stats'; rssMb: number }) | (Base & { type: 'error'; message: string; stage?: string; fatal?: boolean });

/** Anything that behaves like JsonlProcess (tests pass a fake). */
export interface JsonlLike extends EventEmitter { readonly alive: boolean; readonly lastLog: string; start(): void; send(cmd: Record<string, unknown>): void; stop(ms?: number): Promise<void>; wait<T = any>(test: (e: any) => boolean, ms: number): Promise<T> }

export interface SttOptions { root?: string; sidecars: string; threads?: number; endMs?: number; env?: Record<string, string>; proc?: JsonlLike; maxRestarts?: number }

/**
 * SPIDY speech: Parakeet Tamil Kili INT8 + SPIDY Tanglish Normalizer from the owner's SPIDY-STT workspace (read-only),
 * in a Python sidecar that owns the WASAPI microphone. Recognition is chunked rolling-window inference (not native
 * streaming): partial (committed + tentative), commit (new committed words), revision, final, timing.
 *
 * Emits each protocol event under its own type name ('partial', 'commit', 'final', ...) and also as 'event'.
 * The model stays loaded between sessions; the microphone is open only between start() and stop().
 * If the sidecar crashes it is restarted (at most maxRestarts times, default 3; then 'error' with fatal).
 */
export class SpidyStt extends EventEmitter {
  readonly root: string; private proc: JsonlLike; private ready: Promise<SttReady> | null = null; private wantListen: { device?: string } | null = null;
  private restarts = 0; private maxRestarts: number; private closing = false;
  listening = false; muted = false; info: { loadMs?: number; rssMb?: number; device?: string; threads?: number } = {};
  constructor(opts: SttOptions) {
    super();
    this.root = opts.root ?? DEFAULT_STT_ROOT; this.maxRestarts = opts.maxRestarts ?? 3;
    const env: Record<string, string> = { SPIDY_STT_ROOT: this.root, SPIDY_STT_THREADS: String(Math.min(4, Math.max(1, opts.threads ?? 4))), ...(opts.endMs ? { SPIDY_STT_END_MS: String(opts.endMs) } : {}), ...opts.env };
    this.proc = opts.proc ?? new JsonlProcess('SPIDY STT', sttPython(this.root), ['-u', join(opts.sidecars, 'spidy_stt_service.py')], env, this.root);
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
      case 'ready': this.info = { ...this.info, loadMs: e.loadMs, rssMb: e.rssMb, threads: e.threads }; this.restarts = 0; break;
      case 'listening': this.listening = true; this.info.device = e.device; break;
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
  /** Opens the microphone (device: a WASAPI name fragment or index; default the Realtek array). */
  async start(opts: { device?: string } = {}) {
    this.wantListen = opts; await this.load();
    const w = this.proc.wait<SttEvent>((e) => e.type === 'listening' || (e.type === 'error' && (e as any).op === 'start'), 15_000);
    this.proc.send({ op: 'start', device: opts.device ?? '' });
    const e = await w; if (e.type === 'error') { this.wantListen = null; throw new Error(`The microphone could not be opened: ${e.message}`); }
    if (this.muted) this.proc.send({ op: 'mute', on: true });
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
  async file(path: string, opts: { realtime?: boolean; timeoutMs?: number } = {}): Promise<SttEvent[]> {
    await this.load(); const events: SttEvent[] = []; let done = false;
    const f = (e: SttEvent) => { if (done || e.type === 'level') return; events.push(e); if (e.type === 'file_done' && e.path === path) done = true; };
    this.on('event', f);
    try {
      const w = this.proc.wait<SttEvent>((e) => (e.type === 'file_done' && e.path === path) || (e.type === 'error' && (e as any).op === 'file'), opts.timeoutMs ?? 300_000);
      this.proc.send({ op: 'file', path, realtime: !!opts.realtime });
      const end = await w; if (end.type === 'error') throw new Error(end.message);
      return events;
    } finally { this.off('event', f); }
  }
  /** One offline decode of a whole recording (tests compare finals with it). */
  async decode(path: string): Promise<{ raw: string; decodeMs: number }> { await this.load(); const w = this.proc.wait((e) => e.type === 'decoded' || (e.type === 'error' && e.op === 'decode'), 120_000); this.proc.send({ op: 'decode', path }); const e = await w; if (e.type === 'error') throw new Error(e.message); return e; }
  async stats(): Promise<number> { await this.load(); const w = this.proc.wait((e) => e.type === 'stats', 5000); this.proc.send({ op: 'stats' }); return (await w).rssMb; }
  async close() { this.closing = true; this.wantListen = null; await this.proc.stop(); this.ready = null; this.listening = false; this.closing = false; }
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
