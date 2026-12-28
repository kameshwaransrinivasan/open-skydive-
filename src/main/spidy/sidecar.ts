import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { setPriority } from 'node:os';

/**
 * A long-running helper process that speaks JSON Lines: commands on stdin, events on stdout, logs on stderr.
 * Emits 'event' (object), 'exit' (code), 'log' (line). Non-JSON stdout lines are logs, never events.
 */
export class JsonlProcess extends EventEmitter {
  private child: ChildProcessWithoutNullStreams | null = null; private buf = ''; private tail: string[] = [];
  /** OS scheduling priority for the process (os.constants.priority), set right after it starts. */
  priority?: number;
  get pid() { return this.child?.pid; }
  constructor(readonly name: string, private exe: string, private args: string[], private env: Record<string, string> = {}, private cwd?: string) { super(); }
  get alive() { return !!this.child && this.child.exitCode === null && !this.child.killed; }
  get lastLog() { return this.tail.join('\n'); }
  start() {
    if (this.alive) return; if (!existsSync(this.exe)) throw new Error(`${this.name}: ${this.exe} was not found.`);
    const c = spawn(this.exe, this.args, { cwd: this.cwd, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8', ...this.env } });
    this.child = c; this.buf = '';
    if (this.priority !== undefined && c.pid) try { setPriority(c.pid, this.priority); } catch { /* not allowed: it still runs */ }
    c.stdout.setEncoding('utf8'); c.stdout.on('data', (d: string) => { this.buf += d; let i; while ((i = this.buf.indexOf('\n')) >= 0) { const l = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (!l) continue; let j: unknown; try { j = JSON.parse(l); } catch { this.note(l); continue; } this.emit('event', j); } });
    c.stderr.setEncoding('utf8'); c.stderr.on('data', (d: string) => { for (const l of d.split(/\r?\n/)) if (l.trim()) this.note(l); });
    c.on('error', (e) => { this.note(String(e)); this.emit('exit', -1); });
    c.on('exit', (code) => { if (this.child === c) this.child = null; this.emit('exit', code ?? -1); });
  }
  private note(l: string) { this.tail.push(l.slice(0, 400)); if (this.tail.length > 30) this.tail.shift(); this.emit('log', l); }
  send(cmd: Record<string, unknown>) { if (!this.alive) throw new Error(`${this.name} is not running.`); this.child!.stdin.write(`${JSON.stringify(cmd)}\n`); }
  async stop(ms = 3000) {
    const c = this.child; if (!c) return; try { c.stdin.write('{"op":"shutdown"}\n'); c.stdin.end(); } catch { /* already gone */ }
    await new Promise<void>((ok) => { const t = setTimeout(() => { try { c.kill(); } catch { /* gone */ } ok(); }, ms); c.once('exit', () => { clearTimeout(t); ok(); }); });
    this.child = null;
  }
  /** Resolves with the first event matching `test`, or rejects after `ms`. */
  wait<T = any>(test: (e: any) => boolean, ms: number): Promise<T> {
    return new Promise((ok, no) => { const f = (e: any) => { if (test(e)) { done(); ok(e); } }, x = () => { done(); no(new Error(`${this.name} stopped. ${this.lastLog.slice(-300)}`)); }, t = setTimeout(() => { done(); no(new Error(`${this.name} did not answer in ${Math.round(ms / 1000)} s.`)); }, ms); const done = () => { clearTimeout(t); this.off('event', f); this.off('exit', x); }; this.on('event', f); this.once('exit', x); });
  }
}
