import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { createAdapter } from '../../src/main/providers';
import { testModel } from '../../src/main/providers/check';
import { describe as describeModel } from '../../src/main/providers/gemini';
import { interactionsUrl, liveUrl } from '../../src/main/providers/gemini-live';
import type { ModelConfig } from '../../src/shared/types';

// Local servers that speak Gemini's documented formats (REST + SSE, and the Live API's WebSocket messages). They check
// our side of the protocol; they do not prove that Google accepts it. The real check is tests/integration/gemini-live.test.ts.
const KEY = 'AIzaFakeKeyForLocalServerOnly000000000';
let stop: (() => void) | null = null; afterEach(() => { stop?.(); stop = null; });
const cfg = (base: string, model = 'm-chat'): ModelConfig => ({ id: 'g', label: 'g', kind: 'gemini', model, baseUrl: base, hasKey: true, coords: 'auto' });
const sse = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
const part = (p: object, finish?: string) => sse({ candidates: [{ content: { parts: [p] }, ...(finish ? { finishReason: finish } : {}) }] });

async function rest(handle: (url: string, body: any, h: IncomingMessage['headers']) => { json?: unknown; sse?: string[] }) {
  const s = createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', async () => { const a = handle(q.url!, b ? JSON.parse(b) : null, q.headers); if (a.json !== undefined) { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(a.json)); return; } r.writeHead(200, { 'content-type': 'text/event-stream' }); for (const c of a.sse ?? []) { r.write(c); await new Promise((x) => setTimeout(x, 5)); } r.end(); }); });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); stop = () => { s.closeAllConnections(); s.close(); };
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1beta`;
}

test('discovery: every page of models.list, with methods, limits and Live; nothing chosen or hardcoded', async () => {
  const urls: string[] = [];
  const base = await rest((url, _b, h) => { urls.push(url); expect(h['x-goog-api-key']).toBe(KEY); expect(url).not.toContain(KEY);
    return { json: url.includes('pageToken=p2') ? { models: [{ name: 'models/m-live', displayName: 'Live one', supportedGenerationMethods: ['bidiGenerateContent'] }] } : { models: [{ name: 'models/m-chat', displayName: 'Chat one', inputTokenLimit: 1048576, outputTokenLimit: 65536, thinking: true, supportedGenerationMethods: ['generateContent', 'countTokens', 'bidiGenerateContent'] }, { name: 'models/m-embed', supportedGenerationMethods: ['embedContent'] }], nextPageToken: 'p2' } }; });
  const a = createAdapter(cfg(base), KEY);
  const list = await a.describeModels!(); expect(urls).toHaveLength(2);
  expect(list.map((m) => [m.id, m.chat, m.live])).toEqual([['m-chat', true, true], ['m-embed', false, false], ['m-live', false, true]]);
  expect(list[0]).toMatchObject({ name: 'Chat one', inputTokens: 1048576, outputTokens: 65536, thinking: true });
  expect(await a.listModels()).toEqual(['m-chat']); // only models that can plan
  expect(describeModel({ name: 'models/x', supportedGenerationMethods: [] }).thinking).toBeUndefined(); // not reported → not assumed
});

test('connection test really tries streaming, a picture, a tool call and JSON output, and reports what happened', async () => {
  const seen: string[] = [];
  const base = await rest((url, b) => {
    if (!url.includes(':streamGenerateContent')) return { json: { name: 'models/m-chat', supportedGenerationMethods: ['generateContent'], inputTokenLimit: 1000 } };
    const parts = b.contents[0].parts, ask = parts.map((p: any) => p.text ?? '').join(' ');
    if (b.tools) { seen.push('tools'); expect(b.tools[0].functionDeclarations[0].name).toBe('get_weather'); return { sse: [part({ functionCall: { name: 'get_weather', args: { city: 'Paris' } } }, 'STOP')] }; }
    if (parts.some((p: any) => p.inlineData)) { seen.push('image'); expect(parts[0].inlineData.mimeType).toBe('image/png'); return { sse: [part({ text: 'Red and blue.' }, 'STOP')] }; }
    if (b.generationConfig.responseSchema) { seen.push('json'); expect(b.generationConfig.responseMimeType).toBe('application/json'); return { sse: [part({ text: '{"colour":"blue"}' }, 'STOP')] }; }
    seen.push('stream'); expect(ask).toMatch(/Count/); return { sse: ['1 2 3 ', '4 5 6 ', '7 8 9'].map((t, i) => part({ text: t }, i === 2 ? 'STOP' : undefined)) };
  });
  const r = await testModel(createAdapter(cfg(base), KEY));
  expect(seen).toEqual(['stream', 'image', 'tools', 'json']);
  expect(r.capabilities).toMatchObject({ text: true, streaming: true, streamChunks: 3, images: true, tools: true, structured: true });
  expect(r.capabilities.firstTokenMs).toBeGreaterThanOrEqual(0); expect(r.message).toMatch(/3 streamed pieces/);
});

test('a model that answers in one piece is reported as not streaming, a wrong tool argument as no tools', async () => {
  const base = await rest((url, b) => !url.includes(':stream') ? { json: { supportedGenerationMethods: ['generateContent'] } } : b.tools ? { sse: [part({ functionCall: { name: 'get_weather', args: { city: 'Rome' } } }, 'STOP')] } : { sse: [part({ text: 'Something else' }, 'STOP')] });
  const r = await testModel(createAdapter(cfg(base), KEY)); expect(r.capabilities).toMatchObject({ streaming: false, streamChunks: 1, images: false, tools: false });
});

test('Live API URL: the documented BidiGenerateContent endpoint, version from the address, no key in it', () => {
  expect(liveUrl('https://generativelanguage.googleapis.com/v1beta')).toBe('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent');
  expect(interactionsUrl('https://generativelanguage.googleapis.com/v1beta')).toBe('wss://generativelanguage.googleapis.com/v1beta/interactions/live');
  expect(liveUrl('http://127.0.0.1:9/v1alpha')).toBe('ws://127.0.0.1:9/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent');
});
