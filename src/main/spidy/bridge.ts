import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';

export const PIPE = '\\\\.\\pipe\\spidy-computer';
export interface BridgeHandlers { instruct(text: string): unknown; stop(): unknown; status(): unknown; show(): unknown }

/**
 * The link the main SPIDY assistant uses to ask SPIDY COMPUTER for desktop work (Example 9 of the brief).
 *
 * Local only: a Windows named pipe, never a network port. Every request carries a token that SPIDY COMPUTER writes to
 * its own data folder (readable by this Windows user only); requests without it are refused. Requests run through the
 * very same agent, safety gate, confirmations, Stop and takeover as the person's own words, so the link adds no power
 * of its own. It is not SPIDY's owner authentication: protected data and apps still need SPIDY's voice check and PIN.
 *
 * Protocol: one JSON object per line. {"token","id","method":"status"|"instruct"|"stop"|"show","params":{"text"}}
 * Reply: {"id","ok":true,"result"} or {"id","ok":false,"error"}.
 */
export class SpidyBridge {
  private server: Server | null = null; private token: Buffer; requests = 0; refused = 0;
  constructor(private dir: string, private h: BridgeHandlers, private pipe = PIPE) {
    const f = join(dir, 'spidy-link.token'); if (!existsSync(f)) writeFileSync(f, randomBytes(32).toString('hex'), { mode: 0o600 });
    this.token = Buffer.from(readFileSync(f, 'utf8').trim());
  }
  get tokenFile() { return join(this.dir, 'spidy-link.token'); }
  info() { return { running: !!this.server?.listening, pipe: this.pipe, tokenFile: this.tokenFile, requests: this.requests, refused: this.refused }; }
  private ok(t: unknown) { const b = Buffer.from(String(t ?? '')); return b.length === this.token.length && timingSafeEqual(b, this.token); }
  private async handle(sock: Socket, line: string) {
    let id: unknown = null;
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
      sock.write(`${JSON.stringify({ id, ok: true, result })}\n`);
    } catch (e) { sock.write(`${JSON.stringify({ id, ok: false, error: (e as Error).message })}\n`); }
  }
  start(): Promise<void> {
    if (this.server) return Promise.resolve();
    return new Promise((ok, no) => {
      const s = createServer((sock) => { let buf = ''; sock.setEncoding('utf8'); sock.on('error', () => {}); sock.on('data', (d: string) => { buf += d; if (buf.length > 64_000) { sock.destroy(); return; } let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) void this.handle(sock, l); } }); });
      s.once('error', (e) => { this.server = null; no(new Error(`The SPIDY link could not start: ${e.message}`)); });
      s.listen(this.pipe, () => { this.server = s; ok(); });
    });
  }
  stop(): Promise<void> { const s = this.server; this.server = null; return s ? new Promise((ok) => s.close(() => ok())) : Promise.resolve(); }
}

/** A client, for SPIDY Brain (or any trusted local process) and for tests. */
export function bridgeCall(token: string, method: string, params: Record<string, unknown> = {}, pipe = PIPE): Promise<any> {
  return new Promise((ok, no) => {
    const c = connect(pipe); let buf = ''; const id = Math.random().toString(36).slice(2);
    c.setEncoding('utf8'); c.on('error', no); c.on('connect', () => c.write(`${JSON.stringify({ token, id, method, params })}\n`));
    c.on('data', (d: string) => { buf += d; const i = buf.indexOf('\n'); if (i >= 0) { const r = JSON.parse(buf.slice(0, i)); c.end(); r.ok ? ok(r.result) : no(new Error(r.error)); } });
  });
}
