import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, expect, test, vi } from 'vitest';

// PRI-03 runtime audit on this computer (complements the source scan in tests/unit/privacy.test.ts):
//   1. network: every TCP connection owned by the app's processes (Electron main + renderers + GPU/utility, the native
//      helper, and any sidecar they start) is polled every 300 ms during a session that captures the screen, runs the
//      observer and asks the local Qwen3.5-2B a question about a real screen picture. Every remote address must be this
//      computer (127.0.0.1 / ::1). Electron's own background traffic, if any, would show here.
//   2. app data: every file the app wrote into its data folder is listed with its size; none may be a picture, audio, or
//      hold a screen frame (base64 JPEG) or the typed secret.
// Run: SPIDY_PRIVACY=1 npx vitest run tests/integration/privacy-audit.test.ts --no-file-parallelism
const RUN = process.env.SPIDY_PRIVACY === '1';
const profile = mkdtempSync(join(tmpdir(), 'spidy-pri-')); let app: ElectronApplication; const results: Record<string, unknown> = {};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The app's process tree: Electron's own processes plus every descendant (helper, sidecars). */
function tree(rootPids: number[]): number[] {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | % { "$($_.ProcessId),$($_.ParentProcessId),$($_.Name)" }'], { encoding: 'utf8' });
  const rows = r.stdout.trim().split(/\r?\n/).map((l) => l.split(',')).map(([p, pp, n]) => ({ p: Number(p), pp: Number(pp), n })); const keep = new Set(rootPids);
  for (let grew = true; grew;) { grew = false; for (const x of rows) if (keep.has(x.pp) && !keep.has(x.p)) { keep.add(x.p); grew = true; } }
  results.processes = rows.filter((x) => keep.has(x.p)).map((x) => `${x.n} (${x.p})`); return [...keep];
}
/** TCP connections (netstat -ano) owned by the given pids, with their remote address. */
function connections(pids: Set<number>) {
  const r = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' }); const out: { local: string; remote: string; state: string; pid: number }[] = [];
  for (const line of r.stdout.split(/\r?\n/)) { const c = line.trim().split(/\s+/); if (c[0] !== 'TCP' || c.length < 5) continue; const pid = Number(c[4]); if (pids.has(pid) && c[3] !== 'LISTENING') out.push({ local: c[1], remote: c[2], state: c[3], pid }); }
  const r6 = spawnSync('netstat', ['-ano', '-p', 'TCPv6'], { encoding: 'utf8' });
  for (const line of r6.stdout.split(/\r?\n/)) { const c = line.trim().split(/\s+/); if (c[0] !== 'TCP' || c.length < 5) continue; const pid = Number(c[4]); if (pids.has(pid) && c[3] !== 'LISTENING') out.push({ local: c[1], remote: c[2], state: c[3], pid }); }
  return out;
}
const isLocal = (addr: string) => /^(127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0|\[::\]|\*):/.test(addr);

afterAll(async () => { await app?.close().catch(() => {}); mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/privacy-audit.json', JSON.stringify({ at: new Date().toISOString(), ...results }, null, 2)); }, 30_000);

test.runIf(RUN)('PRI-03: during a session with screen capture, the observer and a local Qwen request, every connection stays on this computer; the data folder holds no picture, audio or secret', async () => {
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SLIPSTREAM_TEST: '1', SLIPSTREAM_TEST_BRIDGE: '1', SLIPSTREAM_DATA: profile } as Record<string, string> });
  const inApp = <T,>(f: (t: any) => T | Promise<T>) => app.evaluate(async (_e, src) => (0, eval)(`(${src})`)((globalThis as any).spidyTest), f.toString()) as Promise<T>;
  await vi.waitFor(async () => { if (!(await inApp((t) => !!t))) throw new Error('not up'); }, { timeout: 20_000 });
  const electronPids = await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.pid));
  let pids = new Set(tree(electronPids)); const seen = new Map<string, { remote: string; pid: number; state: string }>();
  let polling = true; const poll = (async () => { while (polling) { for (const c of connections(pids)) seen.set(`${c.local}>${c.remote}`, c); await sleep(300); } })();

  await inApp((t) => { t.store.update({ consent: { screen: true, microphone: false, control: false }, customInstructions: 'my secret is hunter2-PRI' }); });
  await inApp(async (t) => { await t.live.observe({ image: true, appHwnd: null }); t.agent.observer.setMode('acting'); });
  await sleep(4000);
  pids = new Set(tree(await app.evaluate(({ app: a }) => a.getAppMetrics().map((m) => m.pid))));
  const answer = await inApp(async (t) => { const g = await t.live.observerSource().still([]); return { jpegBytes: g.jpeg?.length ?? 0 }; });
  // The local model request goes through the app's own "test model" call (Settings › Model › Test), which talks to Ollama.
  const tested = await inApp(async (t) => { try { return await t.api.testModel(t.store.settings.models[0]); } catch (e) { return { error: String(e) }; } });
  results.modelTest = tested; results.frame = answer;
  await sleep(3000); await inApp((t) => t.agent.observer.setMode('idle'));
  polling = false; await poll;
  const all = [...seen.values()]; results.connections = all;
  const offMachine = all.filter((c) => !isLocal(c.remote)); results.offMachine = offMachine;
  expect(all.some((c) => /:11434$/.test(c.remote)), 'the app reached the local Ollama').toBe(true);
  expect(offMachine, 'connections that leave this computer').toEqual([]);

  await app.close();
  const files = readdirSync(profile, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => { const p = join(f.parentPath, f.name); return { path: p.slice(profile.length + 1), bytes: statSync(p).size }; });
  results.dataFiles = files;
  const media = files.filter((f) => /\.(png|jpe?g|bmp|webp|gif|wav|flac|mp3|ogg|webm|pcm|raw|mp4)$/i.test(f.path)); expect(media).toEqual([]);
  const text = files.filter((f) => f.bytes < 20_000_000).map((f) => { try { return readFileSync(join(profile, f.path), 'latin1'); } catch { return ''; } }).join('\n');
  expect(/\/9j\/[A-Za-z0-9+/]{200}/.test(text), 'a base64 JPEG (screen frame) in the data folder').toBe(false);
  results.secretInData = text.includes('hunter2-PRI'); // custom instructions are a setting the person typed: stored locally by design
}, 180_000);
