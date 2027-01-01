// QA driver (developer tool, not part of the app): PRI-03 network audit and hardware stress on this laptop.
//
//   node scripts/qa/live-audit.mjs [--phases=net,qwen,stt,all] [--out=test-results/qa]
//
// Phases (each reported separately; resource and connection samples are taken throughout by net-sample.ps1):
//   net   The built app in test mode (SPIDY_TEST=1, fresh profile, SPIDY_TEST_BRIDGE unset), idle 30 s with no consent,
//         then screen + control consent and idle 20 s more (screen capture running).
//   qwen  In that app: warm-up, then two "show me" guide tasks (Qwen3.5-2B through Ollama, observer running, no click is
//         allowed in guide mode). Planner turns timed from the app's own state.
//   stt   The speech engine (spidy-asr.exe) exactly as SpidyStt starts it (same exe, models, env), replaying the owner's recordings at
//         real-time pace through the live path. The microphone is not opened.
//   all   qwen and stt at the same time.
// Needs: npm run build; locks heavy + gpu + input taken by the caller. Writes only to --out (no audio, no screen images).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { _electron } from 'playwright-core';

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d}`).split('=').slice(1).join('=');
const PHASES = arg('phases', 'net,qwen,stt,all').split(',');
const OUT = resolve(arg('out', 'test-results/qa')); mkdirSync(OUT, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const samples = join(OUT, `samples-${stamp}.jsonl`), rootsFile = join(OUT, `roots-${stamp}.txt`), stopFile = join(OUT, `stop-${stamp}`);
// The owner's recordings stay in the separate C:\SPIDY-STT workspace (local evaluation only, never copied or committed).
const DATASET = process.env.SPIDY_DATASET ?? 'C:\\SPIDY-STT\\dataset';
const ASR = resolve('resources', 'bin', 'spidy-asr.exe'), MODELS = resolve('resources', 'models', 'tinyasr');
const RECS = ['SPIDY_LIVE_20261211_163854', 'SPIDY_LIVE_20261211_163912', 'SPIDY_LIVE_20261211_164007'].map((r) => join(DATASET, 'audio', 'live_tests', `${r}.wav`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const marks = []; const mark = (what) => { marks.push({ at: Date.now(), what }); console.log(new Date().toISOString(), what); };
const roots = new Set(); const setRoot = (pid, on = true) => { if (on) roots.add(pid); else roots.delete(pid); writeFileSync(rootsFile, [...roots].join('\n')); };
writeFileSync(rootsFile, '');

// ---- DNS cache before (system-wide; Chromium on Windows resolves through the DNS Client service, so lookups are not owned by our PIDs)
const dnsCache = () => { try { return JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', 'Get-DnsClientCache | Select-Object -ExpandProperty Entry | Sort-Object -Unique | ConvertTo-Json'], { encoding: 'utf8' }) || '[]'); } catch { return []; } };
const dnsBefore = new Set(dnsCache());

// ---- sampler
const sampler = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/qa/net-sample.ps1', '-Roots', rootsFile, '-Out', samples, '-Stop', stopFile, '-Seconds', '1500', '-Interval', '1'], { stdio: 'ignore', windowsHide: true });
await sleep(3000);

// ---- the speech engine (TinyASR, spidy-asr.exe), launched exactly like src/main/spidy/voice.ts SpidyStt
function startStt() {
  const c = spawn(ASR, ['--models', MODELS], { cwd: resolve('resources', 'bin'), windowsHide: true, env: { ...process.env, SPIDY_ASR_THREADS: '4' } });
  setRoot(c.pid); const listeners = new Set(); c.stderr.on('data', () => {});
  createInterface({ input: c.stdout }).on('line', (l) => { let e; try { e = JSON.parse(l); } catch { return; } e.wall = Date.now(); for (const f of listeners) f(e); });
  const wait = (pred, ms) => new Promise((ok, no) => { const t = setTimeout(() => { listeners.delete(f); no(new Error('timeout')); }, ms); const f = (e) => { if (pred(e)) { clearTimeout(t); listeners.delete(f); ok(e); } }; listeners.add(f); });
  const send = (o) => c.stdin.write(`${JSON.stringify(o)}\n`);
  return { c, wait, send, on: (f) => listeners.add(f), off: (f) => listeners.delete(f) };
}
async function sttReplay(stt, label) {
  const out = [];
  for (const path of RECS) {
    const ev = []; const f = (e) => { if (e.type !== 'level') ev.push(e); }; stt.on(f);
    const t0 = Date.now(); const done = stt.wait((e) => e.type === 'file_done' && e.path === path, 300_000); stt.send({ op: 'file', path, realtime: true }); await done; stt.off(f);
    const sp = ev.find((e) => e.type === 'speaking'), p1 = ev.find((e) => e.type === 'partial'), fin = ev.filter((e) => e.type === 'final'), tim = ev.filter((e) => e.type === 'timing');
    const enc = tim.map((e) => e.encodeMs).sort((a, b) => a - b), lag = tim.map((e) => e.lagMs);
    out.push({ phase: label, file: path.split('\\').pop(), wallMs: Date.now() - t0, firstPartialMs: sp && p1 ? p1.t - sp.t : null, steps: tim.length, encodeMeanMs: enc.length ? Math.round(enc.reduce((a, b) => a + b, 0) / enc.length) : null, encodeP95Ms: enc.length ? enc[Math.floor(enc.length * 0.95)] : null, stepMeanMs: tim.length ? Math.round(tim.reduce((a, e) => a + e.stepMs, 0) / tim.length) : null, lagMaxMs: lag.length ? Math.max(...lag) : null, finals: fin.length, text: fin.map((e) => e.text ?? e.raw ?? '').join(' | ').slice(0, 160) });
  }
  return out;
}

// ---- the app
const profile = mkdtempSync(join(tmpdir(), 'spidy-qa-'));
const env = { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: profile }; for (const k of ['SPIDY_TEST_BRIDGE', 'SLIPSTREAM_TEST_BRIDGE', 'SLIPSTREAM_TEST', 'SLIPSTREAM_DATA']) delete env[k];
let app = null; const inApp = (f, a) => app.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)(globalThis.spidyTest, a), [f.toString(), a]);
async function guideTask(text, label) {
  const turns = []; let last = null, since = 0, run = 'idle'; const t0 = Date.now();
  await inApp((t, x) => { void t.instruct(x); }, text);
  while (Date.now() - t0 < 240_000) {
    const s = await inApp((t) => ({ run: t.state.run, status: t.state.status }));
    if (s.run !== last) { if (last === 'thinking') turns.push(Date.now() - since); since = Date.now(); last = s.run; }
    run = s.run; if (['done', 'failed', 'stopped'].includes(run) && Date.now() - t0 > 1500) break; await sleep(150);
  }
  const sess = await inApp((t) => t.agent.session && { state: t.agent.session.state, events: t.agent.session.events.map((e) => ({ at: e.at, kind: e.kind, text: String(e.text).slice(0, 140) })), answer: t.state.answer?.slice(0, 200), error: t.state.error });
  const obs = await inApp((t) => { const o = t.agent.observer; return o ? { state: o.state, frames: (o.frames?.length ?? o.ring?.length ?? null) } : null; }).catch(() => null);
  if (!['done', 'failed', 'stopped'].includes(run)) await inApp((t) => t.stopAll('QA time limit'));
  return { phase: label, task: text, totalMs: Date.now() - t0, end: run, plannerTurnsMs: turns, observer: obs, session: sess };
}

const result = { stamp, phases: PHASES, profile, qwen: [], stt: [], notes: [] };
try {
  mark('launch app');
  app = await _electron.launch({ args: ['.'], env }); setRoot(app.process().pid);
  // Every process the main process starts, with the calling code (node:child_process spawn / execFile / exec / fork).
  await app.evaluate(() => { const cp = process.mainModule.require('node:child_process'); globalThis.__qaSpawns = []; for (const k of ['spawn', 'execFile', 'exec', 'fork']) { const o = cp[k]; cp[k] = function (...a) { globalThis.__qaSpawns.push({ at: Date.now(), via: k, cmd: String(a[0]), args: Array.isArray(a[1]) ? a[1].map(String) : [], from: new Error().stack.split('\n').slice(2, 6).map((l) => l.trim()) }); return o.apply(this, a); }; } });
  await sleep(2000); result.electronVersion = await app.evaluate(() => process.versions.electron);
  result.switches = await app.evaluate(({ app }) => ['disable-features', 'enable-features', 'remote-debugging-port', 'inspect'].map((s) => [s, app.commandLine.getSwitchValue(s)]));
  result.spell = await app.evaluate(({ session }) => ({ enabled: session.defaultSession.isSpellCheckerEnabled(), languages: session.defaultSession.getSpellCheckerLanguages() }));
  mark('idle, no consent (30 s)'); await sleep(30_000);
  await inApp(async (t) => { await t.api.setConsent('screen', true); await t.api.setConsent('control', true); });
  mark('screen + control consent, idle (20 s)'); await sleep(20_000);
  const TASKS = ['show me where the Start button is', 'show me the clock on the taskbar'];
  if (PHASES.includes('qwen')) {
    mark('qwen warm-up'); result.qwen.push(await guideTask('show me the search box on the taskbar', 'qwen warm-up'));
    mark('qwen alone'); for (const x of TASKS) result.qwen.push(await guideTask(x, 'qwen alone'));
  }
  if (PHASES.includes('stt') || PHASES.includes('all')) {
    mark('stt load'); const stt = startStt(); const t0 = Date.now(); const ready = await stt.wait((e) => e.type === 'ready' || (e.type === 'error' && e.fatal), 240_000);
    result.sttLoad = { ms: Date.now() - t0, reported: ready.loadMs, rssMb: ready.rssMb, ok: ready.type === 'ready' };
    if (PHASES.includes('stt')) { mark('stt alone'); result.stt.push(...await sttReplay(stt, 'stt alone')); }
    if (PHASES.includes('all')) {
      mark('all together: stt replay + qwen guide tasks with observer');
      const [s, ...q] = await Promise.all([sttReplay(stt, 'all together'), (async () => { const r = []; for (const x of TASKS) r.push(await guideTask(x, 'all together')); return r; })()]);
      result.stt.push(...s); result.qwen.push(...q);
    }
    mark('stt shutdown'); stt.send({ op: 'shutdown' }); await sleep(3000); try { stt.c.kill(); } catch {} setRoot(stt.c.pid, false);
  }
  mark('idle after work (20 s)'); await sleep(20_000);
  result.spawns = await inApp(() => globalThis.__qaSpawns).catch(() => []); if (!result.spawns?.length) result.spawns = await app.evaluate(() => globalThis.__qaSpawns);
  result.procsAtEnd = execFileSync('powershell', ['-NoProfile', '-Command', `$r=${app.process().pid}; $all=Get-CimInstance Win32_Process; $t=@($r); $i=0; while($i -lt $t.Count){ $t += @($all | ? { $_.ParentProcessId -eq $t[$i] } | % { $_.ProcessId }); $i++ }; $all | ? { $t -contains $_.ProcessId } | Select ProcessId,ParentProcessId,Name,@{n='created';e={$_.CreationDate.ToString('HH:mm:ss.fff')}},CommandLine | ConvertTo-Json -Depth 3`], { encoding: 'utf8' });
} catch (e) { result.notes.push(`error: ${e.stack ?? e}`); console.error(e); }
finally {
  mark('close'); try { await app?.close(); } catch {}
  await sleep(2000); writeFileSync(stopFile, ''); await sleep(2500); try { sampler.kill(); } catch {}
  // What the app left in its profile (a spellcheck dictionary download would appear as *.bdic).
  try { const { readdirSync } = await import('node:fs'); result.profileFiles = readdirSync(profile, { recursive: true }).map(String).filter((f) => !/^(Cache|Code Cache|GPUCache|DawnGraphiteCache|DawnWebGPUCache|Shared Dictionary|blob_storage)\\/.test(f)); } catch {}
  result.profileHasDictionary = (result.profileFiles ?? []).some((f) => /\.bdic$/i.test(f));
  rmSync(profile, { recursive: true, force: true }); for (const f of [rootsFile, stopFile]) rmSync(f, { force: true });
}
result.dnsNew = dnsCache().filter((h) => !dnsBefore.has(h));
result.marks = marks;
// ---- summarise
const rows = existsSync(samples) ? readFileSync(samples, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l.replace(/^\uFEFF/, ''))) : [];
const local = (a) => /^(127\.|::1|0\.0\.0\.0|::$|\[::\]|::ffff:127\.)/.test(a) || a === '::' ;
const conns = new Map();
for (const r of rows) for (const c of r.conns ?? []) { const key = `${c.group}|${c.name}|${c.p}|${c.local}|${c.remote ?? ''}|${c.state ?? ''}`; if (!conns.has(key)) conns.set(key, { ...c, first: r.at, n: 0 }); conns.get(key).n++; }
const remoteOf = (c) => (c.remote ?? '').replace(/:\d+$/, '');
result.connections = [...conns.values()];
result.nonLocal = result.connections.filter((c) => c.p === 'tcp' && !local(remoteOf(c)) || (c.p === 'udp' && !local(c.local.replace(/:\d+$/, ''))));
const phaseOf = (at) => { let p = 'start'; for (const m of marks) if (m.at <= at) p = m.what; return p; };
const agg = {};
for (const r of rows) { const p = phaseOf(r.at); const a = (agg[p] ??= { n: 0, availMin: Infinity, availSum: 0, commitMax: 0, cpuSum: 0, cpuMax: 0, vramMax: 0, gpuMax: 0, pfMax: 0, spidyPrivMax: 0, ollamaWsMax: 0, commitLimit: r.commitLimitMb });
  a.n++; a.availMin = Math.min(a.availMin, r.availMb); a.availSum += r.availMb; a.commitMax = Math.max(a.commitMax, r.commitMb); a.cpuSum += r.cpu; a.cpuMax = Math.max(a.cpuMax, r.cpu); a.vramMax = Math.max(a.vramMax, r.vramMb); a.gpuMax = Math.max(a.gpuMax, r.gpuPct); a.pfMax = Math.max(a.pfMax, r.pagefilePct);
  a.spidyPrivMax = Math.max(a.spidyPrivMax, (r.procs ?? []).filter((q) => q.group === 'spidy').reduce((s, q) => s + q.privMb, 0)); a.ollamaWsMax = Math.max(a.ollamaWsMax, (r.procs ?? []).filter((q) => q.group === 'ollama').reduce((s, q) => s + q.wsMb, 0)); }
result.resources = Object.entries(agg).map(([phase, a]) => ({ phase, samples: a.n, availMinMb: a.availMin, availMeanMb: Math.round(a.availSum / a.n), commitMaxMb: a.commitMax, commitLimitMb: a.commitLimit, pagefileMaxPct: a.pfMax, cpuMeanPct: Math.round(a.cpuSum / a.n), cpuMaxPct: a.cpuMax, vramMaxMb: a.vramMax, gpuMaxPct: a.gpuMax, spidyPrivateMaxMb: a.spidyPrivMax, ollamaWsMaxMb: a.ollamaWsMax }));
result.processNames = [...new Set(rows.flatMap((r) => (r.procs ?? []).map((q) => `${q.group}:${q.name}`)))];
const file = join(OUT, `live-audit-${stamp}.json`); writeFileSync(file, JSON.stringify(result, null, 2));
console.log('\nprocesses seen:', result.processNames.join(', '));
console.log('non-local connections:', result.nonLocal.length ? result.nonLocal : 'none');
console.table(result.connections.map((c) => ({ group: c.group, name: c.name, p: c.p, local: c.local, remote: c.remote ?? '', state: c.state ?? '', samples: c.n })));
console.table(result.resources); console.table(result.qwen.map((q) => ({ phase: q.phase, task: q.task, totalMs: q.totalMs, end: q.end, turns: q.plannerTurnsMs.join(' ') })));
console.table(result.stt.map(({ text, ...s }) => s)); console.log('dns new entries:', result.dnsNew); console.log('written', file);
process.exit(0);
