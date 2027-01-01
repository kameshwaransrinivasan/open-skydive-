// Installs the built installer into a throw-away folder, checks its files and model checksums, starts the installed speech
// engine on its own (it must load the packaged model), then uninstalls. Starting the whole app is opt-in (--launch): an
// installed app ignores SPIDY_DATA by design (Deep Audit #10), so it would run in this user's real profile (settings,
// sessions and memory are only read at start; Chromium writes its caches there).
import { spawn, spawnSync } from 'node:child_process'; import { createHash } from 'node:crypto'; import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';
const version = JSON.parse(readFileSync('package.json', 'utf8')).version, setup = resolve('release', `SPIDY-COMPUTER-Setup-${version}.exe`), base = mkdtempSync(join(tmpdir(), 'spidy-inst-')), dir = join(base, 'app'), wait = (ms) => new Promise((r) => setTimeout(r, ms)); let failed = false;
const check = (name, ok, extra = '') => { if (!ok) failed = true; console.log(ok ? 'PASS' : 'FAIL', name, extra); };
const t = Date.now(); spawnSync(setup, ['/S', `/D=${dir}`]); const exe = join(dir, 'SPIDY COMPUTER.exe'); check('installs without prompts', existsSync(exe), `${Math.round((Date.now() - t) / 1000)} s`);
check('no test program inside', !existsSync(join(dir, 'resources/bin/spidy-fixture.exe'))); check('notices included', existsSync(join(dir, 'resources/THIRD_PARTY_NOTICES.md')));
const man = JSON.parse(readFileSync(join(dir, 'resources/models/tinyasr/manifest.json'), 'utf8')), sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
check('speech engine included (spidy-asr.exe)', existsSync(join(dir, 'resources/bin/spidy-asr.exe')));
check('Tamil model files match their checksums', Object.entries(man.files ?? {}).length === 2 && Object.entries(man.files).every(([n, f]) => existsSync(join(dir, 'resources/models/tinyasr', n)) && sha(join(dir, 'resources/models/tinyasr', n)) === f.sha256), Object.keys(man.files ?? {}).join(', '));
check('model licence and notice included', existsSync(join(dir, 'resources/models/tinyasr/LICENSE')) && existsSync(join(dir, 'resources/models/tinyasr/NOTICE.md')));
check('no Python speech engine or Parakeet inside', !readdirSync(join(dir, 'resources'), { recursive: true }).some((f) => /\.py$|sidecars|parakeet/i.test(String(f))));
check('no speech output inside (Text-to-Speech is excluded)', !readdirSync(join(dir, 'resources'), { recursive: true }).some((f) => /tts|speech.?synth|piper|kokoro/i.test(String(f))));
check('no REA, Craft or Brain inside', !readdirSync(join(dir, 'resources'), { recursive: true }).some((f) => /(^|[\\/])(rea|craft|brain)([\\/._-]|$)|spidy-brain/i.test(String(f))));
check('no Python, loose models or audio inside the installer', !readdirSync(join(dir, 'resources'), { recursive: true }).some((f) => /\.(onnx|wav|npz|nemo)$|python\.exe$/i.test(String(f))));
const asr = join(dir, 'resources/bin/spidy-asr.exe'), eng = spawn(asr, ['--models', join(dir, 'resources/models/tinyasr')], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); let out = '';
const ready = await Promise.race([new Promise((r) => eng.stdout.on('data', (d) => { out += d; const l = out.split('\n').map((x) => { try { return JSON.parse(x); } catch { return null; } }).find((e) => e && (e.type === 'ready' || e.type === 'error')); if (l) r(l); })), wait(60_000).then(() => null)]);
check('installed speech engine loads the packaged Tamil model', ready?.type === 'ready' && ready.engine === 'tinyasr' && ready.lang === 'ta', ready ? `${ready.type} ${ready.loadMs ?? ''} ms ${ready.rssMb ?? ''} MB` : 'no answer in 60 s'); eng.stdin.write('{"op":"shutdown"}\n'); await wait(1000); eng.kill();
if (process.argv.includes('--launch')) {
  const env = { ...process.env, SPIDY_TEST: '1' }; const s = Date.now(), app = await _electron.launch({ executablePath: exe, args: [], env, timeout: 60_000 });
  let ws; for (let i = 0; i < 200 && !(ws = app.windows().find((w) => w.url().includes('view=panel'))); i++) await wait(100); await ws.waitForLoadState(); check('starts (panel shown)', true, `${Date.now() - s} ms to first page`);
  check('test hooks are off in the installed app', await app.evaluate(() => globalThis.spidyTest === undefined && globalThis.slipstreamTest === undefined)); check('helper works', (await ws.evaluate(() => window.slip.call('openApps'))).length > 0);
  const second = spawn(exe, ['--settings'], { env, stdio: 'ignore' }); const code = await Promise.race([new Promise((r) => second.on('exit', r)), wait(20_000).then(() => 'still running')]); check('a second start hands over to the first', code === 0, `exit ${code}`); if (code === 'still running') second.kill();
  await app.close(); await wait(1500);
} else console.log('NOT RUN starting the whole installed app (pass --launch; it uses this user\'s real profile)');
spawnSync(join(dir, readdirSync(dir).find((f) => /^Uninstall/.test(f))), ['/S', `_?=${dir}`]); check('uninstalls', !existsSync(exe)); process.exit(failed ? 1 : 0);