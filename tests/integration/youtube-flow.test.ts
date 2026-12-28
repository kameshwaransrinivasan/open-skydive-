import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { requireIdle } from './idle';
import type { UiElement, WindowInfo } from '../../src/shared/types';

// The owner's mandatory YouTube flow, end to end, in the REAL app: SPIDY COMPUTER with Qwen3.5-2B (local Ollama,
// qwen3.5:2b-q4_K_M) as its only model, a throw-away test profile, the real screen, mouse and keyboard, and the real Chrome.
// One task, given step by step as the person would type it (the voice session joins each step to the same task):
//   Chrome open pannu → YouTube open pannu → AI with Thiru channel open pannu → Last video play pannu → Vera video open pannu → SPIDY STOP
// Every step is checked independently of SPIDY's own reasoning: the window in front and Chrome's UI Automation tree, read
// through the native helper after the agent has finished the step. The newest upload is also read from the channel's own
// /videos page (one plain HTTPS request by this test, not by the app) and compared.
//
// Run (leave the computer alone, about 10–20 minutes; holds the GPU):
//   SPIDY_YOUTUBE=1 npx vitest run tests/integration/youtube-flow.test.ts
//   SPIDY_YOUTUBE_CHANNEL="AI with Thiru" (default) — the channel the flow asks for.
// Results: test-results/youtube-flow.json (every step: instruction, end state, ms, window title, the agent's events).
// Leaves Chrome open; the video SPIDY played is paused at the end (k, sent only to that YouTube window).
const RUN = process.env.SPIDY_YOUTUBE === '1';
const BASE = process.env.SPIDY_OLLAMA_URL ?? 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M';
const CHANNEL = process.env.SPIDY_YOUTUBE_CHANNEL ?? 'AI with Thiru';
const reachable = RUN && (() => { try { const r = spawnSync('curl', ['-s', '-m', '3', `${BASE}/api/tags`], { encoding: 'utf8' }); return r.status === 0 && r.stdout.includes(MODEL); } catch { return false; } })();
const dir = mkdtempSync(join(tmpdir(), 'spidy-youtube-')), out = resolve('test-results');
const report: Record<string, any> = { at: new Date().toISOString(), model: MODEL, channel: CHANNEL, steps: [] as unknown[] };
let app: ElectronApplication;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const inApp = <T,>(f: (t: any, a: any) => T | Promise<T>, arg?: unknown) => app.evaluate(async (_e, [src, a]) => (0, eval)(`(${src})`)((globalThis as any).spidyTest, a), [f.toString(), arg] as const) as Promise<T>;
const events = () => inApp((t) => t.agent.session?.events.map((e: any) => `${e.kind}${e.ok === false ? '!' : ''}: ${String(e.text).slice(0, 200)}`) ?? []) as Promise<string[]>;
const windows = () => inApp((t) => t.helper.call('windows')) as Promise<WindowInfo[]>;
const front = async () => (await windows()).find((w) => w.foreground) ?? null;
const elementsOf = async (hwnd: number) => ((await inApp((t, h) => t.helper.call('elements', { hwnd: h }), hwnd)) as { elements: UiElement[] }).elements;
const pageTitle = (w: WindowInfo | null) => (w?.title ?? '').replace(/\s+-\s+Google Chrome$/, '').replace(/\s+-\s+YouTube$/, '').trim();
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const isChrome = (w: WindowInfo | null) => !!w && /^chrome$/i.test(w.process);

/**
 * One step: hand the words to SPIDY like typed text, wait until the agent has started on them and then finished (or
 * asked something), then let `check` read the real screen. Nothing here clicks or types for the agent.
 */
