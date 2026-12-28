import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { createAdapter, type ChatChunk, type ChatRequest } from '../../src/main/providers';
import { status } from '../../src/main/providers/ollama';
import type { ModelConfig } from '../../src/shared/types';

// The Ollama adapter's limits for a small machine, against a local server speaking Ollama's documented wire format.
// It does not prove anything about a real Ollama; the real-model results are in tests/integration/qwen-agent.test.ts.
let servers: Server[] = []; afterEach(() => { for (const s of servers.splice(0)) { s.closeAllConnections(); s.close(); } });
type Hit = { url: string; body: any };
async function ollama(chat: (body: any, n: number) => { status?: number; lines?: object[]; gapMs?: number; body?: string }, extra: Record<string, unknown> = {}) {
  const hits: Hit[] = []; let n = 0;
  const s = createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', async () => {
    const body = b ? JSON.parse(b) : null; hits.push({ url: q.url!, body });
    if (q.url === '/api/show') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify({ capabilities: ['completion', 'vision', 'tools'] })); }
    if (q.url! in extra) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify(extra[q.url!])); }
    if (q.url === '/api/generate') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"done":true,"done_reason":"unload"}'); }
    const a = chat(body, ++n); r.writeHead(a.status ?? 200, { 'content-type': 'application/x-ndjson' }); if (a.body) return r.end(a.body);
    for (const l of a.lines ?? []) { r.write(`${JSON.stringify(l)}\n`); if (a.gapMs) await new Promise((x) => setTimeout(x, a.gapMs)); } r.end(); }); });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); servers.push(s);
  return { hits, base: `http://127.0.0.1:${(s.address() as AddressInfo).port}` };
}
const cfg = (base: string, local?: ModelConfig['local']): ModelConfig => ({ id: 'q', label: 'Qwen', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', baseUrl: base, hasKey: false, coords: 'auto', ...(local ? { local } : {}) });
const req = (text = 'hi', extra: Partial<ChatRequest> = {}): ChatRequest => ({ system: 'You are a test.', messages: [{ role: 'user', text }], ...extra });
const all = async (g: AsyncGenerator<ChatChunk>) => { const out: ChatChunk[] = []; for await (const c of g) out.push(c); return out; };
const ok = (text: string) => ({ lines: [{ message: { content: text } }, { done: true, prompt_eval_count: 10, eval_count: 2 }] });

test('defaults for 8 GB RAM / 4 GB VRAM: one fixed 8192 context, at most 512 output tokens, unload after 2 idle minutes, thinking off and the model card sampling', async () => {
  const s = await ollama(() => ok('hello')); const out = await all(createAdapter(cfg(s.base)).stream(req('hi', { maxTokens: 4000 })));
  const chat = s.hits.find((h) => h.url === '/api/chat')!.body; expect(chat.options).toEqual({ num_ctx: 8192, num_predict: 512, temperature: 0.7, top_p: 0.8, top_k: 20, presence_penalty: 1.5 }); expect(chat.keep_alive).toBe('2m'); expect(chat.think).toBe(false); expect(chat.model).toBe('qwen3.5:2b-q4_K_M');
  expect(out.filter((c) => c.type === 'text').map((c: any) => c.text).join('')).toBe('hello');
  const big = await ollama(() => ok('x')); await all(createAdapter(cfg(big.base)).stream(req('y'.repeat(6000)))); expect(big.hits.find((h) => h.url === '/api/chat')!.body.options.num_ctx).toBe(8192); // never varied: a new num_ctx makes Ollama reload the model (~11.6 s measured)
});

test('a request larger than the context limit is refused with the numbers, never silently cut', async () => {
  const s = await ollama(() => ok('never')); const a = createAdapter(cfg(s.base, { contextTokens: 4096 }));
  await expect(all(a.stream(req('z'.repeat(30_000))))).rejects.toThrow(/needs about \d+ tokens, but this local model is limited to 4096/); expect(s.hits.some((h) => h.url === '/api/chat')).toBe(false);
  const pics = await ollama(() => ok('fine')); await all(createAdapter(cfg(pics.base, { contextTokens: 8192 })).stream({ system: 's', messages: [{ role: 'user', text: 'look', images: [{ mediaType: 'image/jpeg', base64: 'AAAA' }, { mediaType: 'image/jpeg', base64: 'AAAA' }] }] }));
  expect(pics.hits.find((h) => h.url === '/api/chat')!.body.options.num_ctx).toBe(8192); // the configured size, fixed expect(pics.hits.find((h) => h.url === '/api/chat')!.body.messages[1].images).toHaveLength(2);
});

test('one request at a time per server: a second waits, a third is refused as busy, a stopped waiter leaves the queue', async () => {
  let running = 0, peak = 0; const s = await ollama(() => { running++; peak = Math.max(peak, running); setTimeout(() => running--, 300); return { lines: [{ message: { content: 'a' } }, { message: { content: 'b' } }, { done: true }], gapMs: 100 }; });
  const a = createAdapter(cfg(s.base)); await a.capabilities(); /* /api/show answered first, so the three requests reach the lane in the order they were made, even on a loaded machine */ const first = all(a.stream(req())); await new Promise((r) => setTimeout(r, 30)); const second = all(a.stream(req())); await new Promise((r) => setTimeout(r, 30));
  await expect(all(a.stream(req()))).rejects.toThrow(/busy with another request/); await first; await second; expect(peak).toBe(1);
  const one = all(a.stream(req())); await new Promise((r) => setTimeout(r, 30)); const ac = new AbortController(), queued = all(a.stream(req('x', { signal: ac.signal }))); await new Promise((r) => setTimeout(r, 20)); ac.abort();
  await expect(queued).rejects.toThrow(/Stopped/); await one; await all(a.stream(req())); // the lane is free again
});

test('out of memory before any output: unloads the model, waits, retries once at the same fixed context; a second failure says how much RAM is free', async () => {
  const s = await ollama((_b, n) => (n === 1 ? { status: 500, body: '{"error":"model requires more system memory (3.1 GiB) than is available (1.2 GiB)"}' } : ok('recovered')));
  const out = await all(createAdapter(cfg(s.base, { contextTokens: 8192 })).stream(req('w'.repeat(4000))));
  const chats = s.hits.filter((h) => h.url === '/api/chat'); expect(chats.map((h) => h.body.options.num_ctx)).toEqual([8192, 8192]);
  expect(s.hits.some((h) => h.url === '/api/generate' && h.body.keep_alive === 0)).toBe(true); expect(out.some((c) => c.type === 'text' && c.text === 'recovered')).toBe(true);
  const bad = await ollama(() => ({ status: 500, body: '{"error":"CUDA error: out of memory"}' }));
  await expect(all(createAdapter(cfg(bad.base)).stream(req()))).rejects.toMatchObject({ code: 'resources', message: expect.stringMatching(/ran out of memory .*Available RAM now: \d+ of \d+ MB/) });
});

test('status: download, size, quantisation, loaded share on the GPU, and a readable message when the server is not running', async () => {
  const s = await ollama(() => ok(''), { '/api/version': { version: '0.13.0' }, '/api/tags': { models: [{ name: 'qwen3.5:2b-q4_K_M', size: 1_900_000_000, details: { parameter_size: '2.1B', quantization_level: 'Q4_K_M', family: 'qwen35' } }] },
    '/api/ps': { models: [{ name: 'qwen3.5:2b-q4_K_M', size: 3_000_000_000, size_vram: 2_400_000_000, expires_at: '2026-12-23T10:00:00Z', context_length: 4096 }, { name: 'other:1b', size: 1, size_vram: 1 }] } });
  const st = await status(cfg(s.base)); expect(st).toMatchObject({ running: true, version: '0.13.0', downloaded: true, quantization: 'Q4_K_M', parameters: '2.1B', loaded: true, gpuPercent: 80, contextLength: 4096, others: ['other:1b'] });
  expect(st.system.ramTotalMB).toBeGreaterThan(0);
  const down = await status(cfg('http://127.0.0.1:9')); expect(down.running).toBe(false); expect(down.error).toBe('Local model server is not running (http://127.0.0.1:9).');
});

test('thinking text never reaches the caller, even when the model writes <think> into its answer', async () => {
  const s = await ollama(() => ({ lines: [{ message: { content: 'click #1\n<thi' } }, { message: { content: 'nk>maybe click #2\n</th' } }, { message: { content: 'ink>done "ok"', thinking: 'press #3' } }, { done: true }] }));
  const out = await all(createAdapter(cfg(s.base)).stream(req()));
  expect(out.filter((c) => c.type === 'text').map((c: any) => c.text).join('')).toBe('click #1\ndone "ok"');
});
test('a looping answer is cut off: the guard is reported and the request ends', async () => {
  const s = await ollama(() => ({ lines: [...Array(10).fill({ message: { content: 'scroll down 5\n' } }), { done: true }], gapMs: 5 }));
  const out = await all(createAdapter(cfg(s.base)).stream(req()));
  expect(out.filter((c) => c.type === 'text').map((c: any) => c.text).join('')).toBe('scroll down 5\n'.repeat(3)); expect(out.find((c) => c.type === 'raw')).toEqual({ type: 'raw', raw: { guard: 'repeat' } });
  expect(out.some((c) => c.type === 'usage')).toBe(false);
});
test('usage and Ollama\'s own timings come back with the last chunk', async () => {
  const s = await ollama(() => ({ lines: [{ message: { content: 'hi' } }, { done: true, prompt_eval_count: 12, eval_count: 3, load_duration: 2_000_000_000, prompt_eval_duration: 300_000_000, eval_duration: 90_000_000, total_duration: 2_400_000_000 }] }));
  const out = await all(createAdapter(cfg(s.base)).stream(req()));
  expect(out.find((c) => c.type === 'usage')).toEqual({ type: 'usage', usage: { input: 12, output: 3, costUsd: 0 }, timing: { loadMs: 2000, promptMs: 300, evalMs: 90, totalMs: 2400 } });
});
test('pictures go to Ollama only when the model reports vision', async () => {
  const s = await ollama(() => ok('x')); await all(createAdapter(cfg(s.base)).stream({ system: 's', messages: [{ role: 'user', text: 'look', images: [{ mediaType: 'image/jpeg', base64: 'QUJD' }] }] }));
  expect(s.hits.find((h) => h.url === '/api/chat')!.body.messages[1]).toEqual({ role: 'user', content: 'look', images: ['QUJD'] });
});

// ---- hardening: bounded output, cut-off lines, empty and malformed replies ----
const texts = (out: ChatChunk[]) => out.filter((c) => c.type === 'text').map((c: any) => c.text).join('');
test('output is bounded: num_predict is the smaller of the request and the setting, and a reply cut by it loses its unfinished last line', async () => {
  const s = await ollama(() => ({ lines: [{ message: { content: 'open "Chrome"\ncli' } }, { message: { content: 'ck #1' } }, { done: true, done_reason: 'length', eval_count: 400 }] }));
  const out = await all(createAdapter(cfg(s.base)).stream(req('x', { maxTokens: 400 })));
  expect(s.hits.find((h) => h.url === '/api/chat')!.body.options.num_predict).toBe(400);
  expect(texts(out)).toBe('open "Chrome"\n'); // "click #1" was really "click #12…": never passed on
  expect(out.find((c) => c.type === 'raw')).toEqual({ type: 'raw', raw: { guard: 'truncated', dropped: 'click #1' } });
});
test('a reply that ends normally without a final line break keeps its last line', async () => {
  const s = await ollama(() => ({ lines: [{ message: { content: 'open "Chrome"\ndone "o' } }, { message: { content: 'k"' } }, { done: true, done_reason: 'stop' }] }));
  const out = await all(createAdapter(cfg(s.base)).stream(req()));
  expect(texts(out)).toBe('open "Chrome"\ndone "ok"'); expect(out.some((c) => c.type === 'raw')).toBe(false);
});
test('the guard\'s own size limit also drops the unfinished line it cut', async () => {
  const s = await ollama(() => ({ lines: [{ message: { content: 'say "a"\n' } }, { message: { content: `answer "${'z'.repeat(1300)}` } }, { done: true }] }));
  const out = await all(createAdapter(cfg(s.base)).stream(req()));
  expect(texts(out)).toBe('say "a"\n'); expect((out.find((c) => c.type === 'raw') as any).raw.guard).toBe('long_line');
});
test('an empty reply, or one that is only thinking, is reported as empty, never as a plan', async () => {
  for (const lines of [[{ done: true }], [{ message: { content: '  \n' } }, { done: true }], [{ message: { content: '<think>click #4\npress enter</think>' } }, { done: true }]]) {
    const s = await ollama(() => ({ lines })); const out = await all(createAdapter(cfg(s.base)).stream(req()));
    expect(texts(out).trim()).toBe(''); expect(out.find((c) => c.type === 'raw')).toMatchObject({ raw: { empty: true } });
  }
});
test('a line from the server that is not JSON is a clear server error', async () => {
  const s = await ollama(() => ({ body: '{"message":{"content":"click #1\\n"}}\n<html>proxy error</html>\n' }));
  await expect(all(createAdapter(cfg(s.base)).stream(req()))).rejects.toMatchObject({ code: 'server', message: expect.stringMatching(/not JSON: <html>proxy error/) });
});
test('tool-call arguments that are not an object become {} (the strict parser then rejects the call)', async () => {
  const s = await ollama(() => ({ lines: [{ message: { content: '', tool_calls: [{ function: { name: 'click', arguments: '{"el":' } }] } }, { done: true }] }));
  const out = await all(createAdapter(cfg(s.base)).stream({ ...req(), tools: [{ name: 'click', description: 'Click', schema: { type: 'object' } }] }));
  expect(out.find((c) => c.type === 'call')).toMatchObject({ call: { name: 'click', args: {} } });
});

// ---- SET-05 model speed and exact image token counts ----
test('SET-05: Fastest keeps the model loaded at least 15 minutes; num_ctx and sampling never change with the speed', async () => {
  const s = await ollama(() => ok('x'));
  await all(createAdapter(cfg(s.base, { speed: 'fastest' } as ModelConfig['local'])).stream(req()));
  await all(createAdapter(cfg(s.base, { keepAliveMin: 30, speed: 'fastest' } as ModelConfig['local'])).stream(req()));
  await all(createAdapter(cfg(s.base, { speed: 'default' } as ModelConfig['local'])).stream(req()));
  const chats = s.hits.filter((h) => h.url === '/api/chat').map((h) => h.body);
  expect(chats.map((c) => c.keep_alive)).toEqual(['15m', '30m', '2m']);
  expect(new Set(chats.map((c) => JSON.stringify(c.options))).size).toBe(1);
});
test('pictures with a known size are counted exactly, so a 6-frame segment at 768 px fits the 8192 context', async () => {
  const s = await ollama(() => ok('x')), img = { mediaType: 'image/jpeg' as const, base64: 'AAAA', width: 768, height: 432 };
  await all(createAdapter(cfg(s.base)).stream({ system: 's', messages: [{ role: 'user', text: 'q', images: Array(6).fill(img) }] }));
  expect(s.hits.filter((h) => h.url === '/api/chat')).toHaveLength(1);
  // Without sizes the old upper estimate (1150 a picture) refuses the same request.
  await expect(all(createAdapter(cfg(s.base)).stream({ system: 's', messages: [{ role: 'user', text: 'q', images: Array(7).fill({ mediaType: 'image/jpeg', base64: 'AAAA' }) }] }))).rejects.toThrow(/needs about/);
});
