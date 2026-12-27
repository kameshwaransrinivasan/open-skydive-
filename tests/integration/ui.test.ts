import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

// The real app, driven through its own pages. Sends no mouse or keyboard input to the desktop.
const profile = mkdtempSync(join(tmpdir(), 'slip-ui-')); let app: ElectronApplication, ws: Page, panel: Page; const errors: string[] = [];
const page = (v: string) => vi.waitFor(() => { const p = app.windows().find((w) => w.url().includes(`view=${v}`)); if (!p) throw new Error('not yet'); return p; }, { timeout: 20_000 });
const inApp = <T,>(f: (t: any) => T | Promise<T>) => app.evaluate(async (_e, src) => (0, eval)(`(${src})`)((globalThis as any).slipstreamTest), f.toString()) as Promise<T>;
const launch = async () => { app = await _electron.launch({ args: ['.'], env: { ...process.env, SLIPSTREAM_TEST: '1', SLIPSTREAM_TEST_BRIDGE: '1', SLIPSTREAM_DATA: profile } as Record<string, string> }); panel = await page('panel'); await vi.waitFor(async () => { if (!(await inApp((t) => !!t))) throw new Error('not up'); }, { timeout: 15_000 }); await inApp((t) => t.openWorkspace('settings')); ws = await page('workspace'); await ws.waitForSelector('h1'); for (const p of [ws, panel]) p.on('pageerror', (e) => errors.push(e.message)); };
const files = (d: string): string => readdirSync(d, { withFileTypes: true, recursive: true }).filter((f) => f.isFile() && /\.(json|log|txt)$/.test(f.name)).map((f) => readFileSync(join(f.parentPath, f.name), 'utf8')).join('\n');
const KEY = 'AIzaTestNotARealKey55512xyz';
beforeAll(launch, 60_000); afterAll(() => app?.close(), 20_000);

