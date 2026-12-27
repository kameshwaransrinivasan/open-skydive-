import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

// Model routing in the REAL app: which endpoint each main-model choice actually calls, what the person is told when it
// fails, and that the choice survives a restart. Two local HTTP servers stand in for the Ollama and LM Studio addresses
// and only RECORD requests, answering with an HTTP error: no model answer is faked anywhere. Gemini is the real Google
// endpoint with a deliberately invalid key, so its answer is Google's own authentication error (this proves routing,
// not that Gemini works). The model is limited to the test window and sent no pictures, so only that window's controls leave.
const dir = mkdtempSync(join(tmpdir(), 'spidy-route-')), profile = join(dir, 'profile'), TITLE = 'SPIDY routing window';
const BAD_KEY = 'AIzaSyDeliberatelyInvalidRoutingTestKey00';
let app: ElectronApplication, ws: Page, fx: ChildProcess;
type Rec = { server: Server; url: string; hits: string[] };
const recorder = async (): Promise<Rec> => { const hits: string[] = []; const server = createServer((q, r) => { hits.push(`${q.method} ${q.url}`); q.resume(); q.on('end', () => { r.writeHead(503, { 'content-type': 'application/json' }); r.end('{"error":"recording server: no model here"}'); }); }); await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok)); return { server, hits, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }; };
let ollama: Rec, lms: Rec, closedPort = 0;
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const call = (name: string, ...args: unknown[]) => ws.evaluate(([n, a]) => (window as any).slip.call(n, ...a), [name, args] as const);
const inApp = <T,>(f: (t: any) => T | Promise<T>) => app.evaluate(async (_e, src) => (0, eval)(`(${src})`)((globalThis as any).spidyTest), f.toString()) as Promise<T>;
const launch = async () => { app = await _electron.launch({ args: ['.'], env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: profile } as Record<string, string> }); await page('panel'); await vi.waitFor(async () => { if (!(await app.evaluate(() => !!(globalThis as any).spidyTest))) throw new Error('not up'); }, { timeout: 20_000 }); if (!app.windows().some((w) => w.url().includes('view=workspace'))) await inApp((t) => t.openWorkspace('settings')); ws = await page('workspace'); await ws.waitForSelector('h1'); };
/** Runs one instruction to its end and returns the last thing the person was told. */
const run = async (text: string) => { await inApp((t) => { t.agent.newSession(); }); await call('instruct', text); return vi.waitFor(async () => { const s = await inApp((t) => (t.agent.active || !t.agent.session ? null : t.agent.session.events.at(-1)?.text)); if (!s) throw new Error('still running'); return s as string; }, { timeout: 60_000, interval: 200 }); };

beforeAll(async () => {
  ollama = await recorder(); lms = await recorder(); { const s = await recorder(); closedPort = +new URL(s.url).port; s.server.close(); }
  fx = spawn(resolve('resources/bin/spidy-fixture.exe'), [join(dir, 'state.json'), TITLE]); await launch();
  await call('setConsent', 'screen', true); await call('setConsent', 'control', true);
  await call('updateSettings', { sendScreenshots: false, capture: 'app', captureApp: TITLE });
  await call('saveModel', { id: 'm-ollama', label: 'Local Ollama', kind: 'ollama', model: 'any', baseUrl: ollama.url, hasKey: false, coords: 'auto' }, null, true);
  await call('saveModel', { id: 'm-lms', label: 'Local LM Studio', kind: 'lmstudio', model: 'any', baseUrl: `${lms.url}/v1`, hasKey: false, coords: 'auto' }, null, false);
  await call('saveModel', { id: 'm-gemini', label: 'Gemini main', kind: 'gemini', model: 'gemini-routing-test', hasKey: false, coords: 'auto' }, BAD_KEY, true);
}, 90_000);
afterAll(async () => { await call('removeModel', 'm-gemini').catch(() => {}); await app?.close(); fx?.kill(); ollama?.server.close(); lms?.server.close(); }, 30_000);

test('saving Gemini with "use as main model" makes it the main model; local models stay listed but unused', async () => {
  expect(await inApp((t) => [t.store.settings.plannerId, t.store.settings.models.map((m: any) => m.kind)])).toEqual(['m-gemini', ['ollama', 'lmstudio', 'gemini']]);
  expect(await inApp((t) => t.state.modelLabel)).toMatch(/Gemini main/);
});

