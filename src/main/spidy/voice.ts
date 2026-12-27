import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { JsonlProcess } from './sidecar';

/**
 * Microphone use in SPIDY COMPUTER is the wake word only. There is no speech-to-text: Qwen3.5-2B takes no audio, and a
 * separate speech recogniser is not allowed. The wake word is a keyword spotter (a score per audio frame against a
 * threshold); it produces no text and never sends audio anywhere.
 */
export interface SpidyPaths { wakeRoot: string; sidecars: string }
export const venvPython = (root: string) => join(root, '.venv', 'Scripts', 'python.exe');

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
