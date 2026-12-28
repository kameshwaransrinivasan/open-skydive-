import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';

export class HelperError extends Error { constructor(public code: string, message: string) { super(message); } }

/** Stop-latency clock readings from the helper. All times are milliseconds on the helper's own monotonic clock; -1 means never. */
export interface HelperTiming {
  now: number;
  /** The last input event an action injected (key, button, move, wheel). Releases made while stopping are not counted here. */
  lastInjectAt: number;
  /** The last release made while stopping (a held key or button let go). */
  lastReleaseAt: number;
  /** When the last cancel took effect (Stop, Esc twice, takeover, new instruction, lost hooks). */
  cancelAt: number;
  cancelReason: string | null;
  injected: number; epoch: number; acting: boolean; hooks: boolean;
  /** Accessibility calls given up on since start (their thread left behind), and how many of those are still stuck now. */
  uiaAbandoned?: number; uiaStuck?: number;
  /** Snapshots whose element ids are still valid (up to 8 per lane). */
  uiaGenerations?: number;
  /** How often each read lane was restarted by the helper's watchdog. */
  laneRestarts?: Record<string, number>;
}
/** One monitor as the helper sees it: physical pixels (Per-Monitor-V2), effective DPI and rotation in degrees. */
export interface MonitorInfo { device: string; primary: boolean; rect: [number, number, number, number]; work: [number, number, number, number]; dpi: number; scale: number; rotation: number; hz: number }
/**
 * `lane: 'background'`: a low-priority read lane in the helper, for the observer's periodic UIA snapshots, so they never
 * delay a read the executor is waiting on (elementRect, focused). Ignored for actions.
 */
export interface CallOptions { lane?: 'reads' | 'background' }
export interface CancelResult { epoch: number; released: string[]; cancelAt: number; lastInjectAt: number; now: number }

/** Reads have their own time limits inside the helper; this is only a net under them, for a helper that stops answering. */
const READ_LIMIT_MS = 30_000;

/** Client for native/Helper.cs. Tracks the control epoch so an action planned before a stop can never run after it. */
export class Helper extends EventEmitter {
  epoch = 1;
  /** The reply to the most recent cancel, with its timing. */
  lastCancel: CancelResult | null = null;
  private child: ChildProcessWithoutNullStreams | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private closing = false;

  constructor(private exe: string, private env: Record<string, string> = {}) { super(); }

  start(): Promise<{ hooks: boolean }> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.exe, [], { windowsHide: true, env: { ...process.env, ...this.env } });
      this.child = child;
      child.on('error', reject);
      child.on('exit', (code) => {
        this.child = null;
        for (const p of this.pending.values()) p.reject(new HelperError('helper_exit', 'The desktop helper stopped.'));
        this.pending.clear();
        if (!this.closing) this.emit('lost', code);
      });
      child.stdin.on('error', () => {});
      createInterface({ input: child.stdout }).on('line', (line) => {
        let m: any; try { m = JSON.parse(line); } catch { return; }
        // A restarted helper counts epochs from its own start, so its ready event resets ours; otherwise every action would be refused.
        if (m.event === 'ready' && typeof m.epoch === 'number') this.epoch = m.epoch;
        else if (typeof m.epoch === 'number') this.epoch = Math.max(this.epoch, m.epoch);
        if (m.event) { if (m.event === 'ready') resolve({ hooks: m.hooks }); this.emit(m.event, m); return; }
        const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id);
        if (m.ok) p.resolve(m.result); else p.reject(new HelperError(m.error.code, m.error.message));
      });
    });
  }

  /**
   * One request. Actions (`act.*`) have no client time limit: they end when done, refused, or cancelled by epoch.
   * Anything else is given up after `limitMs` (default 30 s) with code `timeout`; its late reply, if any, is dropped.
   */
  call<T = any>(method: string, params: Record<string, unknown> = {}, limitMs = method.startsWith('act.') ? 0 : READ_LIMIT_MS, opts: CallOptions = {}): Promise<T> {
    const child = this.child; if (!child) return Promise.reject(new HelperError('helper_exit', 'The desktop helper is not running.'));
    // Actions always use the action lane; a background read is only a read.
    const lane = opts.lane === 'background' && !method.startsWith('act.') ? { lane: 'background' } : {};
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | null = null;
      const done = () => { if (timer) clearTimeout(timer); };
      this.pending.set(id, { resolve: (v) => { done(); resolve(v); }, reject: (e) => { done(); reject(e); } });
      if (limitMs > 0) timer = setTimeout(() => { if (this.pending.delete(id)) reject(new HelperError('timeout', `The desktop helper did not answer ${method} within ${Math.round(limitMs / 1000)} s.`)); }, limitMs);
      child.stdin.write(JSON.stringify({ id, method, params, ...lane }) + '\n');
    });
  }
  notify(method: string, params: Record<string, unknown>) { this.child?.stdin.write(JSON.stringify({ method, params }) + '\n'); }

  act<T = any>(kind: string, epoch: number, params: Record<string, unknown> = {}): Promise<T> { return this.call('act.' + kind, { ...params, epoch }); }
  /** Stops whatever runs now and voids everything planned before. Handled at once by the helper, never queued behind an action. */
  async cancel(reason: string): Promise<number> {
    const r = await this.call<CancelResult>('cancel', { reason }, 5000); this.lastCancel = r;
    this.epoch = Math.max(this.epoch, r.epoch); return this.epoch;
  }
  /** Stop-latency readings, answered at once (never queued). */
  /** Stop timing. Also brings the epoch up to date, in case an event carrying it was missed. */
  async timing(): Promise<HelperTiming> { const t = await this.call<HelperTiming>('timing', {}, 5000); this.epoch = Math.max(this.epoch, t.epoch); return t; }
  /**
   * Maps this process's `performance.now()` onto the helper clock: helper time ≈ local time + offset.
   * Uses the fastest of a few round trips; `rtt` bounds the error (± rtt / 2).
   */
  async clockOffset(samples = 5): Promise<{ offset: number; rtt: number }> {
    let best = { offset: 0, rtt: Infinity };
    for (let i = 0; i < samples; i++) {
      const a = performance.now(), t = await this.timing(), b = performance.now();
      if (b - a < best.rtt) best = { offset: t.now - (a + b) / 2, rtt: b - a };
    }
    return best;
  }
  monitors(): Promise<MonitorInfo[]> { return this.call<MonitorInfo[]>('monitors', {}, 5000); }
  stop() { this.closing = true; this.child?.stdin.end(); const c = this.child; setTimeout(() => c?.kill(), 1500).unref(); }
}
