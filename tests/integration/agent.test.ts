import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { requireIdle } from './idle';

// The whole app with a REAL model, real screen capture and real input, against our own fixture window.
// Needs an Ollama server with a vision model: SLIPSTREAM_OLLAMA (default http://127.0.0.1:11434) and SLIPSTREAM_MODEL (default qwen3-vl:2b).
const dir = mkdtempSync(join(tmpdir(), 'slip-e2e-')), file = join(dir, 'state.json'), out = resolve('test-results/agent'); mkdirSync(out, { recursive: true });
const TITLE = 'Slipstream test window'; let app: ElectronApplication, panel: Page, ws: Page, fx: ChildProcess;
const state = () => JSON.parse(readFileSync(file, 'utf8'));
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 12_000 });
const inApp = <T,>(f: (t: any, a: any) => T | Promise<T>, arg?: unknown) => app.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).slipstreamTest, a), [f.toString(), arg] as const) as Promise<T>;
const events = () => inApp((t) => t.agent.session?.events.map((e: any) => `${e.kind}${e.ok === false ? '!' : ''}: ${e.text}`) ?? []);
/** Pictures off is a real mode of the app; it also spares a small graphics card about 25 seconds a turn. */
const pictures = (on: boolean) => ws.evaluate((v) => (window as any).slip.call('updateSettings', { sendScreenshots: v }), on);
const settled = (ms = 90_000) => vi.waitFor(async () => { const r = await inApp((t) => (t.agent.active || !t.agent.session ? '' : t.agent.state)); if (!r) throw new Error('still working'); return r; }, { timeout: ms, interval: 200 });

beforeAll(async () => {
  requireIdle();
  fx = spawn(resolve('resources/bin/slipstream-fixture.exe'), [file, TITLE]);
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SLIPSTREAM_TEST: '1', SLIPSTREAM_DATA: join(dir, 'profile') } as Record<string, string> });
  ws = await page('workspace'); panel = await page('panel'); await ws.waitForSelector('h1');
  await ws.evaluate(async ([url, model]) => {
    const s = (window as any).slip; await s.call('setConsent', 'screen', true); await s.call('setConsent', 'control', true);
    await s.call('saveModel', { id: 'local', label: 'Local test model', kind: 'ollama', model, baseUrl: url, hasKey: false, coords: 'auto' }, null); await s.call('updateSettings', { cursorSpeed: 3, pace: 'fast', capture: 'app', captureApp: 'Slipstream test window' });
  }, [process.env.SLIPSTREAM_OLLAMA ?? 'http://127.0.0.1:11434', process.env.SLIPSTREAM_MODEL ?? 'qwen3-vl:2b']);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=workspace'))!.minimize());
}, 100_000);
afterAll(async () => { writeFileSync(join(out, 'last-session.json'), JSON.stringify(await inApp((t) => t.agent.session).catch(() => null), null, 2)); await app?.close(); fx?.kill(); }, 30_000);
afterEach(async (c) => { writeFileSync(join(out, `session-${c.task.name.replace(/\W+/g, '-').slice(0, 40)}.json`), JSON.stringify(await inApp((t) => t.agent.session).catch(() => null), null, 1)); });
beforeEach(async () => { await inApp(async (t, title) => { await t.agent.stop('reset'); t.agent.newSession(); const w = (await t.live.windows()).find((x: any) => x.title === title); await t.helper.act('focusWindow', t.helper.epoch, { hwnd: w.hwnd }); }, TITLE); }, 30_000);

test('captures the real screen, blacks out the password, and leaves our own panel out', async () => {
  await inApp((t) => t.showPanel()); await new Promise((r) => setTimeout(r, 700));
  const r = await inApp(async (t, title) => { const w = (await t.live.windows()).find((x: any) => x.title === title); await t.helper.act('focusWindow', t.helper.epoch, { hwnd: w.hwnd }); const a = Date.now(), o = await t.live.observe({ image: true, appHwnd: null }); return { ms: Date.now() - a, jpeg: o.frame.jpeg, width: o.frame.width, height: o.frame.height, age: Date.now() - o.frame.at, active: o.active?.title, names: o.elements.map((e: any) => e.name), pw: o.elements.find((e: any) => e.password)?.rect, region: o.frame.region }; }, TITLE);
  expect(r.active).toBe(TITLE); expect(r.names).toContain('Apply'); expect(r.age).toBeLessThan(1500);
  // Read the pixels back: the password box must be black, the window around it must not be, and the panel must not show.
  const px = await panel.evaluate(async ({ jpeg, pw, region }) => { const i = new Image(); i.src = `data:image/jpeg;base64,${jpeg}`; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext('2d')!; c.drawImage(i, 0, 0); const at = (x: number, y: number) => { const d = c.getImageData(Math.round(((x - region[0]) / region[2]) * i.width), Math.round(((y - region[1]) / region[3]) * i.height), 1, 1).data; return d[0] + d[1] + d[2]; }; return { inside: at(pw[0] + pw[2] / 2, pw[1] + pw[3] / 2), above: at(pw[0] - 30, pw[1] - 12) }; }, { jpeg: r.jpeg, pw: r.pw, region: r.region });
  expect(px.inside).toBeLessThan(40); expect(px.above).toBeGreaterThan(300); console.log(`observe took ${r.ms} ms`);
});

