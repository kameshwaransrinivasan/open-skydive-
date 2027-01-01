import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { requireIdle } from './idle';

// VOI-08: the voice shortcut (default Ctrl+Shift+Space) starts and ends the spoken command session in the REAL app, with
// the REAL Parakeet STT sidecar (C:\SPIDY-STT, read only). The key press is a real Windows key event (SendInput through
// .NET SendKeys), so the global hotkey path is the one a person uses. Nothing is spoken: this checks start/stop of the
// session and the microphone, not recognition (that needs the owner; see docs/archive/REALTIME_VOICE_TEST_REPORT.md).
// Run: SPIDY_VOICE_SHORTCUT=1 npx vitest run tests/integration/voice-shortcut.test.ts --no-file-parallelism
const RUN = process.env.SPIDY_VOICE_SHORTCUT === '1';
const profile = mkdtempSync(join(tmpdir(), 'spidy-voi08-')); let app: ElectronApplication; const results: Record<string, unknown> = {};
const inApp = <T,>(f: (t: any, a: any) => T | Promise<T>, a?: unknown) => app.evaluate(async (_e, [src, x]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, x), [f.toString(), a] as const) as Promise<T>;
/** Ctrl+Shift+Space as real key events ("^+ " in SendKeys). */
const pressShortcut = () => { const r = spawnSync('powershell', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^+ ')"], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); };
const state = () => inApp((t) => ({ listening: t.state.listening, status: t.state.status, error: t.state.error, sttListening: t.stt?.listening ?? null, mode: t.stt?.listenMode ?? null }));

beforeAll(async () => {
  if (!RUN) return; requireIdle();
  app = await _electron.launch({ args: ['.'], env: { ...process.env, SLIPSTREAM_TEST: '1', SLIPSTREAM_TEST_BRIDGE: '1', SLIPSTREAM_DATA: profile } as Record<string, string> });
  await vi.waitFor(async () => { if (!(await inApp((t) => !!t))) throw new Error('not up'); }, { timeout: 20_000 });
  await inApp((t) => { t.store.update({ consent: { screen: false, microphone: true, control: false }, wakeWord: false, micMuted: false }); });
}, 60_000);
afterAll(async () => {
  if (!RUN) return; await inApp((t) => t.stt?.stop?.()).catch(() => {}); await app?.close().catch(() => {});
  mkdirSync('test-results', { recursive: true }); writeFileSync('test-results/voice-shortcut.json', JSON.stringify({ at: new Date().toISOString(), ...results }, null, 2));
}, 30_000);

test.runIf(RUN)('VOI-08: the shortcut is registered, starts the real STT session, and the second press ends it', async () => {
  const reg = await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Control+Shift+Space')); expect(reg).toBe(true);
  const found = await inApp((t) => !!t.stt?.engineFound); results.engineFound = found; expect(found, 'Parakeet STT at C:\\SPIDY-STT').toBe(true);
  expect((await state()).listening).toBe(false);
  const t0 = Date.now(); pressShortcut();
  const on = await vi.waitFor(async () => { const s = await state(); if (!s.listening || !s.sttListening) throw new Error(JSON.stringify(s)); return s; }, { timeout: 90_000, interval: 250 });
  results.start = { ms: Date.now() - t0, ...on }; expect(on.mode).toBe('command');
  await new Promise((r) => setTimeout(r, 1500));
  const t1 = Date.now(); pressShortcut();
  const off = await vi.waitFor(async () => { const s = await state(); if (s.listening || s.sttListening) throw new Error(JSON.stringify(s)); return s; }, { timeout: 15_000, interval: 100 });
  results.stop = { ms: Date.now() - t1, ...off }; expect(off.status).toMatch(/Voice session ended/);
}, 150_000);

test.runIf(RUN)('VOI-08: muted, the shortcut opens the panel and says why instead of opening the microphone', async () => {
  await inApp((t) => t.setMute(true)); pressShortcut();
  const s = await vi.waitFor(async () => { const x = await state(); if (!/muted/i.test(x.status)) throw new Error(JSON.stringify(x)); return x; }, { timeout: 10_000, interval: 100 });
  results.muted = s; expect(s.listening).toBe(false); expect(s.sttListening).toBe(false);
  await inApp((t) => t.setMute(false));
}, 30_000);

test.runIf(RUN)('PRI-02: the session wrote no audio file into the app data folder', () => {
  const files = readdirSync(profile, { recursive: true }).map(String); results.profileFiles = files;
  expect(files.filter((f) => /\.(wav|flac|mp3|ogg|webm|pcm|raw)$/i.test(f))).toEqual([]);
});
