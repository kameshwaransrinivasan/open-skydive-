/**
 * Gemini Live API transport (BidiGenerateContent over WebSocket). Used only by the Live evaluation (live-eval.ts),
 * never by SPIDY's planner or speech recognition: planning keeps using generateContent with sampled screen pictures,
 * so every command still passes the local safety gate. Nothing here is stored. The key travels in a header, never in the URL.
 */
export const liveUrl = (base: string) => {
  const u = new URL(base || 'https://generativelanguage.googleapis.com/v1beta'), version = u.pathname.split('/').filter(Boolean)[0] || 'v1beta';
  return `${u.protocol === 'http:' ? 'ws' : 'wss'}://${u.host}/ws/google.ai.generativelanguage.${version}.GenerativeService.BidiGenerateContent`;
};

/** Live Interactions API WebSocket (documented: wss://generativelanguage.googleapis.com/v1beta/interactions/live). The full-duplex model is served only here. */
export const interactionsUrl = (base: string) => {
  const u = new URL(base || 'https://generativelanguage.googleapis.com/v1beta'), version = u.pathname.split('/').filter(Boolean)[0] || 'v1beta';
  return `${u.protocol === 'http:' ? 'ws' : 'wss'}://${u.host}/${version}/interactions/live`;
};

export type Msg = Record<string, any>;
/** One Live WebSocket. Each message is stamped with its arrival time (`at`, ms) so latency is measured on arrival, not when read. */
export class Session {
  private ws: WebSocket; private queue: Msg[] = []; private waiters: ((m: Msg | null) => void)[] = []; closed: string | null = null; closeCode = 0;
  constructor(url: string, key: string, private secret = key) {
    // Node's WebSocket (undici) accepts headers; browsers would not, and this runs in the main process only.
    this.ws = new (WebSocket as any)(url, { headers: { 'x-goog-api-key': key } }); this.ws.binaryType = 'arraybuffer';
    this.ws.onmessage = (e) => { let m: Msg; try { m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data as ArrayBuffer)); } catch { return; } m.at = Date.now(); const w = this.waiters.shift(); if (w) w(m); else this.queue.push(m); };
    this.ws.onclose = (e) => { this.closeCode = e.code; this.closed = clean(e.reason ? `${e.reason} (${e.code})` : `closed (${e.code})`, this.secret); for (const w of this.waiters.splice(0)) w(null); };
    this.ws.onerror = () => { this.closed ??= 'connection failed'; };
  }
  opened(ms: number) { return new Promise<void>((ok, no) => { if (this.ws.readyState === 1) return ok(); const t = setTimeout(() => no(new Error('Timed out connecting to the Live API.')), ms); this.ws.addEventListener('open', () => { clearTimeout(t); ok(); }); this.ws.addEventListener('close', () => { clearTimeout(t); no(new Error(this.closed ?? 'closed')); }); }); }
  get open() { return this.ws.readyState === 1 && !this.closed; }
  send(m: Msg) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  next(ms: number): Promise<Msg | null> { const q = this.queue.shift(); if (q) return Promise.resolve(q); if (this.closed) return Promise.resolve(null); return new Promise((ok) => { const t = setTimeout(() => { this.waiters = this.waiters.filter((w) => w !== f); ok(null); }, ms); const f = (m: Msg | null) => { clearTimeout(t); ok(m); }; this.waiters.push(f); }); }
  close() { try { this.ws.close(1000); } catch { /* already closed */ } }
}

/** Removes the key (and anything shaped like a Google key) from text that may be shown or saved. */
export const clean = (m: string, key: string) => (key ? m.split(key).join('•••') : m).replace(/AIza[0-9A-Za-z_-]{20,}/g, '•••');
