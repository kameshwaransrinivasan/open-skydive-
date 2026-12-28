import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, expect, test, vi } from 'vitest';
import { createAdapter } from '../../src/main/providers';
import { DEFAULT_STT_ROOT, SpidyStt, sttPython, type SttEvent, type SttFinal, type SttTiming } from '../../src/main/spidy/voice';
import type { ModelConfig } from '../../src/shared/types';

// Resource use on this laptop (8 GB RAM, RTX 3050 4 GB), measured, not estimated:
//   phase idle   : nothing of SPIDY running (what else is on the computer is recorded as found)
//   phase stt    : the REAL Parakeet sidecar replaying one of the owner's recordings through the live path, alone
//   phase all    : the REAL app with its screen observer in 'acting' mode (capture stream + frame ring), the same STT replay,
//                  and Qwen3.5-2B vision requests with real screen pictures, all at once
// Every second: free RAM; every 3 s: the working set of the processes involved and the GPU memory (nvidia-smi).
// STT responsiveness = the sidecar's own per-step time and lag (SttTiming), compared alone vs under load.
// SPIDY_LOAD_HOLD_MS keeps the 'all' phase running that long (to run stop-latency.test.ts against it from another shell).
// Run: SPIDY_RESOURCES=1 npx vitest run tests/integration/resource-load.test.ts --no-file-parallelism
const RUN = process.env.SPIDY_RESOURCES === '1';
const root = process.env.SPIDY_STT_ROOT ?? DEFAULT_STT_ROOT, REC = join(root, 'dataset', 'audio', 'live_tests', 'SPIDY_LIVE_20261211_164007.wav');
const HOLD = Number(process.env.SPIDY_LOAD_HOLD_MS ?? 0);
const cfg: ModelConfig = { id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', hasKey: false, coords: 'norm1000' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const results: Record<string, any> = { totalMemMB: Math.round(totalmem() / 1048576) }; const samples: any[] = []; let phase = 'idle';
const WATCH = /^(llama-server|ollama|ollama app|python|pythonw|electron|spidy-helper|node)\.exe$/i;

function procs() {
  const r = spawnSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8' }); const by: Record<string, number> = {};
  for (const line of r.stdout.split(/\r?\n/)) { const c = line.match(/"([^"]*)"/g)?.map((s) => s.slice(1, -1)); if (!c || !WATCH.test(c[0])) continue; by[c[0].toLowerCase()] = (by[c[0].toLowerCase()] ?? 0) + Math.round(Number(c[4].replace(/[^\d]/g, '')) / 1024); }
  return by;
}
const gpu = () => { const r = spawnSync('nvidia-smi', ['--query-gpu=memory.used,utilization.gpu', '--format=csv,noheader,nounits'], { encoding: 'utf8' }); const [m, u] = (r.stdout ?? '').split(',').map((x) => Number(x.trim())); return { vramMB: m, gpuPct: u }; };
let tick = 0; const sampler = setInterval(() => { const s: any = { t: Date.now(), phase, freeMB: Math.round(freemem() / 1048576) }; if (tick++ % 3 === 0) Object.assign(s, { procMB: procs(), ...gpu() }); samples.push(s); }, 1000);
const summary = (p: string) => { const s = samples.filter((x) => x.phase === p); if (!s.length) return null; const free = s.map((x) => x.freeMB), v = s.filter((x) => x.vramMB).map((x) => x.vramMB); const peak: Record<string, number> = {}; for (const x of s) for (const [k, m] of Object.entries(x.procMB ?? {})) peak[k] = Math.max(peak[k] ?? 0, m as number); return { seconds: s.length, freeMinMB: Math.min(...free), freeMeanMB: Math.round(free.reduce((a, b) => a + b, 0) / free.length), vramMaxMB: v.length ? Math.max(...v) : null, procPeakMB: peak }; };
const sttStats = (ev: SttEvent[]) => { const t = ev.filter((e): e is SttTiming => e.type === 'timing'), f = ev.filter((e): e is SttFinal => e.type === 'final'); const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.max(0, Math.ceil(p * s.length) - 1)]; }; return { steps: t.length, stepP50: q(t.map((x) => x.stepMs), 0.5), stepP95: q(t.map((x) => x.stepMs), 0.95), lagP50: q(t.map((x) => x.lagMs), 0.5), lagP95: q(t.map((x) => x.lagMs), 0.95), lagMax: Math.max(...t.map((x) => x.lagMs)), finals: f.length, decodeMs: f.map((x) => x.decodeMs) }; };

