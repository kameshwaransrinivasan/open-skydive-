import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { createAdapter, withRetry, type ChatChunk, type ChatRequest } from '../../src/main/providers';
import { statusError } from '../../src/main/providers/http';
import type { ModelConfig, ProviderKind } from '../../src/shared/types';

// These servers speak each provider's documented wire format over real HTTP. They do not prove that the live services accept us.
let close: (() => void) | null = null;
afterEach(() => close?.());
type Hit = { url: string; headers: IncomingMessage['headers']; body: any };
type Reply = { status?: number; headers?: Record<string, string>; chunks: string[]; gap?: number };
async function serve(reply: (h: Hit, n: number) => Reply) {
  const hits: Hit[] = [];
  const s = createServer((q, r) => {
    let b = ''; q.on('data', (d) => (b += d));
    q.on('end', async () => {
      const h = { url: q.url!, headers: q.headers, body: b ? JSON.parse(b) : null }; hits.push(h); const a = reply(h, hits.length);
      r.writeHead(a.status ?? 200, a.headers ?? { 'content-type': 'text/event-stream' });
      for (const c of a.chunks) { r.write(c); if (a.gap) await new Promise((x) => setTimeout(x, a.gap)); }
      r.end();
    });
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  close = () => { s.closeAllConnections(); s.close(); };
  return { hits, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}` };
}
const cfg = (kind: ProviderKind, baseUrl: string): ModelConfig => ({ id: 'x', label: 'x', kind, model: 'some-model', baseUrl, hasKey: true, coords: 'auto' });
const req: ChatRequest = { system: 'sys', messages: [{ role: 'user', text: 'hi', images: [{ mediaType: 'image/jpeg', base64: 'QUJD' }] }], tools: [{ name: 't', description: 'd', schema: { type: 'object', properties: { a: { type: 'string' } } } }] };
const all = async (g: AsyncGenerator<ChatChunk>) => { const o: ChatChunk[] = []; for await (const c of g) o.push(c); return o; };
const text = (c: ChatChunk[]) => c.map((x) => (x.type === 'text' ? x.text : '')).join('');
const d = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
const json = { 'content-type': 'application/json' };

test('LM Studio streaming, pictures, split tool calls and usage, with no key and no auth header', async () => {
  const body = d({ choices: [{ delta: { content: 'cli' } }] }) + d({ choices: [{ delta: { content: 'ck #1' } }] })
    + d({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 't', arguments: '{"a":' } }] } }] })
    + d({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"z"}' } }] }, finish_reason: 'tool_calls' }] })
    + d({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 6 } }) + 'data: [DONE]\n\n';
  const s = await serve(() => ({ chunks: body.match(/[\s\S]{1,17}/g)! }));
  const out = await all(createAdapter(cfg('lmstudio', `${s.url}/v1`), null).stream(req));
  expect(text(out)).toBe('click #1');
  expect(out.find((c) => c.type === 'call')).toMatchObject({ call: { name: 't', args: { a: 'z' } } });
  expect(out.find((c) => c.type === 'usage')).toMatchObject({ usage: { input: 5, output: 6, costUsd: 0 } });
  expect(s.hits[0].url).toBe('/v1/chat/completions'); expect(s.hits[0].headers.authorization).toBeUndefined();
  expect(s.hits[0].body.messages[1].content[0].image_url.url).toBe('data:image/jpeg;base64,QUJD');
});
test('LM Studio reports load state and vision from its own model list', async () => {
  const s = await serve((h) => ({ headers: json, chunks: [JSON.stringify(h.url === '/api/v0/models' ? { data: [{ id: 'some-model', type: 'vlm', state: 'loaded', quantization: 'Q4_K_M', capabilities: ['tool_use'] }] } : { data: [{ id: 'some-model' }] })] }));
  const a = createAdapter(cfg('lmstudio', `${s.url}/v1`), null) as any;
  expect(await a.listModels()).toEqual(['some-model']); expect(await a.capabilities()).toMatchObject({ images: true, tools: true }); expect(await a.loaded()).toEqual(['some-model']);
});
test('only Gemini, Ollama and LM Studio exist; every other provider is refused', () => {
  for (const k of ['openai', 'anthropic', 'openrouter', 'compatible', 'deepseek']) expect(() => createAdapter(cfg(k as ProviderKind, 'https://example.com'), 'k')).toThrow(/not a supported provider/);
  expect(() => createAdapter(cfg('lmstudio', 'http://192.168.1.9:1234/v1'), null)).toThrow(/this computer/);
});
test('Gemini streaming keeps the key out of the address', async () => {
  const s = await serve(() => ({ chunks: [d({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: 'hello' }] } }] }), d({ candidates: [{ content: { parts: [{ functionCall: { name: 't', args: { a: 'b' } } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 } })] }));
  const out = await all(createAdapter(cfg('gemini', s.url), 'AIzaSECRET').stream(req));
  expect(text(out)).toBe('hello'); expect(out.find((c) => c.type === 'call')).toMatchObject({ call: { name: 't' } });
  expect(s.hits[0].url).toBe('/models/some-model:streamGenerateContent?alt=sse');
  expect(s.hits[0].headers['x-goog-api-key']).toBe('AIzaSECRET'); expect(s.hits[0].body.contents[0].parts[0].inlineData.data).toBe('QUJD');
});
test('retries a rate limit before output', async () => {
  const s = await serve((_h, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '0' }, chunks: ['{"error":{"message":"slow down"}}'] } : { chunks: [d({ choices: [{ delta: { content: 'ok' } }] })] })), why: string[] = [];
  expect(text(await all(withRetry(createAdapter(cfg('lmstudio', `${s.url}/v1`), null), req, (w) => why.push(w))))).toBe('ok'); expect(why).toHaveLength(1);
});
test('never retries once a command was emitted, because it could run twice', async () => {
  const s = await serve(() => ({ chunks: [d({ choices: [{ delta: { content: 'click #1\n' } }] }), d({ error: { code: 503, message: 'overloaded' } })] }));
  await expect(all(withRetry(createAdapter(cfg('lmstudio', `${s.url}/v1`), null), req))).rejects.toMatchObject({ code: 'server' }); expect(s.hits).toHaveLength(1);
});
test('never retries a rejected key', async () => {
  const s = await serve(() => ({ status: 401, chunks: ['{"error":{"message":"bad key"}}'] }));
  await expect(all(withRetry(createAdapter(cfg('gemini', s.url), 'k'), req))).rejects.toMatchObject({ code: 'auth' }); expect(s.hits).toHaveLength(1);
});
test('cancelling closes the stream', async () => {
  const s = await serve(() => ({ chunks: Array(50).fill(d({ choices: [{ delta: { content: 'x' } }] })), gap: 20 })), c = new AbortController(); let n = 0;
  await expect((async () => { for await (const _ of createAdapter(cfg('lmstudio', `${s.url}/v1`), null).stream({ ...req, signal: c.signal })) if (++n === 3) c.abort(); })()).rejects.toMatchObject({ code: 'cancelled' });
  expect(n).toBeLessThan(8);
});
test('keys: required, redacted, and never sent unencrypted to another machine', async () => {
  expect(() => createAdapter(cfg('gemini', ''), null)).toThrow(/API key/);
  expect(() => createAdapter(cfg('gemini', 'http://192.168.1.9:8000/v1beta'), 'secret')).toThrow(/https/);
  expect(() => createAdapter(cfg('ollama', 'http://127.0.0.1:11434'), null)).not.toThrow();
  expect(statusError(400, '{"error":{"message":"key sk-abcdef1234567890 bad"}}', null).message).not.toContain('1234567890');
  await expect(all(createAdapter(cfg('lmstudio', 'http://127.0.0.1:9/v1'), null).stream(req))).rejects.toMatchObject({ code: 'network' });
});
test('Gemini model speed: least thinking per family, nothing for others', async () => {
  const { speedConfig } = await import('../../src/main/providers/gemini');
  expect(speedConfig('gemini-3-flash', 'fastest')).toEqual({ thinkingConfig: { thinkingLevel: 'low' } }); expect(speedConfig('gemini-2.5-flash', 'fastest')).toEqual({ thinkingConfig: { thinkingBudget: 0 } });
  expect(speedConfig('gemini-2.5-pro', 'fastest')).toEqual({ thinkingConfig: { thinkingBudget: 128 } }); expect(speedConfig('gemini-2.5-flash', 'default')).toEqual({}); expect(speedConfig('gemma-3', 'fastest')).toEqual({});
  const s = await serve(() => ({ chunks: [d({ candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1 } })] }));
  await all(createAdapter({ ...cfg('gemini', s.url), model: 'gemini-2.5-flash' }, 'AIzaK').stream({ ...req, speed: 'fastest', schema: { type: 'object', properties: { a: { type: 'string' } } } }));
  expect(s.hits[0].body.generationConfig).toMatchObject({ thinkingConfig: { thinkingBudget: 0 }, responseMimeType: 'application/json', responseSchema: { type: 'object' } });
});
test('errors say which model failed: provider and address for local servers, Google\'s own words for a bad Gemini key', async () => {
  const { modelError } = await import('../../src/main/agent/orchestrator'); const { mapError } = await import('../../src/main/providers/http'); const { ProviderError } = await import('../../src/main/providers');
  const refused = mapError(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), false, undefined, 'http://127.0.0.1:11520/api/chat') as InstanceType<typeof ProviderError>;
  expect(refused.message).toBe('Nothing is listening at http://127.0.0.1:11520.');
  expect(modelError({ id: 'a', label: 'Local test model', kind: 'ollama', model: 'm', baseUrl: 'http://127.0.0.1:11520', hasKey: false, coords: 'auto' }, refused)).toBe('Local model server is not running. Main model Local test model (Ollama at http://127.0.0.1:11520): Nothing is listening at http://127.0.0.1:11520. Start Ollama, or choose another main model in Settings › Models.');
  const bad = statusError(400, JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }), null);
  expect(bad.code).toBe('auth'); expect(modelError({ id: 'g', label: 'Gemini', kind: 'gemini', model: 'm', hasKey: true, coords: 'auto' }, bad)).toBe('Main model Gemini (Gemini): The provider rejected the API key. API key not valid. Please pass a valid API key. Check or replace the key in Settings › Models.');
});