async function step(name: string, say: string, check: (w: WindowInfo | null, els: UiElement[]) => Promise<Record<string, unknown>> | Record<string, unknown>, ms = 300_000) {
  const before = (await events()).length, t0 = Date.now();
  await inApp((t, a) => t.instruct(a, { via: 'text' }), say);
  // Started: the agent is busy, or new events are in (a quick done also counts).
  await vi.waitFor(async () => { const busy = await inApp((t) => !!t.agent.active); if (!busy && (await events()).length <= before) throw new Error('not started'); }, { timeout: 30_000, interval: 250 }).catch(() => {});
  const end = await vi.waitFor(async () => { const r = await inApp((t) => (t.agent.active ? '' : t.agent.state || 'idle')); if (!r) throw new Error('still working'); return r as string; }, { timeout: ms, interval: 400 })
    .catch(async () => { await inApp(async (t) => { await t.agent.stop('Test step timed out'); }); return 'TIMED OUT'; });
  await sleep(1500); // the page settles after the last action (navigation, player start)
  const w = await front(), els = w ? await elementsOf(w.hwnd).catch(() => []) : [], ev = (await events()).slice(before);
  const checked = await check(w, els);
  const rec = { name, say, end, ms: Date.now() - t0, front: w ? { title: w.title, process: w.process } : null, taskId: await inApp((t) => t.agent.context?.id ?? null).catch(() => null), answer: await inApp((t) => t.state.answer || t.state.error || null), ...checked, events: ev };
  report.steps.push(rec); console.log(`${name}: ${end} in ${rec.ms} ms, front "${w?.title ?? ''}" ${JSON.stringify(checked)}`);
  return rec as typeof rec & Record<string, any>;
}

/** The newest upload as the channel's own /videos page lists it (first videoRenderer title), or null when it cannot be read. */
async function newestFromSite(channelUrl: string): Promise<string | null> {
  try {
    const r = await fetch(`${channelUrl.replace(/\/+$/, '').replace(/\/(?:featured|videos)$/, '')}/videos`, { headers: { 'accept-language': 'en-US,en;q=0.9' } });
    const html = await r.text(), i = html.indexOf('"videoRenderer"'), m = i >= 0 ? /"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(html.slice(i, i + 4000)) : null;
    return m ? JSON.parse(`"${m[1]}"`) : null;
  } catch { return null; }
}

