import { randomBytes, timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';

/** Windows tools by full path, so another program named whoami or icacls earlier on PATH is never run. */
const system32 = (exe: string) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', exe);

export interface BridgeHandlers { instruct(text: string): unknown; stop(): unknown; status(): unknown; show(): unknown }
/** What the bridge needs from the native helper, which owns the pipe (Node cannot give a named pipe an explicit DACL). */
export interface LinkPort {
  call<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  on(event: string, f: (m: any) => void): unknown;
  off?(event: string, f: (m: any) => void): unknown;
}
export interface LinkFile { pipe: string; token: string; pid: number; started: string }

export const LINK_FILE = 'spidy-link.json';
const OLD_TOKEN_FILE = 'spidy-link.token';

/**
 * The link the main SPIDY assistant uses to ask SPIDY COMPUTER for desktop work.
 *
 * Deep Audit F5 hardening:
 * - the pipe is created by the native helper with a protected DACL for this Windows user's SID only, as the first
 *   instance (a squatted name makes start fail), local clients only, at most 4 clients, 64 KB lines, idle timeout;
 * - its name is random for every session (`spidy-computer-` + 128 random bits), never the old fixed name;
 * - the token is new for every session and kept only in memory and in `spidy-link.json`, whose inherited permissions
 *   are removed so only this user can read it; the file is deleted when the link stops;
 * - every request is still checked against the token in constant time, and runs through the same agent, safety gate,
 *   confirmations, Stop and takeover as the person's own words, so the link adds no power of its own.
 *
 * Protocol: one JSON object per line. {"token","id","method":"status"|"instruct"|"stop"|"show","params":{"text"}}
 * Reply: {"id","ok":true,"result"} or {"id","ok":false,"error"}.
 */
export class SpidyBridge {
  private token: Buffer | null = null; private name = ''; private wanted = false; private listening = false;
  requests = 0; refused = 0;
  constructor(private dir: string, private h: BridgeHandlers, private port: LinkPort, private opts: { idleMs?: number; protect?: (file: string) => void } = {}) {
    port.on('link', (m) => { if (typeof m?.line === 'string' && typeof m.conn === 'number') void this.handle(m.conn, m.line); });
    // A restarted helper has no pipe: open a new one (new name, new token) if the link is wanted.
    port.on('ready', () => { if (this.wanted) { this.listening = false; void this.start().catch(() => {}); } });
  }
  get linkFile() { return join(this.dir, LINK_FILE); }
  /** Kept for the Settings page, which shows where the token lives. */
  get tokenFile() { return this.linkFile; }
  info() { return { running: this.listening, pipe: this.name ? `\\\\.\\pipe\\${this.name}` : '', tokenFile: this.linkFile, requests: this.requests, refused: this.refused }; }
  private ok(t: unknown) { if (!this.token) return false; const b = Buffer.from(String(t ?? '')); return b.length === this.token.length && timingSafeEqual(b, this.token); }
  private async handle(conn: number, line: string) {
    let id: unknown = null, reply: string;
    try {
      const m = JSON.parse(line); id = m.id ?? null;
      if (!this.ok(m.token)) { this.refused++; throw new Error('Not authorised'); }
      this.requests++; let result: unknown;
      switch (m.method) {
        case 'status': result = await this.h.status(); break;
        case 'instruct': { const t = String(m.params?.text ?? '').trim().slice(0, 4000); if (!t) throw new Error('Empty instruction'); await this.h.instruct(t); result = 'accepted'; break; }
        case 'stop': await this.h.stop(); result = 'stopped'; break;
        case 'show': await this.h.show(); result = 'shown'; break;
        default: throw new Error(`Unknown method ${String(m.method)}`);
      }
      reply = JSON.stringify({ id, ok: true, result });
    } catch (e) { reply = JSON.stringify({ id, ok: false, error: (e as Error).message }); }
    await this.port.call('link.send', { conn, line: reply }).catch(() => {});
  }
  async start(): Promise<void> {
    this.wanted = true;
    if (this.listening) return;
    // The fixed-name token of older versions is useless now; remove it so nothing keeps trusting it.
    rmSync(join(this.dir, OLD_TOKEN_FILE), { force: true });
    const name = `spidy-computer-${randomBytes(16).toString('hex')}`, token = randomBytes(32).toString('hex');
    try { await this.port.call('link.start', { name, idleMs: this.opts.idleMs ?? 30_000 }); }
    catch (e) { throw new Error(`The SPIDY link could not start: ${(e as Error).message}`); }
    const file: LinkFile = { pipe: `\\\\.\\pipe\\${name}`, token, pid: process.pid, started: new Date().toISOString() };
    try { writeSecretFile(this.linkFile, JSON.stringify(file), this.opts.protect); }
    catch (e) { await this.port.call('link.stop').catch(() => {}); throw new Error(`The SPIDY link could not protect its token file: ${(e as Error).message}`); }
    this.name = name; this.token = Buffer.from(token); this.listening = true;
  }
  async stop(): Promise<void> {
    this.wanted = false; const was = this.listening; this.listening = false; this.token = null;
    rmSync(this.linkFile, { force: true });
    if (was) await this.port.call('link.stop').catch(() => {});
  }
}

let sid: string | null = null;
/** This Windows user's SID (S-1-5-21-...), read once from whoami. */
export function currentSid(): string {
  if (sid) return sid;
  const out = execFileSync(system32('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const m = /"(S-1-[\d-]+)"/.exec(out); if (!m) throw new Error('Could not read this Windows user\'s SID.');
  return (sid = m[1]);
}
/** Removes inherited permissions and grants only this user (by SID) full control. Throws if Windows refuses. */
export function protectFile(file: string): void {
  if (process.platform !== 'win32') return;
  execFileSync(system32('icacls.exe'), [file, '/inheritance:r', '/grant:r', `*${currentSid()}:F`], { stdio: 'ignore', windowsHide: true });
}
/** Writes a secret file and locks it to this user. Deep Audit F5.2: Node's mode 0o600 sets no Windows ACL. */
export function writeSecretFile(file: string, text: string, protect: (file: string) => void = protectFile): void {
  rmSync(file, { force: true });
  writeFileSync(file, '', { mode: 0o600 });
  try { protect(file); } catch (e) { rmSync(file, { force: true }); throw e; } // never leave an unprotected file behind
  writeFileSync(file, text);
}
/** Reads the running link's pipe and token (for SPIDY Brain or any local process of this user). */
export function readLink(dir: string): LinkFile | null {
  const f = join(dir, LINK_FILE); if (!existsSync(f)) return null;
  try { const v = JSON.parse(readFileSync(f, 'utf8')); return typeof v?.pipe === 'string' && typeof v?.token === 'string' ? v : null; } catch { return null; }
}

/** A client, for SPIDY Brain (or any trusted local process of the same user) and for tests. */
export function bridgeCall(token: string, method: string, params: Record<string, unknown> = {}, pipe: string): Promise<any> {
  return new Promise((ok, no) => {
    const c = connect(pipe); let buf = ''; const id = randomBytes(8).toString('hex');
    c.setEncoding('utf8'); c.on('error', no); c.on('connect', () => c.write(`${JSON.stringify({ token, id, method, params })}\n`));
    c.on('data', (d: string) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) { const r = JSON.parse(buf.slice(0, i)); c.end(); r.ok ? ok(r.result) : no(new Error(r.error)); } });
  });
}
