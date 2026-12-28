// Installs the built installer into a throwaway folder, starts the installed app, looks at it from outside, then uninstalls it.
import { spawn, spawnSync } from 'node:child_process'; import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';
const version = JSON.parse(readFileSync('package.json', 'utf8')).version, setup = resolve('release', `SPIDY-COMPUTER-Setup-${version}.exe`), base = mkdtempSync(join(tmpdir(), 'spidy-inst-')), dir = join(base, 'app'), wait = (ms) => new Promise((r) => setTimeout(r, ms)); let failed = false;
const check = (name, ok, extra = '') => { if (!ok) failed = true; console.log(ok ? 'PASS' : 'FAIL', name, extra); };
const t = Date.now(); spawnSync(setup, ['/S', `/D=${dir}`]); const exe = join(dir, 'SPIDY COMPUTER.exe'); check('installs without prompts', existsSync(exe), `${Math.round((Date.now() - t) / 1000)} s`);
check('no test program inside', !existsSync(join(dir, 'resources/bin/spidy-fixture.exe'))); check('notices included', existsSync(join(dir, 'resources/THIRD_PARTY_NOTICES.md')));
const env = { ...process.env, SPIDY_DATA: join(base, 'profile'), SPIDY_TEST: '1' }; const s = Date.now(), app = await _electron.launch({ executablePath: exe, args: [], env, timeout: 60_000 });
let ws; for (let i = 0; i < 200 && !(ws = app.windows().find((w) => w.url().includes('view=workspace'))); i++) await wait(100); await ws.waitForSelector('h1'); check('starts', true, `${Date.now() - s} ms to first page`);
check('test hooks are off in the installed app', await app.evaluate(() => globalThis.spidyTest === undefined && globalThis.slipstreamTest === undefined)); check('helper works', (await ws.evaluate(() => window.slip.call('openApps'))).length > 0);
check('Parakeet STT sidecar script included (the engine itself stays in C:\\SPIDY-STT)', existsSync(join(dir, 'resources/sidecars', 'spidy_stt_service.py')));
check('no speech output inside (Text-to-Speech is excluded)', !readdirSync(join(dir, 'resources'), { recursive: true }).some((f) => /tts|speech.?synth|piper|kokoro/i.test(String(f))));
check('no REA, Craft or Brain inside', !readdirSync(join(dir, 'resources'), { recursive: true }).some((f) => /(^|[\\/])(rea|craft|brain)([\\/._-]|$)|spidy-brain/i.test(String(f))));
check('no Python, models or audio inside the installer', !readdirSync(join(dir, 'resources'), { recursive: true }).some((f) => /\.(onnx|wav|npz)$|python\.exe$/i.test(String(f))));
const second = spawn(exe, ['--settings'], { env, stdio: 'ignore' }); const code = await Promise.race([new Promise((r) => second.on('exit', r)), wait(20_000).then(() => 'still running')]); check('a second start hands over to the first', code === 0, `exit ${code}`); if (code === 'still running') second.kill();
await app.close(); await wait(1500); spawnSync(join(dir, readdirSync(dir).find((f) => /^Uninstall/.test(f))), ['/S', `_?=${dir}`]); check('uninstalls', !existsSync(exe)); process.exit(failed ? 1 : 0);
