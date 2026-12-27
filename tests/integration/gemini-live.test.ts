import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Helper } from '../../src/main/helper';
import { createAdapter, type Adapter } from '../../src/main/providers';
import { testModel } from '../../src/main/providers/check';
import { endpointErrors, evaluateLive } from '../../src/main/providers/live-eval';
import { drawFrame, type FrameTruth } from '../../src/main/providers/live-frame';
import { speak } from '../../src/main/providers/test-speech';
import type { LiveEvaluation, ModelConfig } from '../../src/shared/types';

// The REAL Gemini API, with the key the owner saved in SPIDY COMPUTER › Settings › Models (read from Windows Credential
// Manager in this process only; never printed or written). Without a saved key nothing is sent and nothing is claimed.
// Sends only test prompts, random synthetic frames (shape + colour + number, never the screen) and Windows' synthetic voice.
// Writes test-results/gemini-live.json (results) and test-results/gemini-live.log (one line per check); the key is checked
// to be absent from both. Models: SPIDY_LIVE_MODELS (comma-separated), else the five under evaluation.
const MODELS = (process.env.SPIDY_LIVE_MODELS ?? 'gemini-live-1,gemini-live-duplex-1,gemini-3.5-transcribe-live,gemini-2.5-flash-native-audio-latest,gemini-2.5-flash-native-audio-preview-09-2025').split(',').map((m) => m.trim()).filter(Boolean);
const profile = process.env.SPIDY_DATA ?? join(process.env.APPDATA!, 'SPIDY COMPUTER'), out = resolve('test-results'); mkdirSync(out, { recursive: true });
const jsonPath = join(out, 'gemini-live.json'), logPath = join(out, 'gemini-live.log');
const settings = existsSync(join(profile, 'settings.json')) ? JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')) : null;
const gemini: ModelConfig | undefined = settings?.models?.find((m: ModelConfig) => m.id === settings.plannerId && m.kind === 'gemini' && m.hasKey) ?? settings?.models?.find((m: ModelConfig) => m.kind === 'gemini' && m.hasKey);
const helper = new Helper(resolve('resources/bin/spidy-helper.exe')); let key: string | null = null, a: Adapter;
const report: Record<string, unknown> = { at: new Date().toISOString(), status: 'NOT RUN', plannerModel: gemini?.model ?? null, modelsRequested: MODELS };
const why = !settings ? 'SPIDY COMPUTER has not been started with this profile yet' : !gemini ? 'no Gemini model with a saved key in Settings › Models' : '';
const work = mkdtempSync(join(tmpdir(), 'spidy-live-')); let n = 0;
const frame = async (t: FrameTruth) => { const f = drawFrame(t), i = join(work, `f${++n}.bgra`), o = join(work, `f${n}.jpg`); writeFileSync(i, f.bgra); execFileSync(resolve('node_modules/electron/dist/electron.exe'), [resolve('tests/integration/helpers/jpeg.cjs'), i, String(f.width), String(f.height), o]); return readFileSync(o).toString('base64'); };
const log = (line: string) => { appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`); console.log(line); };

beforeAll(async () => { if (!gemini) { report.reason = why; console.log(`SKIPPED: ${why}. Nothing was sent to Gemini.`); return; } await helper.start(); key = await helper.call<string | null>('vault.get', { name: `model-${gemini.id}` }); if (key) { a = createAdapter(gemini, key); writeFileSync(logPath, ''); report.status = 'RUN'; } else { report.reason = 'the Gemini key is not in Credential Manager'; console.log('SKIPPED: the Gemini key is not in Credential Manager.'); } }, 30_000);
afterAll(() => { helper.stop(); const j = JSON.stringify(report, null, 2); if (key && (j.includes(key) || (existsSync(logPath) && readFileSync(logPath, 'utf8').includes(key)))) throw new Error('The key reached the report.');
  // A run without a key never overwrites real results.
  if (key || !existsSync(jsonPath) || JSON.parse(readFileSync(jsonPath, 'utf8')).status !== 'RUN') writeFileSync(jsonPath, j); });

test('discovers the models this key can use, and whether each model under evaluation is listed', async (c) => {
  if (!key) return c.skip(); const list = await a.describeModels!(); report.discovered = list.map((m) => ({ id: m.id, chat: m.chat, live: m.live, methods: m.methods }));
  report.listed = Object.fromEntries(MODELS.map((m) => { const x = list.find((y) => y.id === m); return [m, x ? { listed: true, live: x.live, methods: x.methods } : { listed: false }]; }));
  log(`${list.length} models listed; under evaluation: ${MODELS.map((m) => `${m} ${(report.listed as any)[m].listed ? 'listed' : 'NOT listed'}`).join(', ')}`);
  expect(list.length).toBeGreaterThan(0);
}, 60_000);

test('the chosen main model: text, streaming, picture understanding, tool calling and JSON output, each really tried', async (c) => {
  if (!key) return c.skip(); const r = await testModel(a); report.capabilities = r.capabilities; report.connectMs = r.ms; log(`main model ${gemini!.model}: ${r.message}`);
  expect.soft(r.capabilities.text).toBe(true); expect.soft(r.capabilities.images).toBe(true); expect.soft(r.capabilities.tools).toBe(true);
}, 200_000);

test('Live API endpoint: an unknown model and a wrong key are each refused with a readable reason', async (c) => {
  if (!key) return c.skip(); const e = await endpointErrors({ key, base: gemini!.baseUrl, frame, speak }); report.endpointErrors = e; log(`endpoint errors: ${JSON.stringify(e)}`);
  expect.soft(e.unknownModel.refused).toBe(true); expect.soft(e.wrongKey.refused).toBe(true);
}, 60_000);

test('Live models: each evaluated in real sessions (session, audio, text, picture, video frames, streaming, tools, interruption, barge-in, latency, stability, errors, Tamil)', async (c) => {
  if (!key) return c.skip(); const results: LiveEvaluation[] = []; report.live = results;
  for (const model of MODELS) { log(`--- ${model}`); results.push(await evaluateLive(model, { base: gemini!.baseUrl, key: key!, frame, speak, timeoutMs: 25_000, log })); writeFileSync(jsonPath, JSON.stringify(report, null, 2)); }
  console.table(results.map((r) => ({ model: r.model, kind: r.kind, ...Object.fromEntries(Object.entries(r.checks).map(([k, v]) => [k, v.verdict])) })));
  expect(results).toHaveLength(MODELS.length); // the per-check verdicts are the result; they are reported, not asserted
}, 1_800_000);
