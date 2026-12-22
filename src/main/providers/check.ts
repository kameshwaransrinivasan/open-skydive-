import type { Capabilities } from '../../shared/types';
import { complete, withRetry, type Adapter } from './index';

// A 64×64 PNG: left half red, right half blue.
import { deflateSync, crc32 } from 'node:zlib';
export function testImage(): string {
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc32(b) >>> 0, b.length + 4); return o; };
  const n = 128, row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: n }, (_, x) => Buffer.from(x < n / 2 ? [220, 20, 20] : [20, 40, 220]))]), h = Buffer.alloc(13); h.writeUInt32BE(n, 0); h.writeUInt32BE(n, 4); h[8] = 8; h[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: n }, () => row)))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
/** Really talks to the model: a text reply, then whether it can see a picture and call a tool. Declared abilities are never taken as proof. */
export async function testModel(a: Adapter): Promise<{ ok: boolean; message: string; capabilities: Capabilities; ms: number }> {
  const signal = AbortSignal.timeout(150_000), t = Date.now(), text = await complete(a, { system: 'Reply with the single word OK.', messages: [{ role: 'user', text: 'Ready?' }], signal, maxTokens: 2000 }); const ms = Date.now() - t; if (!text.trim()) throw new Error('The model connected but sent an empty reply.');
  const caps = await a.capabilities(signal).catch((): Capabilities => ({ text: true, streaming: true, tools: 'unknown', structured: 'unknown', images: 'unknown', audioInput: 'unknown', realtimeAudio: false, realtimeVideo: false }));
  if (caps.images !== false) try { const r = await complete(a, { system: 'Answer in a few words.', messages: [{ role: 'user', text: 'Which two colours are in this picture?', images: [{ mediaType: 'image/png', base64: testImage() }] }], signal, maxTokens: 2000 }); caps.images = /red/i.test(r) && /blue/i.test(r); } catch { caps.images = false; }
  if (caps.tools !== false) try { let called = false; for await (const c of withRetry(a, { system: 'Use the tool to answer.', messages: [{ role: 'user', text: 'What is the weather in Paris? Use get_weather.' }], tools: [{ name: 'get_weather', description: 'Current weather in a city', schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }], signal, maxTokens: 2000 })) if (c.type === 'call' && c.call.name === 'get_weather') called = true; caps.tools = called; } catch { caps.tools = false; }
  return { ok: true, ms, capabilities: caps, message: `Connected in ${(ms / 1000).toFixed(1)} s.${caps.images ? '' : ' This model did not recognise a test picture, so it works from the list of controls only.'}` };
}
