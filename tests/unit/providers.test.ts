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

test('OpenAI-style streaming, pictures, split tool calls and usage', async () => {
  const body = d({ choices: [{ delta: { content: 'cli' } }] }) + d({ choices: [{ delta: { content: 'ck #1' } }] })
    + d({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 't', arguments: '{"a":' } }] } }] })
    + d({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"z"}' } }] }, finish_reason: 'tool_calls' }] })
    + d({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 6 } }) + 'data: [DONE]\n\n';
  const s = await serve(() => ({ chunks: body.match(/[\s\S]{1,17}/g)! }));
  const out = await all(createAdapter(cfg('openai', s.url), 'sk-test-abcdef123').stream(req));
  expect(text(out)).toBe('click #1');
  expect(out.find((c) => c.type === 'call')).toMatchObject({ call: { name: 't', args: { a: 'z' } } });
  expect(out.find((c) => c.type === 'usage')).toMatchObject({ usage: { input: 5, output: 6 } });
  expect(s.hits[0].headers.authorization).toBe('Bearer sk-test-abcdef123');
  expect(s.hits[0].body.messages[1].content[0].image_url.url).toBe('data:image/jpeg;base64,QUJD');
  expect(s.hits[0].body.max_completion_tokens).toBeGreaterThan(0);
});
test('Anthropic streaming, tool use, and the effort fallback for older models', async () => {
  const ev = (t: string, o: object) => `event: ${t}\n${d({ type: t, ...o })}`;
  const good = [
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'some-model', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 9, output_tokens: 1 } } }),
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }), ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'done "x"' } }), ev('content_block_stop', { index: 0 }),
    ev('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'u1', name: 't', input: {} } }), ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"a":"q"}' } }), ev('content_block_stop', { index: 1 }),
    ev('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 7 } }), ev('message_stop', {}),
  ];
  const s = await serve((_h, n) => (n === 1 ? { status: 400, headers: json, chunks: [JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'output_config.effort is not supported by this model' } })] } : { chunks: good }));
  const out = await all(createAdapter(cfg('anthropic', s.url), 'k').stream(req));
  expect(text(out)).toBe('done "x"');
  expect(out.find((c) => c.type === 'call')).toMatchObject({ call: { id: 'u1', args: { a: 'q' } } });
  expect(s.hits).toHaveLength(2);
  expect(s.hits[0].headers.authorization).toBe('Bearer k'); // how SDK 1.x sends an API key
  expect(s.hits[0].body.output_config).toEqual({ effort: 'low' }); expect(s.hits[1].body.output_config).toBeUndefined();
  expect(s.hits[1].body).not.toHaveProperty('temperature');
});
test('Gemini streaming keeps the key out of the address', async () => {
  const s = await serve(() => ({ chunks: [d({ candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: 'hello' }] } }] }), d({ candidates: [{ content: { parts: [{ functionCall: { name: 't', args: { a: 'b' } } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 } })] }));
  const out = await all(createAdapter(cfg('gemini', s.url), 'AIzaSECRET').stream(req));
  expect(text(out)).toBe('hello'); expect(out.find((c) => c.type === 'call')).toMatchObject({ call: { name: 't' } });
  expect(s.hits[0].url).toBe('/models/some-model:streamGenerateContent?alt=sse');
  expect(s.hits[0].headers['x-goog-api-key']).toBe('AIzaSECRET'); expect(s.hits[0].body.contents[0].parts[0].inlineData.data).toBe('QUJD');
});
test('OpenRouter reports cost and per-model abilities', async () => {
  const s = await serve((h) => (h.url === '/models' ? { headers: json, chunks: [JSON.stringify({ data: [{ id: 'some-model', supported_parameters: ['tools'], architecture: { input_modalities: ['text', 'image'] } }] })] } : { chunks: [d({ choices: [{ delta: { content: 'a' } }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.002 } })] }));
  const a = createAdapter(cfg('openrouter', s.url), 'k');
  expect((await all(a.stream(req))).find((c) => c.type === 'usage')).toMatchObject({ usage: { costUsd: 0.002 } });
  expect(await a.capabilities()).toMatchObject({ images: true, tools: true, structured: false, realtimeVideo: false });
});
test('retries a rate limit before output', async () => {
  const s = await serve((_h, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '0' }, chunks: ['{"error":{"message":"slow down"}}'] } : { chunks: [d({ choices: [{ delta: { content: 'ok' } }] })] })), why: string[] = [];
  expect(text(await all(withRetry(createAdapter(cfg('compatible', s.url), null), req, (w) => why.push(w))))).toBe('ok'); expect(why).toHaveLength(1);
});
test('never retries once a command was emitted, because it could run twice', async () => {
  const s = await serve(() => ({ chunks: [d({ choices: [{ delta: { content: 'click #1\n' } }] }), d({ error: { code: 503, message: 'overloaded' } })] }));
  await expect(all(withRetry(createAdapter(cfg('compatible', s.url), null), req))).rejects.toMatchObject({ code: 'server' }); expect(s.hits).toHaveLength(1);
});
test('never retries a rejected key', async () => {
  const s = await serve(() => ({ status: 401, chunks: ['{"error":{"message":"bad key"}}'] }));
  await expect(all(withRetry(createAdapter(cfg('openai', s.url), 'k'), req))).rejects.toMatchObject({ code: 'auth' }); expect(s.hits).toHaveLength(1);
});
test('cancelling closes the stream', async () => {
  const s = await serve(() => ({ chunks: Array(50).fill(d({ choices: [{ delta: { content: 'x' } }] })), gap: 20 })), c = new AbortController(); let n = 0;
  await expect((async () => { for await (const _ of createAdapter(cfg('compatible', s.url), null).stream({ ...req, signal: c.signal })) if (++n === 3) c.abort(); })()).rejects.toMatchObject({ code: 'cancelled' });
  expect(n).toBeLessThan(8);
});
test('keys: required, redacted, and never sent unencrypted to another machine', async () => {
  expect(() => createAdapter(cfg('openai', ''), null)).toThrow(/API key/);
  expect(() => createAdapter(cfg('compatible', 'http://192.168.1.9:8000/v1'), 'secret')).toThrow(/https/);
  expect(() => createAdapter(cfg('compatible', 'http://127.0.0.1:8000/v1'), 'secret')).not.toThrow();
  expect(statusError(400, '{"error":{"message":"key sk-abcdef1234567890 bad"}}', null).message).not.toContain('1234567890');
  await expect(all(createAdapter(cfg('compatible', 'http://127.0.0.1:9'), null).stream(req))).rejects.toMatchObject({ code: 'network' });
});
