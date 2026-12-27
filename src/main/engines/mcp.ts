import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';

export interface McpTool { name: string; description: string; inputSchema: Record<string, any> }
export interface McpResult { ok: boolean; text: string; data: any; images: { mediaType: string; base64: string }[] }

/** A small Model Context Protocol client over stdio. */
export class McpClient extends EventEmitter {
  info: { name: string; version: string } | null = null; tools: McpTool[] = [];
  private child: ChildProcessWithoutNullStreams | null = null; private seq = 0; private stderr = '';
  private pending = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; timer: NodeJS.Timeout }>();
  constructor(private command: string, private args: string[], private opts: { env?: NodeJS.ProcessEnv; cwd?: string } = {}) { super(); }
  get alive() { return this.child !== null; }
  async connect() {
    const c = spawn(this.command, this.args, { windowsHide: true, env: this.opts.env ?? process.env, cwd: this.opts.cwd }); this.child = c;
    c.stdin.on('error', () => {}); c.stderr.on('data', (d) => { this.stderr = (this.stderr + d).slice(-4000); });
    const gone = (why: string) => { if (this.child !== c) return; this.child = null; for (const p of this.pending.values()) { clearTimeout(p.timer); p.no(new Error(why)); } this.pending.clear(); this.emit('closed'); };
    c.on('error', (e) => gone(e.message)); c.on('exit', (code) => gone(`The engine stopped (${code}). ${this.stderr.trim().split('\n').at(-1) ?? ''}`));
    createInterface({ input: c.stdout }).on('line', (l) => {
      let m: any; try { m = JSON.parse(l); } catch { return; }
      if (m.id !== undefined && m.method) { this.send({ jsonrpc: '2.0', id: m.id, ...(m.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Not supported' } }) }); return; }
      if (m.method) { this.emit('notification', m); return; }
      const p = this.pending.get(m.id); if (!p) return; this.pending.delete(m.id); clearTimeout(p.timer); m.error ? p.no(new Error(m.error.message)) : p.ok(m.result);
    });
    const r = await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'spidy-computer', version: '0.1.0' } }, 60_000);
    this.info = r.serverInfo; this.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    let cursor: string | undefined; do { const t = await this.rpc('tools/list', cursor ? { cursor } : {}, 60_000); this.tools.push(...t.tools); cursor = t.nextCursor; } while (cursor);
    return this;
  }
  private send(o: unknown) { this.child?.stdin.write(JSON.stringify(o) + '\n'); }
  private rpc(method: string, params: unknown, ms: number, signal?: AbortSignal): Promise<any> {
    if (!this.child) return Promise.reject(new Error('The engine is not running.')); const id = ++this.seq;
    return new Promise((ok, no) => {
      const drop = (e: Error) => { const p = this.pending.get(id); if (!p) return; this.pending.delete(id); clearTimeout(p.timer); this.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason: e.message } }); no(e); };
      this.pending.set(id, { ok, no, timer: setTimeout(() => drop(new Error(`${method} took too long.`)), ms) });
      signal?.addEventListener('abort', () => drop(new Error('Stopped.')), { once: true }); this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  async call(name: string, args: Record<string, unknown>, ms = 180_000, signal?: AbortSignal): Promise<McpResult> {
    const r = await this.rpc('tools/call', { name, arguments: args }, ms, signal); const text = (r.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
    let data = r.structuredContent; if (data === undefined) try { data = JSON.parse(text); } catch { data = null; }
    return { ok: !r.isError, text, data, images: (r.content ?? []).filter((c: any) => c.type === 'image').map((c: any) => ({ mediaType: c.mimeType, base64: c.data })) };
  }
  close() { const c = this.child; this.child = null; c?.stdin.end(); if (c) setTimeout(() => c.kill(), 2000).unref(); }
}