test('one app only: the picture is that window and nothing else', async () => {
  const r = await inApp(async (t, title) => { const w = (await t.live.windows()).find((x: any) => x.title === title), o = await t.live.observe({ image: true, appHwnd: w.hwnd }); return { jpeg: o.frame.jpeg, width: o.frame.width, height: o.frame.height, rect: w.rect }; }, TITLE);
  expect(Math.abs(r.width / r.height - r.rect[2] / r.rect[3])).toBeLessThan(0.06); writeFileSync(join(out, 'window.jpg'), Buffer.from(r.jpeg, 'base64'));
});

test('a typed instruction makes the model press a real button', async () => {
  await pictures(true); const before = state().applied ?? 0; await panel.fill('input', 'Click the Apply button'); await panel.press('input', 'Enter');
  const end = await settled(); console.log(end, await events()); expect(state().applied ?? 0).toBeGreaterThan(before);
}, 120_000);

test('it fills in a field', async () => {
  await pictures(false); await inApp((t) => t.instruct('Type Ada Lovelace into the Name field')); const end = await settled(); console.log(end, await events()); await vi.waitFor(() => expect(state().name ?? '').toContain('Ada Lovelace'), { timeout: 3000 }); // the window writes its file a moment after the change
});

test('sending waits for a yes, and a no leaves it unsent', async () => {
  await pictures(false); const before = state().sent ?? 0; await inApp((t) => t.instruct('Click the Send message button')); await panel.waitForSelector('.ask', { timeout: 60_000 }); expect(state().sent ?? 0).toBe(before);
  await panel.screenshot({ path: join(out, 'confirm.png') }); await inApp((t) => t.api.answerConfirmation(t.state.confirmation.id, false)); await settled(); expect(state().sent ?? 0).toBe(before);
});

test('show me where: it draws, and clicks nothing', async () => {
  await pictures(false); const before = JSON.stringify(state()); await inApp((t) => t.instruct('Show me where the Dark mode switch is')); await vi.waitFor(async () => { const n = app.windows().find((w) => w.url().includes('view=overlay'))!; expect(await n.locator('.mark').count()).toBeGreaterThan(0); }, { timeout: 60_000 });
  const o = app.windows().find((w) => w.url().includes('view=overlay'))!; await o.screenshot({ path: join(out, 'overlay.png'), omitBackground: true }); await settled(); console.log(await events()); expect(JSON.stringify(state())).toBe(before);
});

test('spoken words become a real click: speech, model, screen, action, check', async () => {
  // Synthesised speech enters where microphone audio would; everything after that point is the shipped path.
  await pictures(false); const wav = join(dir, 'say.wav'); execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono'); $s.SetOutputToWaveFile('${wav}', $f); $s.Speak('click the apply button'); $s.Dispose()`]);
  const before = state().applied ?? 0, pcm = Buffer.concat([Buffer.alloc(16000), readFileSync(wav).subarray(44), Buffer.alloc(48000)]).toString('base64');
  await inApp(async (t, b64) => { await t.voice.start({ engine: 'windows', language: 'en-US' }); const all = Buffer.from(b64, 'base64'), t0 = Date.now(); for (let i = 0, n = 0; i < all.length; i += 1600, n++) { t.voice.push(all.subarray(i, i + 1600)); const d = t0 + n * 50 - Date.now(); if (d > 0) await new Promise((r) => setTimeout(r, d)); } }, pcm);
  await vi.waitFor(async () => { if (!(await inApp((t) => t.agent.session))) throw new Error('nothing was understood'); }, { timeout: 8000 }); await settled(); await inApp((t) => t.voice.stop()); console.log(await events());
  await vi.waitFor(() => expect(state().applied ?? 0).toBeGreaterThan(before), { timeout: 3000 });
});

test('Stop ends a running task at once', async () => { await pictures(false);
  void inApp((t) => { void t.instruct('Click Apply ten times'); }); await vi.waitFor(async () => { if (!(await inApp((t) => t.agent.active))) throw new Error('no'); }, { timeout: 5000 });
  const ms = await inApp(async (t) => { const a = Date.now(), all = t.stopAll('Stopped'); while (t.agent.state !== 'stopped') await new Promise((r) => setTimeout(r, 2)); const took = Date.now() - a; await all; return took; }); expect(ms).toBeLessThan(150); expect(await inApp((t) => t.agent.state)).toBe('stopped');
  const n = state().applied; await new Promise((r) => setTimeout(r, 800)); expect(state().applied).toBe(n); console.log(`stop took ${ms} ms`);
});
