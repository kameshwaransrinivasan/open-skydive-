import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

// Model routing in the REAL app, Qwen3.5-2B only: every request goes to the one Ollama address on this computer, with the
// Qwen3.5-2B tag; what the person is told when that server is not running; settings from an older version (Gemini,
// LM Studio, Qwen3-VL) are removed at start-up and never called. A local HTTP server stands in for Ollama and only RECORDS
// requests, answering with an HTTP error: no model answer is faked anywhere. The model is limited to the test window and
// sent no pictures, so only that window's controls are in a request.
const dir = mkdtempSync(join(tmpdir(), 'spidy-route-')), profile = join(dir, 'profile'), TITLE = 'SPIDY routing window';
let app: ElectronApplication, ws: Page, fx: ChildProcess;
type Rec = { server: Server; url: string; hits: { line: string; body: string }[] };
const recorder = async (): Promise<Rec> => {
  const hits: Rec['hits'] = []; const server = createServer((q, r) => { let body = ''; q.on('data', (d) => (body += d)); q.on('end', () => { hits.push({ line: `${q.method} ${q.url}`, body }); r.writeHead(503, { 'content-type': 'application/json' }); r.end('{"error":"recording server: no model here"}'); }); });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok)); return { server, hits, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};
let ollama: Rec, other: Rec, closedPort = 0;
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const call = (name: string, ...args: unknown[]) => ws.evaluate(([n, a]) => (window as any).slip.call(n, ...a), [name, args] as const);
const inApp = <T,>(f: (t: any) => T | Promise<T>) => app.evaluate(async (_e, src) => (0, eval)(`(${src})`)((globalThis as any).spidyTest), f.toString()) as Promise<T>;
const launch = async () => { app = await _electron.launch({ args: ['.'], env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: profile } as Record<string, string> }); await page('panel'); await vi.waitFor(async () => { if (!(await app.evaluate(() => !!(globalThis as any).spidyTest))) throw new Error('not up'); }, { timeout: 20_000 }); if (!app.windows().some((w) => w.url().includes('view=workspace'))) await inApp((t) => t.openWorkspace('settings')); ws = await page('workspace'); await ws.waitForSelector('h1'); };
/** Runs one instruction to its end and returns the last thing the person was told. */
const run = async (text: string) => { await inApp((t) => { t.agent.newSession(); }); await call('instruct', text); return vi.waitFor(async () => { const s = await inApp((t) => (t.agent.active || !t.agent.session ? null : t.agent.session.events.at(-1)?.text)); if (!s) throw new Error('still running'); return s as string; }, { timeout: 60_000, interval: 200 }); };
const QWEN = { id: 'qwen35-2b', label: 'Qwen3.5-2B', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', hasKey: false, coords: 'auto' };

beforeAll(async () => {
  ollama = await recorder(); other = await recorder(); { const s = await recorder(); closedPort = +new URL(s.url).port; s.server.close(); }
  // Settings left by an older version: Gemini as the main model, LM Studio and Qwen3-VL beside it, an STT path, a fallback.
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ models: [{ id: 'g', label: 'Gemini main', kind: 'gemini', model: 'gemini-2.5-flash', hasKey: true, coords: 'auto' }, { id: 'l', label: 'LMS', kind: 'lmstudio', model: 'm', baseUrl: `${other.url}/v1`, hasKey: false, coords: 'auto' }, { id: 'v', label: 'Qwen3-VL', kind: 'ollama', model: 'qwen3-vl:2b-instruct', baseUrl: other.url, hasKey: false, coords: 'auto' }], plannerId: 'g', fallbackId: 'l', deciderId: 'v', spidy: { sttRoot: 'C:\\SPIDY-STT', wakeRoot: 'C:\\SPIDY-WakeWord', bridge: true } }));
  fx = spawn(resolve('resources/bin/spidy-fixture.exe'), [join(dir, 'state.json'), TITLE]); await launch();
  await call('setConsent', 'screen', true); await call('setConsent', 'control', true);
  await call('updateSettings', { sendScreenshots: false, capture: 'app', captureApp: TITLE });
}, 90_000);
afterAll(async () => { await app?.close(); fx?.kill(); ollama?.server.close(); other?.server.close(); }, 30_000);

test('settings from an older version: every other model is removed at start-up, the person is told, and Qwen3.5-2B is the one model', async () => {
  expect(await inApp((t) => [t.store.settings.models, t.store.settings.plannerId])).toEqual([[QWEN], 'qwen35-2b']);
  expect(await inApp((t) => t.store.removed.map((m: any) => m.id))).toEqual(['g', 'l', 'v']);
  await vi.waitFor(async () => expect(await inApp((t) => t.state.answer)).toMatch(/now runs only Qwen3\.5-2B on this computer.*Gemini main \(gemini, gemini-2\.5-flash\)/), { timeout: 8000 });
  const saved = JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));
  expect(saved.models).toEqual([QWEN]); for (const k of ['fallbackId', 'deciderId']) expect(saved).not.toHaveProperty(k); expect(saved.spidy).not.toHaveProperty('sttRoot');
});
test('requests go only to the configured Ollama address, as /api/chat with the Qwen3.5-2B tag and thinking off', async () => {
  await call('saveModel', { ...QWEN, baseUrl: ollama.url }); ollama.hits.length = 0; other.hits.length = 0;
  const said = await run('Click Apply');
  // The adapter first asks Ollama about the model (/api/show), then chats. The recorder answers every request with an error,
  // so the task may end at either step; every model request must name the Qwen3.5-2B tag, and a chat must have thinking off.
  const posts = ollama.hits.filter((h) => h.line.startsWith('POST ')); expect(posts.length).toBeGreaterThan(0);
  for (const c of posts) { const body = JSON.parse(c.body); expect(body.model ?? body.name).toBe('qwen3.5:2b-q4_K_M'); if (c.line === 'POST /api/chat') expect(body).toMatchObject({ think: false, stream: true }); }
  expect(ollama.hits.every((h) => /^(GET \/api\/(version|tags|ps)|POST \/api\/(show|chat))$/.test(h.line))).toBe(true);
  expect(other.hits).toEqual([]); // the old LM Studio and Qwen3-VL addresses are never called
  expect(said).toMatch(new RegExp(`^Qwen3\\.5-2B \\(Ollama at ${ollama.url.replace(/[.]/g, '\\.')}\\)`)); expect(said).toMatch(/recording server: no model here/);
});
test('Ollama not running: the person is told exactly that, and no other server is tried (there is no fallback)', async () => {
  await call('saveModel', { ...QWEN, baseUrl: `http://127.0.0.1:${closedPort}` }); ollama.hits.length = 0; other.hits.length = 0;
  const said = await run('Click Apply');
  expect(said).toBe(`The local model server is not running. Qwen3.5-2B (Ollama at http://127.0.0.1:${closedPort}): Nothing is listening at http://127.0.0.1:${closedPort}. Start Ollama, then try again.`);
  expect(ollama.hits).toEqual([]); expect(other.hits).toEqual([]);
});
test('an address off this computer cannot be saved; the address that was saved survives a restart', async () => {
  await call('saveModel', { ...QWEN, baseUrl: ollama.url });
  await expect(call('saveModel', { ...QWEN, baseUrl: 'http://192.168.1.9:11434' })).rejects.toThrow(/must be on this computer/);
  await app.close(); await launch();
  expect(await inApp((t) => t.store.settings.models)).toEqual([{ ...QWEN, baseUrl: ollama.url }]); expect(await inApp((t) => t.store.removed)).toEqual([]);
});
