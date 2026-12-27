import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { JsonlProcess } from './sidecar';

export interface SpidyPaths { sttRoot: string; wakeRoot: string; sidecars: string }
export const venvPython = (root: string) => join(root, '.venv', 'Scripts', 'python.exe');

export interface Transcript { id: number; raw: string; normalized: string; normalization?: unknown; requiresConfirmation?: boolean; words?: { w: string; s: number; e: number }[]; audioS: number; inferMs: number; noiseMs?: number; noise?: boolean }
export interface Partial { id: number; raw: string; normalized: string; stable: string; stableNormalized: string; audioS: number; inferMs: number }

/**
 * SPIDY speech: Parakeet Tamil Kili INT8 + SPIDY Tanglish Normalizer, from C:\SPIDY-STT, in a Python sidecar that owns
 * the WASAPI microphone. Emits: ready, listening(device), level(0..1), speaking, partial(Partial), final(Transcript), stopped, error(msg).
 * The model stays loaded between sessions (loading costs ~3–4 s and ~1 GB); the microphone opens only while listening.
 */
export class SpidyStt extends EventEmitter {
  private proc: JsonlProcess; private ready: Promise<void> | null = null; listening = false; muted = false; info: { loadMs?: number; rssMb?: number; device?: string } = {};
  constructor(paths: SpidyPaths, threads = 4) {
    super();
    this.proc = new JsonlProcess('SPIDY STT', venvPython(paths.sttRoot), ['-u', join(paths.sidecars, 'spidy_stt_service.py')], { SPIDY_STT_ROOT: paths.sttRoot, SPIDY_STT_THREADS: String(threads) }, paths.sttRoot);
    this.proc.on('event', (e: any) => {
      switch (e.type) {
        case 'ready': this.info.loadMs = e.load_ms; this.info.rssMb = e.rss_mb; this.emit('ready', e); break;
        case 'listening': this.listening = true; this.info.device = e.device; this.emit('listening', e.device); break;
        case 'stopped': this.listening = false; this.emit('stopped'); break;
        case 'level': this.emit('level', e.value); break;
        case 'speaking': this.emit('speaking', e.id); break;
        case 'partial': this.emit('partial', { id: e.id, raw: e.raw, normalized: e.normalized, stable: e.stable, stableNormalized: e.stable_normalized, audioS: e.audio_s, inferMs: e.infer_ms } satisfies Partial); break;
        case 'final': this.emit('final', { id: e.id, raw: e.raw, normalized: e.normalized, normalization: e.normalization, requiresConfirmation: e.requires_confirmation, words: e.words, audioS: e.audio_s, inferMs: e.infer_ms, noiseMs: e.noise_ms, noise: e.noise } satisfies Transcript); break;
        case 'error': this.emit('error', String(e.message)); if (e.fatal) this.ready = null; break;
        case 'stats': this.info.rssMb = e.rss_mb; break;
      }
    });
    this.proc.on('exit', () => { const was = this.listening; this.listening = false; this.ready = null; if (was) this.emit('error', 'The speech engine stopped.'); this.emit('stopped'); });
  }
  get alive() { return this.proc.alive; }
  /** Starts the sidecar and waits for the model. */
  load(): Promise<void> {
    return (this.ready ??= (async () => { this.proc.start(); await this.proc.wait((e) => e.type === 'ready' || (e.type === 'error' && e.fatal), 120_000).then((e) => { if (e.type === 'error') throw new Error(e.message); }); })().catch((e) => { this.ready = null; void this.proc.stop(); throw e; }));
  }
  async start(device: string, noise: boolean) { await this.load(); const w = this.proc.wait((e) => e.type === 'listening' || e.type === 'error', 15_000); this.proc.send({ op: 'start', device, noise }); const e = await w; if (e.type === 'error') throw new Error(`The microphone could not be opened: ${e.message}`); if (this.muted) this.proc.send({ op: 'mute', on: true }); }
  async stop() { if (!this.proc.alive || !this.listening) { this.listening = false; return; } const w = this.proc.wait((e) => e.type === 'stopped', 5000).catch(() => {}); this.proc.send({ op: 'stop' }); await w; this.listening = false; this.emit('level', 0); }
  mute(on: boolean) { this.muted = on; if (this.proc.alive) this.proc.send({ op: 'mute', on }); }
  noise(on: boolean) { if (this.proc.alive) this.proc.send({ op: 'noise', on }); }
  async devices(): Promise<{ index: number; name: string; api: string }[]> { await this.load(); const w = this.proc.wait((e) => e.type === 'devices', 10_000); this.proc.send({ op: 'devices' }); return (await w).list; }
  /** Transcribes a recording through exactly the same path as live speech. Used by tests; nothing is stored. */
  async file(path: string, noise = false): Promise<Transcript> { await this.load(); const w = new Promise<Transcript>((ok, no) => { const f = (t: Transcript) => { if (t.id === -1) { this.off('final', f); ok(t); } }; this.on('final', f); setTimeout(() => { this.off('final', f); no(new Error('No transcript in 120 s')); }, 120_000); }); this.proc.send({ op: 'file', path, noise }); return w; }
  /** Plays a recording through the live path (VAD, partials, final) at real-time speed instead of the device. Tests only. */
  async replay(path: string, noise = false) { await this.load(); const w = this.proc.wait((e) => e.type === 'replay_done', 300_000); this.proc.send({ op: 'replay', path, noise }); await w; this.listening = false; }
  async stats(): Promise<number> { await this.load(); const w = this.proc.wait((e) => e.type === 'stats', 5000); this.proc.send({ op: 'stats' }); return (await w).rss_mb; }
  async close() { await this.proc.stop(); this.ready = null; }
}

export type WakeState = 'OFF' | 'STARTING' | 'INITIALIZING' | 'MODEL_READY' | 'LISTENING' | 'WAKE_DETECTED' | 'COOLDOWN' | 'REARMING' | 'PAUSED' | 'STOPPED' | 'ERROR';
export interface WakeEvent { score: number; timestamp: number; model: number; event_id?: string; threshold?: number }

/**
 * The existing SPIDY-WakeWord engine (C:\SPIDY-WakeWord), unchanged, through its WakeWordService adapter.
 * Phrases are fixed by that project's config validator to "Spidy" and "Hey Spidy". A wake is never authentication.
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
  private set(s: WakeState) { if (s !== this.state) { this.state = s; this.emit('state', s); } if (s === 'LISTENING') this.restarts = 0; }
  start() { this.wanted = true; if (this.proc.alive) { this.proc.send({ op: 'resume' }); return; } this.set('STARTING'); this.proc.start(); }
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
