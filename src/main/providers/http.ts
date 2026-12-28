import { ProviderError } from './types';

const redact = (s: string) => s.replace(/(sk-[\w-]{6})[\w-]+/g, '$1…').replace(/(AIza[\w-]{4})[\w-]+/g, '$1…').replace(/([?&]key=)[^&\s"]+/g, '$1…').replace(/(Bearer\s+)\S+/gi, '$1…');

export function statusError(status: number, body: string, retryAfter: string | null): ProviderError {
  let detail = body; try { const j = JSON.parse(body); const e = Array.isArray(j) ? j[0] : j; detail = e.error?.message ?? (typeof e.error === 'string' ? e.error : e.message) ?? body; } catch { /* plain text */ }
  detail = redact(String(detail)).slice(0, 400);
  const wait = retryAfter ? (Number.isFinite(+retryAfter) ? +retryAfter * 1000 : Math.max(0, Date.parse(retryAfter) - Date.now())) || 0 : 0;
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(body)) return new ProviderError('auth', `The provider rejected the API key. ${detail}`, 0, status);
  if (status === 401 || status === 403) return new ProviderError('auth', `The provider rejected the API key. ${detail}`, 0, status);
  if (status === 404) return new ProviderError('not_found', `The model or address was not found. ${detail}`, 0, status);
  if (status === 429) return new ProviderError('rate_limit', `Rate limit reached. ${detail}`, wait, status);
  if (status >= 500) return new ProviderError('server', `The provider had a problem (${status}). ${detail}`, wait, status);
  return new ProviderError('bad_request', `The provider refused the request (${status}). ${detail}`, 0, status);
}

/** fetch with a time limit for the first byte and a separate idle limit while streaming. */
export async function request(url: string, init: RequestInit & { signal?: AbortSignal }, firstByteMs = 60_000): Promise<{ res: Response; alive: () => void; end: () => void }> {
  const ctl = new AbortController(); let timedOut = false;
  const stop = () => ctl.abort(); init.signal?.addEventListener('abort', stop, { once: true }); if (init.signal?.aborted) stop();
  let timer = setTimeout(() => { timedOut = true; ctl.abort(); }, firstByteMs);
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; ctl.abort(); }, 45_000); };
  const end = () => { clearTimeout(timer); init.signal?.removeEventListener('abort', stop); };
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) { const body = await res.text().catch(() => ''); end(); throw statusError(res.status, body, res.headers.get('retry-after')); }
    alive(); return { res, alive, end };
  } catch (e) { end(); throw mapError(e, timedOut, init.signal, url); }
}
export function mapError(e: unknown, timedOut: boolean, signal?: AbortSignal, url?: string): Error {
  if (e instanceof ProviderError) return e;
  if (signal?.aborted) return new ProviderError('cancelled', 'Cancelled.');
  if (timedOut || (e as Error)?.name === 'AbortError') return new ProviderError('timeout', 'The provider took too long to answer.');
  const cause = (e as { cause?: { code?: string } })?.cause?.code;
  // fetch refuses some ports outright (9, 1, 6000, … "bad port"): no connection is tried, so retrying cannot help.
  if ((e as { cause?: { message?: string } })?.cause?.message === 'bad port') { let o = 'that address'; try { if (url) o = new URL(url).origin; } catch { /* not a URL */ } return new ProviderError('network', `Could not reach ${o}: web requests may not use that port. Ollama's own port is 11434.`); }
  let at = ''; try { if (url) at = new URL(url).origin; } catch { /* not a URL */ }
  return new ProviderError('network', cause === 'ECONNREFUSED' ? `Nothing is listening at ${at || 'that address'}.` : `Could not reach ${at || 'the provider'}${cause ? ` (${cause})` : ''}.`);
}

export async function* lines(r: { res: Response; alive: () => void; end: () => void }, signal?: AbortSignal): AsyncGenerator<string> {
  const dec = new TextDecoder(); let buf = '';
  try {
    for await (const chunk of r.res.body as unknown as AsyncIterable<Uint8Array>) {
      r.alive(); buf += dec.decode(chunk, { stream: true });
      let i; while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); }
    }
    if (buf.trim()) yield buf;
  } catch (e) { throw mapError(e, !signal?.aborted && (e as Error).name === 'AbortError', signal); } finally { r.end(); }
}
export async function* sse(r: Parameters<typeof lines>[0], signal?: AbortSignal): AsyncGenerator<any> {
  for await (const l of lines(r, signal)) {
    if (!l.startsWith('data:')) continue; const d = l.slice(5).trim(); if (!d) continue; if (d === '[DONE]') return;
    let j: any; try { j = JSON.parse(d); } catch { continue; }
    if (j.error) throw statusError(Number(j.error.code) || 500, JSON.stringify(j), null);
    yield j;
  }
}
export const parseArgs = (s: string): Record<string, unknown> => { const v = JSON.parse(s || '{}'); if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('Tool arguments were not an object'); return v; };
