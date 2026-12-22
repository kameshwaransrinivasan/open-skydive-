import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';

export class HelperError extends Error { constructor(public code: string, message: string) { super(message); } }

/** Client for native/Helper.cs. Tracks the control epoch so an action planned before a stop can never run after it. */
export class Helper extends EventEmitter {
  epoch = 1;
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
        if (typeof m.epoch === 'number') this.epoch = Math.max(this.epoch, m.epoch);
        if (m.event) { if (m.event === 'ready') resolve({ hooks: m.hooks }); this.emit(m.event, m); return; }
        const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id);
        if (m.ok) p.resolve(m.result); else p.reject(new HelperError(m.error.code, m.error.message));
      });
    });
  }

  call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const child = this.child; if (!child) return Promise.reject(new HelperError('helper_exit', 'The desktop helper is not running.'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); child.stdin.write(JSON.stringify({ id, method, params }) + '\n'); });
  }
  notify(method: string, params: Record<string, unknown>) { this.child?.stdin.write(JSON.stringify({ method, params }) + '\n'); }

  act<T = any>(kind: string, epoch: number, params: Record<string, unknown> = {}): Promise<T> { return this.call('act.' + kind, { ...params, epoch }); }
  async cancel(reason: string): Promise<number> { const r = await this.call<{ epoch: number }>('cancel', { reason }); this.epoch = Math.max(this.epoch, r.epoch); return this.epoch; }
  stop() { this.closing = true; this.child?.stdin.end(); const c = this.child; setTimeout(() => c?.kill(), 1500).unref(); }
}
