// Opens the real app with a throwaway profile and photographs its own windows. Sends no mouse or keyboard input to the desktop.
import { _electron } from 'playwright-core';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const out = resolve(process.argv[2] ?? 'test-results/shots'), theme = process.argv[3] ?? 'light', data = join(out, `profile-${theme}`);
rmSync(data, { recursive: true, force: true }); mkdirSync(data, { recursive: true });
const app = await _electron.launch({ args: ['.'], colorScheme: null, env: { ...process.env, SPIDY_TEST: '1', SPIDY_DATA: data } }), errors = [];
const page = async (view) => {
  for (let i = 0; i < 100; i++) { const w = app.windows().find((p) => p.url().includes(`view=${view}`)); if (w) return w; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`no ${view} window; open: ${app.windows().map((w) => w.url())}`);
};
try {
  const ws = await page('workspace'), pn = await page('panel');
  for (const p of [ws, pn]) { p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && errors.push(m.text())); }
  await ws.waitForSelector('h1'); await ws.evaluate((t) => window.slip.call('updateSettings', { theme: t }), theme);
  for (const t of ['Model', 'Privacy', 'Voice', 'Control', 'Memory', 'Look', 'Integrations']) { await ws.getByRole('tab', { name: t }).click(); await ws.waitForTimeout(300); await ws.screenshot({ path: join(out, `${theme}-settings-${t}.png`) }); }
  for (const t of ['Work', 'Sessions']) { await ws.getByRole('button', { name: t, exact: true }).click(); await ws.waitForTimeout(300); await ws.screenshot({ path: join(out, `${theme}-${t.split(' ')[0]}.png`) }); }
  const state = (p) => app.evaluate(({ BrowserWindow }, s) => { const t = globalThis.spidyTest; Object.assign(t.state, s); BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('view=panel')).webContents.send('ev:panel', t.state); }, p);
  const base = { run: 'idle', status: '', listening: false, heard: null, muted: false, wake: '', confirmation: null, answer: '', error: '' };
  const shot = async (n, s) => { await state({ ...base, ...s }); await pn.waitForTimeout(600); await pn.screenshot({ path: join(out, `${theme}-panel-${n}.png`) }); };
  await pn.evaluate((c) => { document.documentElement.style.setProperty('background', c, 'important'); }, theme === 'dark' ? '#101317' : '#e9edf0');
  await shot('idle', {}); await shot('listening', { listening: true, heard: { committed: 'Chrome open', tentative: ' pannu', normalized: 'Chrome open pannu' } }); await shot('working', { run: 'acting', status: 'Click “Dark mode”' });
  await shot('confirm', { run: 'confirming', status: 'Waiting for your OK', confirmation: { id: 'x', title: 'Go ahead with this?', detail: 'Click “Send message” in Outlook. This sends or publishes something other people can see.' } });
  await shot('answer', { run: 'done', answer: 'Dark mode is under View, in the Appearance group. I circled it.' });
} finally {
  console.log(`${theme}: page errors:`, errors.length ? errors.slice(0, 8) : 'none'); await app.close();
}