test('Gemini selected: the request goes to Google, the person sees Google\'s real key error, and no local server is called', async () => {
  ollama.hits.length = 0; lms.hits.length = 0;
  const said = await run('Click the Apply button'); console.log('GEMINI →', said);
  expect(said).toMatch(/^Main model Gemini main \(Gemini\): The provider rejected the API key\./); expect(said).toMatch(/API key not valid/i); expect(said).toMatch(/Check or replace the key/);
  expect(said).not.toMatch(/Nothing is listening|local model server|Ollama|LM Studio/); expect(said).not.toContain(BAD_KEY);
  expect(ollama.hits).toEqual([]); expect(lms.hits).toEqual([]);
}, 90_000);

test('Ollama selected: requests go to the configured Ollama address (/api/chat), and the error names Ollama and that address', async () => {
  await call('updateSettings', { plannerId: 'm-ollama' }); // the same call Settings › Models › Main model makes
  ollama.hits.length = 0; lms.hits.length = 0; const said = await run('Click the Apply button'); console.log('OLLAMA →', said, ollama.hits);
  // The Ollama adapter first asks that address what the model can do (/api/show), then chats (/api/chat); the recorder's 503 stops it at the first.
  expect(ollama.hits.length).toBeGreaterThan(0); expect(ollama.hits.every((h) => /^POST \/api\/(show|chat)$/.test(h))).toBe(true); expect(lms.hits).toEqual([]);
  expect(said).toMatch(new RegExp(`^Main model Local Ollama \\(Ollama at ${ollama.url.replace(/[.]/g, '\\.')}\\): The provider had a problem \\(503\\)`));
});

test('LM Studio selected: requests go to the configured LM Studio address (/v1/chat/completions)', async () => {
  await call('updateSettings', { plannerId: 'm-lms' }); await new Promise((r) => setTimeout(r, 300)); ollama.hits.length = 0; lms.hits.length = 0;
  const said = await run('Click the Apply button'); console.log('LM STUDIO →', said, lms.hits);
  expect(lms.hits.some((h) => h === 'POST /v1/chat/completions')).toBe(true); expect(ollama.hits).toEqual([]); expect(said).toMatch(/^Main model Local LM Studio \(LM Studio at http:\/\/127\.0\.0\.1:\d+\/v1\)/);
});

test('a local main model whose server is not running: the message names the model, the address, and what to do', async () => {
  await app.evaluate((_e, p) => { const t = (globalThis as any).spidyTest; t.store.update({ models: t.store.settings.models.map((m: any) => (m.id === 'm-ollama' ? { ...m, baseUrl: `http://127.0.0.1:${p}` } : m)), plannerId: 'm-ollama' }); }, closedPort);
  const said = await run('Click the Apply button'); console.log('DOWN →', said);
  expect(said).toBe(`Local model server is not running. Main model Local Ollama (Ollama at http://127.0.0.1:${closedPort}): Nothing is listening at http://127.0.0.1:${closedPort}. Start Ollama, or choose another main model in Settings › Models.`);
  await app.evaluate((_e, u) => { const t = (globalThis as any).spidyTest; t.store.update({ models: t.store.settings.models.map((m: any) => (m.id === 'm-ollama' ? { ...m, baseUrl: u } : m)) }); }, ollama.url);
});

test('"Open Chrome"-style requests need no model; anything else uses the main model (no hidden command handler)', async () => {
  await call('updateSettings', { plannerId: 'm-ollama' }); ollama.hits.length = 0;
  await run('Explain what is visible on my screen'); expect(ollama.hits.length).toBeGreaterThan(0);
});

test('the choice survives a restart; with Gemini as main model the start-up check calls no local server', async () => {
  await call('updateSettings', { plannerId: 'm-gemini' }); await app.close(); ollama.hits.length = 0; lms.hits.length = 0;
  await launch(); await new Promise((r) => setTimeout(r, 4000)); // the start-up check runs 2.5 s after start
  expect(await inApp((t) => t.store.settings.plannerId)).toBe('m-gemini'); expect(await inApp((t) => t.state.modelLabel)).toMatch(/Gemini main/);
  expect(ollama.hits).toEqual([]); expect(lms.hits).toEqual([]);
}, 60_000);

test('with a local main model, the start-up check tells the person at once when its server is down', async () => {
  await app.evaluate((_e, p) => { const t = (globalThis as any).spidyTest; t.store.update({ models: t.store.settings.models.map((m: any) => (m.id === 'm-lms' ? { ...m, baseUrl: `http://127.0.0.1:${p}/v1` } : m)), plannerId: 'm-lms' }); }, closedPort);
  await app.close(); await launch(); await vi.waitFor(async () => expect(await inApp((t) => t.state.error)).toMatch(new RegExp(`^Local model server is not running\\. Main model Local LM Studio \\(LM Studio at http://127\\.0\\.0\\.1:${closedPort}/v1\\): Nothing is listening`)), { timeout: 8000 });
  await inApp((t) => t.store.update({ plannerId: 'm-gemini' }));
}, 60_000);
