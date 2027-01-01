/**
 * The Ollama address must be this computer (Deep Audit #10): http only, a loopback address written as a literal, an
 * optional port, nothing else. User info, a query, a fragment or a path other than "/" or "/v1" is refused, and
 * "localhost" is turned into 127.0.0.1 so no name lookup (hosts file, DNS) decides where screens are sent.
 */
const LOOPBACK: Record<string, string> = { '127.0.0.1': '127.0.0.1', localhost: '127.0.0.1', '[::1]': '[::1]' };
export const DEFAULT_OLLAMA = 'http://127.0.0.1:11434';

/** The canonical origin (http://127.0.0.1:11434) of a local Ollama address, or null when it is not one. */
export function localOrigin(url: string): string | null {
  let u: URL; try { u = new URL(String(url).trim()); } catch { return null; }
  if (u.protocol !== 'http:' || u.username || u.password || u.search || u.hash || String(url).includes('@')) return null;
  const host = LOOPBACK[u.hostname.toLowerCase()]; if (!host) return null;
  if (!['', '/', '/v1', '/v1/'].includes(u.pathname)) return null;
  return `http://${host}${u.port ? `:${u.port}` : ''}`;
}
export const isLocalUrl = (url: string) => localOrigin(url) !== null;