let app: ElectronApplication | undefined; const stt = new SpidyStt({ root, sidecars: resolve('sidecars') });
afterAll(async () => {
  clearInterval(sampler); await stt.close().catch(() => {}); await app?.close().catch(() => {});
  results.phases = { idle: summary('idle'), stt: summary('stt'), all: summary('all'), after: summary('after') };
  mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/resource-load.json', JSON.stringify({ at: new Date().toISOString(), ...results, samples }, null, 2));
}, 60_000);

test.runIf(RUN && existsSync(sttPython(root)) && existsSync(REC))('memory, GPU and STT responsiveness: idle, STT alone, then STT + screen observation + Qwen together', async () => {
  await sleep(8000);
  phase = 'stt'; const load = await stt.load(); results.sttLoad = { loadMs: load.loadMs, rssMb: load.rssMb };
  const alone = await stt.file(REC, { realtime: true }); results.sttAlone = sttStats(alone); results.sttRssAlone = (await stt.health())?.rssMb ?? null;

  phase = 'all';
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SLIPSTREAM_TEST: '1', SLIPSTREAM_TEST_BRIDGE: '1', SLIPSTREAM_DATA: mkdtempSync(join(tmpdir(), 'spidy-load-')) } as Record<string, string> });
  const inApp = <T,>(f: (t: any) => T | Promise<T>) => app!.evaluate(async (_e, src) => (0, eval)(`(${src})`)((globalThis as any).spidyTest), f.toString()) as Promise<T>;
  await vi.waitFor(async () => { if (!(await inApp((t) => !!t))) throw new Error('not up'); }, { timeout: 20_000 });
  await inApp((t) => { t.store.update({ consent: { screen: true, microphone: false, control: false } }); });
  await inApp(async (t) => { await t.live.observe({ image: true, appHwnd: null }); t.agent.observer.reset(); t.agent.observer.setMode('acting'); });
  const pic = await inApp(async (t) => (await t.live.observerSource().still([])).jpeg as string);
  const qwen = createAdapter(cfg), qMs: number[] = []; let stopQ = false;
  let qEmpty = 0, qErrors: string[] = [];
  const qLoop = (async () => { while (!stopQ) { const t0 = Date.now(); let out = ''; try { for await (const c of qwen.stream({ system: 'You describe screenshots.', messages: [{ role: 'user', text: 'In one short sentence, what is on this screen?', images: [{ mediaType: 'image/jpeg', base64: pic }] }], maxTokens: 200 })) if (c.type === 'text') out += c.text; } catch (e) { qErrors.push(String((e as Error).message).slice(0, 120)); } qMs.push(Date.now() - t0); if (!out.trim()) qEmpty++; } })();
  const t0 = Date.now(); const under: SttEvent[] = [];
  do { under.push(...(await stt.file(REC, { realtime: true }))); } while (Date.now() - t0 < HOLD);
  stopQ = true; await qLoop;
  results.sttUnderLoad = sttStats(under); results.sttRssUnderLoad = (await stt.health())?.rssMb ?? null;
  results.qwen = { empty: qEmpty, errors: qErrors.slice(0, 5), requests: qMs.length, msP50: [...qMs].sort((a, b) => a - b)[Math.floor(qMs.length / 2)], msMax: Math.max(...qMs) };
  results.observer = await inApp((t) => ({ ...t.agent.observer.stats(), ring: t.agent.observer.memoryBytes() }));
  results.appMetrics = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => ({ type: m.type, workingSetMB: Math.round(m.memory.workingSetSize / 1024), privateMB: Math.round((m.memory.privateBytes ?? 0) / 1024) })));
  await inApp((t) => t.agent.observer.setMode('idle'));
  phase = 'after'; await app.close(); app = undefined; await stt.close(); await sleep(6000);

  expect(results.sttAlone.finals).toBeGreaterThan(0); expect(results.sttUnderLoad.finals).toBeGreaterThan(0); expect(qMs.length).toBeGreaterThan(0); expect(qMs.length - qEmpty, 'Qwen answered under load').toBeGreaterThan(0);
  expect(results.observer.ring.bytes).toBeLessThanOrEqual(8 * 1048576);
}, 900_000);
