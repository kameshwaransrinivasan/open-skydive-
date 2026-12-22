import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { Craft } from '../../src/main/engines/craft';
import { Engines } from '../../src/main/engines/install';
import { Rea } from '../../src/main/engines/rea';
import type { Rebuild } from '../../src/shared/types';

// The real thing end to end: REA studies a tiny page, Craft Anything rebuilds it with the signed-in coding agent (uses its plan), then REA inspects the rebuild.
// Runs only when asked for: SLIPSTREAM_CRAFT=1
test.runIf(process.env.SLIPSTREAM_CRAFT)('REA → Craft → check → REA on the rebuild', async () => {
  const s = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Tip helper</title><body style="font:18px sans-serif;max-width:420px;margin:60px auto;background:#fff8ee"><h1>Tip helper</h1><label>Bill <input id="bill" type="number" value="100"></label><p><button id="ten">10%</button> <button id="twenty">20%</button></p><p id="out">Tip: 0</p><script>for(const [id,p] of [["ten",.1],["twenty",.2]])document.getElementById(id).onclick=()=>document.getElementById("out").textContent="Tip: "+(document.getElementById("bill").value*p).toFixed(2)</script></body></html>'); });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/`, dir = mkdtempSync(join(tmpdir(), 'slip-craft-')), out = resolve('test-results/craft'); mkdirSync(out, { recursive: true });
  const engines = new Engines(process.env.SLIPSTREAM_ENGINES ?? join(process.env.LOCALAPPDATA!, 'Slipstream', 'engines')), rea = new Rea(engines, join(dir, 'rea'), () => {}); const seen: string[] = []; const t0 = Date.now();
  const note = (r: Rebuild) => { const l = `${r.stage} / ${r.status} / running ${r.running}${r.waiting.length ? ` / waiting: ${r.waiting[0].kind} ${r.waiting[0].text.slice(0, 120)}` : ''}${r.error ? ` / error ${r.error}` : ''}`; if (seen.at(-1) !== l) { seen.push(l); console.log(`${Math.round((Date.now() - t0) / 1000)}s ${l}`); } writeFileSync(join(out, 'rebuild.json'), JSON.stringify(r, null, 2)); };
  const craft = new Craft(engines, join(dir, 'craft'), () => join(dir, 'projects'), note);
  try {
    const inv = await rea.start(url, 'How does it calculate the tip?', null).finished; expect(inv.status).toBe('done');
    const r = await craft.start({ target: url, request: 'Recreate this one-page tip helper as a single static HTML page with no framework, no dependencies and no build step. Keep it very small.', rounds: 1, from: inv }); expect(r.folder).toBeTruthy();
    const wait = async (f: (r: Rebuild) => boolean, ms: number) => { const end = Date.now() + ms; while (!f(craft.get(r.id))) { if (Date.now() > end) throw new Error(`timed out: ${seen.at(-1)}`); await new Promise((x) => setTimeout(x, 1000)); } return craft.get(r.id); };
    await wait((x) => x.stage !== 'study' || !x.running, 240_000); await craft.pause(r.id); const p = await wait((x) => !x.running, 120_000); expect(p.paused).toBe(true); console.log('paused');
    await craft.resume(r.id); const end = await wait((x) => !x.running, 900_000); console.log('END', JSON.stringify({ stage: end.stage, status: end.status, check: end.check, note: end.note })); expect(end.stage).toBe('ready');
    const app = craft.outputFolder(r.id, 'app'); console.log(app, readdirSync(app)); expect(existsSync(app)).toBe(true); const pv = await craft.preview(r.id), html = await (await fetch(pv)).text(); expect(html).toMatch(/tip/i);
    const again = await rea.start(pv, inv.question, null, r.id).finished; expect(again.status).toBe('done'); expect(again.projectId).toBe(r.id); expect(r.investigationId).toBe(inv.id);
  } finally { craft.close(); s.close(); writeFileSync(join(out, 'timeline.txt'), seen.join('\n')); }
}, 1_500_000);