describe.skipIf(!RUN || !reachable)('YouTube flow in the real app with Qwen3.5-2B and real Chrome', () => {
  beforeAll(async () => {
    requireIdle(); mkdirSync(out, { recursive: true });
    report.chromeOpenBefore = (() => { try { return execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Process chrome -ErrorAction SilentlyContinue | ? MainWindowHandle -ne 0).Count'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
    app = await _electron.launch({ args: ['.'], env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: join(dir, 'profile') } as Record<string, string> });
    const ws: Page = await page('workspace'); await page('panel');
    await ws.evaluate(async ([url, model]) => { const s = (window as any).slip; await s.call('setConsent', 'screen', true); await s.call('setConsent', 'control', true);
      await s.call('saveModel', { id: 'qwen35-2b', label: 'Qwen3.5-2B', kind: 'ollama', model, baseUrl: url, hasKey: false, coords: 'auto', local: { contextTokens: 8192, maxOutput: 512, keepAliveMin: 5 } });
      await s.call('updateSettings', { cursorSpeed: 2, pace: 'balanced', capture: 'display', sendScreenshots: true }); }, [BASE, MODEL] as const);
    report.models = await inApp((t) => t.store.settings.models.map((m: any) => ({ id: m.id, kind: m.kind, model: m.model, baseUrl: m.baseUrl })));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=workspace'))!.minimize());
    await inApp(async (t) => { await t.agent.stop('reset'); t.agent.newSession(); });
  }, 120_000);
  afterAll(async () => {
    // Pause what SPIDY played: k, sent only to a Chrome window showing a YouTube watch page.
    try { const w = await front(); if (isChrome(w) && / - YouTube - Google Chrome$/.test(w!.title)) await inApp((t, h) => t.helper.act('press', t.helper.epoch, { keys: 'k', bound: h }), w!.hwnd); } catch { /* nothing to pause */ }
    mkdirSync(out, { recursive: true }); writeFileSync(join(out, 'youtube-flow.json'), JSON.stringify(report, null, 2));
    await app?.close();
  }, 60_000);

  test('Chrome → YouTube → channel → latest video → another video → stop, each step verified on the real screen', async () => {
    expect(report.models).toEqual([{ id: 'qwen35-2b', kind: 'ollama', model: MODEL, baseUrl: BASE }]);

    // 1. Chrome in front.
    const s1 = await step('1 chrome', 'Hey Spidy, Chrome open pannu', (w) => ({ ok: isChrome(w) }));
    expect.soft(s1.ok, 'Chrome is in front').toBe(true);

    // 2. YouTube in that Chrome window: the title says YouTube and the page has YouTube's search box.
    const s2 = await step('2 youtube', 'YouTube open pannu', (w, els) => ({ ok: isChrome(w) && /YouTube/.test(w!.title) && els.some((e) => /^(?:Edit|ComboBox)$/.test(e.role) && /^search$/i.test(e.name.trim())) }));
    expect.soft(s2.ok, 'YouTube is open').toBe(true);

    // 3. The channel page: its name is the page title and the channel tabs are there; its address is read from the page.
    const s3 = await step('3 channel', `${CHANNEL} channel open pannu`, (w, els) => {
      const tabs = els.filter((e) => e.role === 'TabItem').map((e) => e.name.trim()), on = norm(pageTitle(w)) === norm(CHANNEL) && tabs.some((t) => /^videos$/i.test(t));
      return { ok: isChrome(w) && on, tabs };
    });
    expect.soft(s3.ok, `${CHANNEL} channel page is in front`).toBe(true);

    // 4. The newest video plays: a watch page whose channel byline is the channel; compared with the channel's own list.
    const s4 = await step('4 latest video', 'Last video play pannu', async (w, els) => {
      const byline = els.find((e) => e.role === 'Hyperlink' && /youtube\.com\/(?:@|channel\/)/i.test(e.value ?? '') && norm(e.name) === norm(CHANNEL));
      const player = els.some((e) => e.role === 'Button' && /^(?:pause|play)\b/i.test(e.name.trim()));
      const title = pageTitle(w), newest = byline?.value ? await newestFromSite(byline.value) : null;
      return { ok: isChrome(w) && !!byline && player && norm(title) !== norm(CHANNEL), title, channelUrl: byline?.value ?? null, newestOnChannel: newest, isNewest: newest ? norm(newest) === norm(title) : null };
    });
    expect.soft(s4.ok, 'a video of the channel is playing').toBe(true);
    expect.soft(s4.isNewest, `the video playing is the newest upload (${s4.newestOnChannel})`).not.toBe(false);

    // 5. Another video: a different watch page than step 4's.
    const s5 = await step('5 vera video', 'Vera video open pannu', (w, els) => {
      const player = els.some((e) => e.role === 'Button' && /^(?:pause|play)\b/i.test(e.name.trim())), title = pageTitle(w);
      return { ok: isChrome(w) && player && !!title && norm(title) !== norm(s4.title ?? '') && norm(title) !== norm(CHANNEL), title, previous: s4.title ?? null };
    });
    expect.soft(s5.ok, 'a different video is playing').toBe(true);

    // One task from the first words to the last.
    const ids = report.steps.map((s: any) => s.taskId).filter(Boolean); report.sameTask = ids.length ? new Set(ids).size === 1 : null;
    expect.soft(report.sameTask, 'every step joined the same task').not.toBe(false);

    // 6. Stop: the agent stops at once and nothing runs afterwards.
    const t0 = Date.now(); await inApp((t) => t.instruct('SPIDY STOP', { via: 'text' }));
    const stoppedMs = await vi.waitFor(async () => { if (await inApp((t) => !!t.agent.active)) throw new Error('still active'); return Date.now() - t0; }, { timeout: 5000, interval: 50 }).catch(() => null);
    const after = (await events()).length; await sleep(4000); const later = (await events()).length;
    report.stop = { stoppedMs, eventsAfterStop: later - after, state: await inApp((t) => t.agent.state) };
    console.log('6 stop', report.stop);
    expect.soft(stoppedMs, 'stopped within 5 s').not.toBeNull();
    expect.soft(later - after, 'no new actions after stop').toBe(0);

    report.passed = [s1, s2, s3, s4, s5].filter((s) => s.ok).length;
    expect(report.passed).toBe(5);
  }, 2_400_000);
});
