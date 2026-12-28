import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { assertQwen, coordSpace, createAdapter, isLocalUrl, isQwen35_2b, ProviderError, QWEN_TAG, withRetry, type ChatChunk, type ChatRequest } from '../../src/main/providers';
import { mapError, statusError } from '../../src/main/providers/http';
import { modelError } from '../../src/main/agent/orchestrator';
import type { ModelConfig } from '../../src/shared/types';

// A local server speaking Ollama's documented wire format over real HTTP. It does not prove that a real Ollama accepts us.
let close: (() => void) | null = null;
afterEach(() => close?.());
type Reply = { status?: number; lines?: object[]; body?: string; gap?: number };
async function serve(reply: (n: number) => Reply) {
  let n = 0; const hits: string[] = [];
  const s = createServer((q, r) => {
    q.resume(); q.on('end', async () => {
      hits.push(q.url!);
      if (q.url === '/api/show') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"capabilities":["completion","vision"]}'); }
      const a = reply(++n); r.writeHead(a.status ?? 200, { 'content-type': 'application/x-ndjson' }); if (a.body) return r.end(a.body);
      for (const l of a.lines ?? []) { r.write(`${JSON.stringify(l)}\n`); if (a.gap) await new Promise((x) => setTimeout(x, a.gap)); }
      r.end();
    });
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  close = () => { s.closeAllConnections(); s.close(); };
  return { hits, chats: () => hits.filter((h) => h === '/api/chat').length, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}` };
}
const cfg = (baseUrl?: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: QWEN_TAG, ...(baseUrl ? { baseUrl } : {}), hasKey: false, coords: 'auto', ...over });
const req: ChatRequest = { system: 'sys', messages: [{ role: 'user', text: 'hi' }] };
const all = async (g: AsyncGenerator<ChatChunk>) => { const o: ChatChunk[] = []; for await (const c of g) o.push(c); return o; };
const text = (c: ChatChunk[]) => c.map((x) => (x.type === 'text' ? x.text : '')).join('');

test('Qwen3.5-2B tags only: qwen3.5:2b and its quantizations; every other model is refused', () => {
  for (const m of ['qwen3.5:2b', 'qwen3.5:2b-q4_K_M', 'qwen3.5:2b-q8_0', 'QWEN3.5:2B-Q4_K_M']) expect(isQwen35_2b(m), m).toBe(true);
  for (const m of ['qwen3-vl:2b', 'qwen3-vl:2b-instruct', 'qwen3.5:4b', 'qwen3.5:27b', 'qwen3.5:2b-cloud:latest', 'qwen2.5vl:3b', 'gemini-2.5-flash', 'llama3.2', 'qwen3.5', 'qwen3.5:2bx']) {
    expect(isQwen35_2b(m), m).toBe(false); expect(() => createAdapter(cfg(undefined, { model: m })), m).toThrow(/is not Qwen3\.5-2B/);
  }
});
test('Ollama is the only provider; every other kind is refused', () => {
  for (const k of ['gemini', 'lmstudio', 'openai', 'anthropic', 'openrouter', 'compatible', 'deepseek']) expect(() => createAdapter(cfg(undefined, { kind: k as never })), k).toThrow(/runs only Qwen3\.5-2B through Ollama/);
});
test('the Ollama address must be on this computer, over plain local http', () => {
  for (const u of ['http://127.0.0.1:11434', 'http://localhost:11434', 'http://[::1]:11434']) { expect(isLocalUrl(u), u).toBe(true); expect(() => assertQwen(cfg(u)), u).not.toThrow(); }
  for (const u of ['http://192.168.1.9:11434', 'https://ollama.com', 'http://127.0.0.1.example.com:11434', 'https://127.0.0.1:11434', 'ftp://127.0.0.1', 'http://10.0.0.2:11434', 'not a url']) {
    expect(isLocalUrl(u), u).toBe(false); expect(() => createAdapter(cfg(u)), u).toThrow(/must be on this computer/);
  }
  expect(() => createAdapter(cfg())).not.toThrow(); // no address: Ollama's default on this computer
});
test('coordinates default to the 0-1000 grid; an explicit choice wins', () => {
  expect(coordSpace(cfg())).toBe('norm1000'); expect(coordSpace(cfg(undefined, { coords: 'pixels' }))).toBe('pixels');
});
test('retries a busy server before output', async () => {
  const s = await serve((n) => (n === 1 ? { status: 503, body: '{"error":"server busy"}' } : { lines: [{ message: { content: 'ok' } }, { done: true }] })), why: string[] = [];
  expect(text(await all(withRetry(createAdapter(cfg(s.url)), req, (w) => why.push(w))))).toBe('ok'); expect(why).toHaveLength(1); expect(s.chats()).toBe(2);
});
test('never retries once a command was emitted, because it could run twice', async () => {
  const s = await serve(() => ({ lines: [{ message: { content: 'click #1\n' } }, { error: 'overloaded' }] }));
  await expect(all(withRetry(createAdapter(cfg(s.url)), req))).rejects.toMatchObject({ code: 'server' }); expect(s.chats()).toBe(1);
});
test('never retries a refused request', async () => {
  const s = await serve(() => ({ status: 400, body: '{"error":"invalid request"}' }));
  await expect(all(withRetry(createAdapter(cfg(s.url)), req))).rejects.toMatchObject({ code: 'bad_request' }); expect(s.chats()).toBe(1);
});
test('cancelling closes the stream', async () => {
  const s = await serve(() => ({ lines: Array(50).fill({ message: { content: 'x\n' } }), gap: 20 })), c = new AbortController(); let n = 0;
  await expect((async () => { for await (const _ of createAdapter(cfg(s.url)).stream({ ...req, signal: c.signal })) if (++n === 3) c.abort(); })()).rejects.toMatchObject({ code: 'cancelled' });
  expect(n).toBeLessThan(8);
});
test('a server that is not running is a network error; secrets are redacted from error text', async () => {
  await expect(all(createAdapter(cfg('http://127.0.0.1:9')).stream(req))).rejects.toMatchObject({ code: 'network' });
  expect(statusError(400, '{"error":{"message":"key sk-abcdef1234567890 bad"}}', null).message).not.toContain('1234567890');
});
test('errors name the model and its local address, and say what to do', () => {
  const refused = mapError(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), false, undefined, 'http://127.0.0.1:11520/api/chat') as ProviderError;
  expect(refused.message).toBe('Nothing is listening at http://127.0.0.1:11520.');
  const m = cfg('http://127.0.0.1:11520');
  expect(modelError(m, refused)).toBe('The local model server is not running. Qwen3.5-2B (Ollama at http://127.0.0.1:11520): Nothing is listening at http://127.0.0.1:11520. Start Ollama, then try again.');
  expect(modelError(cfg(), new ProviderError('not_found', 'The model or address was not found. model not found'))).toBe(`Qwen3.5-2B (Ollama at http://127.0.0.1:11434): The model or address was not found. model not found Download ${QWEN_TAG} in Settings › Model.`);
});
// Ollama runs "-cloud" tags on ollama.com, not on this computer: they must be refused.
test('a cloud tag is refused even though it starts with qwen3.5:2b', () => {
  expect(isQwen35_2b('qwen3.5:2b-cloud')).toBe(false);
});