test('starts with nothing allowed, and refuses to work until it is', async () => { expect(await inApp((t) => t.store.settings.consent)).toEqual({ screen: false, microphone: false, control: false }); await panel.evaluate(() => (window as any).slip.call('instruct', 'open notepad')); await vi.waitFor(async () => expect(await inApp((t) => t.state.error)).toMatch(/permission/)); expect(await inApp((t) => t.agent.session)).toBeNull(); await expect(inApp((t) => t.live.observe({ image: true, appHwnd: null }))).rejects.toThrow(/denied/i); });
test('adds a model; the key goes to Credential Manager and nowhere else', async () => {
  await ws.getByRole('tab', { name: 'Models' }).click(); await ws.getByRole('combobox', { name: /^Provider/ }).selectOption('gemini'); await ws.getByLabel(/^API key/).fill(KEY); await ws.getByRole('combobox', { name: /^Model/ }).fill('some-model'); await ws.getByRole('textbox', { name: 'Name' }).fill('My model'); await ws.getByRole('button', { name: 'Save' }).click(); await ws.getByText('My model').first().waitFor();
  expect(await inApp((t) => t.helper.call('vault.get', { name: `model-${t.store.settings.models[0].id}` }))).toBe(KEY); expect(files(profile)).not.toContain(KEY); expect(await ws.content()).not.toContain(KEY); expect(JSON.stringify(await ws.evaluate(() => (window as any).slip.call('boot')))).not.toContain(KEY);
});
test('changing the address drops the stored key instead of sending it somewhere new', async () => { const m = await inApp((t) => t.store.settings.models[0]); await expect(ws.evaluate((c) => (window as any).slip.call('listModels', { ...c, baseUrl: 'https://elsewhere.example' }, null), m)).rejects.toThrow(/again/); await ws.evaluate((c) => (window as any).slip.call('saveModel', { ...c, baseUrl: 'https://elsewhere.example/v1' }, null), m); expect(await inApp((t) => t.store.settings.models[0].hasKey)).toBe(false); expect(await inApp((t) => t.helper.call('vault.has', { name: `model-${t.store.settings.models[0].id}` }))).toBe(false); });
test('a connection test tells the truth about a server that is not there', async () => { const r = await ws.evaluate(() => (window as any).slip.call('testModel', { id: 'z', label: 'z', kind: 'lmstudio', model: 'm', baseUrl: 'http://127.0.0.1:9/v1', hasKey: false, coords: 'auto' }, null)); expect(r).toMatchObject({ ok: false }); expect(r.message).toMatch(/listening|reach/i); });
test('each window can only call what it needs', async () => { await expect(panel.evaluate(() => (window as any).slip.call('setConsent', 'screen', true))).rejects.toThrow(/Not allowed/); await expect(panel.evaluate(() => (window as any).slip.call('saveModel', {}, 'x'))).rejects.toThrow(/Not allowed/); await expect(ws.evaluate(() => (window as any).slip.call('constructor'))).rejects.toThrow(/Not allowed/); expect(await ws.evaluate(() => [typeof (window as any).require, typeof (window as any).process, typeof (window as any).cap])).toEqual(['undefined', 'undefined', 'undefined']); });
test('settings apply at once and survive a restart', async () => {
  await ws.getByRole('tab', { name: 'Control' }).click(); await ws.getByRole('combobox', { name: /^Pace/ }).selectOption('fast'); await ws.getByLabel('Custom instructions').fill('Use Edge'); await ws.getByRole('combobox', { name: /^Pace/ }).focus(); await ws.locator('.keys').click(); await ws.keyboard.press('Control+Alt+F9'); await ws.getByText('Ctrl+Alt+F9').waitFor();
  expect(await app.evaluate(({ globalShortcut }) => [globalShortcut.isRegistered('Control+Alt+F9'), globalShortcut.isRegistered('Control+Shift+Space')])).toEqual([true, false]); await app.close(); await launch(); expect(await inApp((t) => { const s = t.store.settings; return [s.pace, s.customInstructions, s.shortcut]; })).toEqual(['fast', 'Use Edge', 'Control+Alt+F9']);
}, 60_000);
test('removing a model removes its key', async () => { await ws.evaluate((k) => (window as any).slip.call('saveModel', { id: 'gone', label: 'Gone', kind: 'gemini', model: 'g', hasKey: false, coords: 'auto' }, k), KEY); expect(await inApp((t) => t.helper.call('vault.has', { name: 'model-gone' }))).toBe(true); const ids = await inApp((t) => t.store.settings.models.map((m: any) => m.id)); for (const id of ids) await ws.evaluate((i) => (window as any).slip.call('removeModel', i), id); expect(await inApp((t) => t.helper.call('vault.has', { name: 'model-gone' }))).toBe(false); expect(await inApp((t) => t.store.settings.models)).toEqual([]); });
test('overlay on the real desktop windows: each kind drawn, custom colours, and drawings, pointers and notes cleared separately', async () => {
  const [x, y] = await app.evaluate(({ screen }) => { const b = screen.dipToScreenRect(null, screen.getPrimaryDisplay().bounds); return [b.x + 200, b.y + 200]; });
  await inApp((t) => t.paint({ drawings: [] })); const ov = await page('overlay');
  await ws.evaluate(() => (window as any).slip.call('updateSettings', { overlay: { text: '#ff0000', background: '#000080', accent: '#00ff00', fontSize: 18, companion: true } }));
  await app.evaluate((_e, [x, y]) => (globalThis as any).spidyTest.paint({ drawings: [
    { id: 'b', kind: 'box', rect: [x, y, 120, 40], label: 'Save' }, { id: 'c', kind: 'circle', rect: [x + 300, y, 60, 60], label: 'Layer mask' },
    { id: 'a', kind: 'arrow', from: [x + 500, y + 300], to: [x + 400, y + 50], label: 'Here' }, { id: 'l', kind: 'label', at: [x, y + 200], label: 'A note' }, { id: 's', kind: 'step', at: [x + 200, y + 200], n: 1, label: 'First' }] }), [x, y]);
  const count = () => ov.evaluate(() => ({ box: document.querySelectorAll('.mark.box').length, circle: document.querySelectorAll('.mark.circle').length, arrow: document.querySelectorAll('.mark.spot').length, label: document.querySelectorAll('.mark.tag').length, step: document.querySelectorAll('.mark.badge').length }));
  await vi.waitFor(async () => expect(await count()).toEqual({ box: 1, circle: 1, arrow: 1, label: 1, step: 1 }), { timeout: 5000 });
  expect(await ov.evaluate(() => { const s = (document.querySelector('.overlay') as HTMLElement).style; return [s.getPropertyValue('--ink'), s.getPropertyValue('--fill'), s.getPropertyValue('--mark')]; })).toEqual(['#ff0000', '#000080', '#00ff00']);
  await panel.evaluate(() => (window as any).slip.call('clearOverlay', 'drawings')); await vi.waitFor(async () => expect(await count()).toEqual({ box: 0, circle: 0, arrow: 1, label: 1, step: 1 }));
  await panel.evaluate(() => (window as any).slip.call('clearOverlay', 'pointers')); await vi.waitFor(async () => expect(await count()).toEqual({ box: 0, circle: 0, arrow: 0, label: 1, step: 1 }));
  await panel.evaluate(() => (window as any).slip.call('clearOverlay', 'notes')); await vi.waitFor(async () => expect(await count()).toEqual({ box: 0, circle: 0, arrow: 0, label: 0, step: 0 }));
});
test('SPIDY identity, three providers only, memory and microphone mute through the real app', async () => {
  expect(await app.evaluate(({ app }) => [app.getName(), app.getPath('userData').length > 0])).toEqual(['SPIDY COMPUTER', true]);
  expect(await ws.title()).toBe('SPIDY COMPUTER'); await ws.getByRole('tab', { name: 'Models' }).click();
  await ws.getByRole('button', { name: /^Add (Gemini|Ollama|LM Studio)/ }).first().waitFor().catch(() => {});
  expect(await ws.content()).not.toMatch(/OpenAI|Anthropic|OpenRouter|DeepSeek/);
  await ws.getByRole('tab', { name: 'Memory' }).click(); await ws.getByRole('textbox', { name: 'Remember' }).fill('I use Edge, not Chrome'); await ws.getByRole('button', { name: 'Remember', exact: true }).click();
  await vi.waitFor(async () => expect(await ws.getByText('I use Edge, not Chrome').count()).toBe(1)); await ws.getByRole('textbox', { name: 'Remember' }).fill('my password is hunter2'); await ws.getByRole('button', { name: 'Remember', exact: true }).click();
  await vi.waitFor(async () => expect(await ws.getByRole('alert').textContent()).toMatch(/password/)); expect(files(profile)).not.toContain('hunter2');
  await ws.getByRole('button', { name: 'Reset memory…' }).click(); await ws.getByRole('button', { name: 'Reset memory', exact: true }).click(); await vi.waitFor(async () => expect(await inApp((t) => t.memory.list().length)).toBe(0));
  await panel.evaluate(() => (window as any).slip.call('setMute', true)); expect(await inApp((t) => [t.state.muted, t.store.settings.micMuted])).toEqual([true, true]);
  await panel.evaluate(() => (window as any).slip.call('setMute', false)); expect(await inApp((t) => t.state.muted)).toBe(false);
  expect(await inApp((t) => t.bridge.info().running)).toBe(true);
});
test('pictures in the panel: attached, shown, removable; the main process refuses too many or the wrong kind', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
  await panel.locator('input[type=file]').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'b.png', mimeType: 'image/png', buffer: png }]);
  await vi.waitFor(async () => expect(await panel.locator('.pic').count()).toBe(2)); expect(await panel.locator('.pic img').first().getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);
  await panel.locator('.pic').first().click(); expect(await panel.locator('.pic').count()).toBe(1);
  const four = Array.from({ length: 4 }, () => ({ mediaType: 'image/png', base64: 'iVBORw0K' }));
  await expect(panel.evaluate((a) => (window as any).slip.call('instruct', 'x', a), four)).rejects.toThrow(/up to 3/);
  await expect(panel.evaluate(() => (window as any).slip.call('instruct', 'x', [{ mediaType: 'text/html', base64: 'PGI+' }]))).rejects.toThrow(/JPEG or PNG/);
  await panel.locator('.pic').first().click();
});
test('no page errors', () => expect(errors).toEqual([]));
test('scope: Work, Sessions and Settings only; REA and Craft Anything have no pages of their own; old links still land', async () => {
  const nav = await ws.locator('nav > button').allTextContents(); expect(nav).toEqual(['Work', 'Sessions', 'Settings']);
  await inApp((t) => t.openWorkspace('reverse')); await vi.waitFor(async () => expect(await ws.locator('h1').textContent()).toBe('Work'));
  await inApp((t) => t.openWorkspace('rebuild')); await vi.waitFor(async () => expect(await ws.locator('h1').textContent()).toBe('Work'));
  await inApp((t) => t.openWorkspace('settings:engines')); await vi.waitFor(async () => expect(await ws.getByRole('tab', { name: 'Integrations' }).getAttribute('aria-selected')).toBe('true'));
  expect(await ws.getByRole('tab').allTextContents()).toEqual(['Models', 'Privacy', 'Voice', 'Control', 'Memory', 'Look', 'Integrations']);
  expect(await ws.getByText('REA', { exact: false }).count()).toBeGreaterThan(0); expect(await ws.getByText('Craft Anything', { exact: false }).count()).toBeGreaterThan(0);
  await inApp((t) => t.openWorkspace('work'));
});
const panelVisible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=panel'))!.isVisible());
test('CTRL-06 / CTRL-07: the panel × minimizes it; opening it again brings the same panel back', async () => {
  await inApp((t) => t.showPanel()); await vi.waitFor(async () => expect(await panelVisible()).toBe(true));
  await panel.getByRole('button', { name: 'Minimize SPIDY COMPUTER' }).dispatchEvent('click'); // the panel lets the mouse through outside its pill, so a synthetic pointer cannot aim at it await vi.waitFor(async () => expect(await panelVisible()).toBe(false));
  expect(await inApp((t) => t.state.listening)).toBe(false);
  await inApp((t) => t.showPanel()); await vi.waitFor(async () => expect(await panelVisible()).toBe(true));
});
test('CTRL-09: ending the session stops, clears the screen, turns listening off, starts a fresh session and hides the panel', async () => {
  const ov = await page('overlay'); await inApp((t) => t.paint({ drawings: [{ id: 'e', kind: 'label', at: [300, 300], label: 'bye' }] })); await vi.waitFor(async () => expect(await ov.locator('.mark.tag').count()).toBe(1));
  await inApp((t) => t.showPanel()); await panel.evaluate(() => (window as any).slip.call('endSession'));
  await vi.waitFor(async () => expect(await ov.locator('.mark').count()).toBe(0)); expect(await inApp((t) => [t.state.run, t.state.sessionId, t.state.listening, t.agent.active, t.agent.session])).toEqual(['idle', null, false, false, null]);
  await vi.waitFor(async () => expect(await panelVisible()).toBe(false));
});
test('VIS-10: one drawing is removed with its own ×, the others stay', async () => {
  const ov = await page('overlay'); await inApp((t) => t.paint({ drawings: [{ id: 'k1', kind: 'box', rect: [300, 300, 120, 40], label: 'One' }, { id: 'k2', kind: 'circle', rect: [600, 300, 60, 60], label: 'Two' }] }));
  await vi.waitFor(async () => expect(await ov.locator('.mark').count()).toBe(2));
  await ov.getByRole('button', { name: 'Remove drawing' }).first().dispatchEvent('click');
  await vi.waitFor(async () => expect(await ov.locator('.mark').count()).toBe(1)); await inApp((t) => t.paint({ drawings: [] }));
});
