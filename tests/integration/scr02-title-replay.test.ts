import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { LOCATE_ONE_SCHEMA, LOCATE_SYSTEM, locatePrompt, type Box } from '../../src/main/agent/compare';
import { unpadBox } from '../../src/main/agent/frame-pad';
import { createAdapter } from '../../src/main/providers';
import type { ModelConfig } from '../../src/shared/types';

/**
 * Offline replay (AGENT 3 investigation, not an acceptance test): on the padded frames the agent really sent in SCR-02 runs,
 * is the window's TITLE TEXT located more reliably than the whole window? Gated SPIDY_TITLE_REPLAY=run9,run10.
 */
const RUNS = (process.env.SPIDY_TITLE_REPLAY ?? '').split(',').filter(Boolean);
const cfg: ModelConfig = { id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', baseUrl: 'http://127.0.0.1:11434', hasKey: false, coords: 'norm1000' };
const PAD = { pad: 41, width: 1024, height: 576, outWidth: 1106, outHeight: 658 };
const TEXT = (t: string) => `Find the text "${t}" written in a window's title bar in this screenshot.\nCoordinates are on a 0-1000 grid over the image: 0 0 is the top-left corner, 1000 1000 the bottom-right. A box is [x1, y1, x2, y2] around that text.\nfound: true only if you see that exact text; box: its box (use [0, 0, 1, 1] when not found).`;
describe.runIf(RUNS.length > 0)('title-text vs window locate', () => {
  test('replay', async () => {
    const a = createAdapter(cfg), N = Number(process.env.SPIDY_REPLAY_N ?? 3), out: any[] = [];
    const ask = async (b64: string, text: string) => { const bs: Box[] = []; for (let s = 0; s < N; s++) { let r = ''; for await (const c of a.stream({ system: LOCATE_SYSTEM, messages: [{ role: 'user', text, images: [{ mediaType: 'image/png', base64: b64 }] }], schema: LOCATE_ONE_SCHEMA as any, temperature: 0.2, maxTokens: 80 })) if (c.type === 'text') r += c.text; try { const j = JSON.parse(r); if (j.found) bs.push(unpadBox(j.box, PAD)); } catch { /* skip */ } } if (bs.length * 2 <= N) return null; const m = (i: number) => bs.map((b) => b[i]).sort((p, q) => p - q)[Math.floor(bs.length / 2)]; return [m(0), m(1), m(2), m(3)] as Box; };
    for (const run of RUNS) {
      const j = JSON.parse(readFileSync(`test-results/scr02-agent-${run}.json`, 'utf8'));
      for (const c of j.p5final.runs[0].cases) {
        const e = readFileSync(`test-results/scr02-pairs-${run}/r0-case${c.k}-1-earlier.png`).toString('base64'), u = readFileSync(`test-results/scr02-pairs-${run}/r0-case${c.k}-2-current.png`).toString('base64');
        const dir = (d: number) => (Math.abs(d) <= 12 ? 'none' : d < 0 ? 'neg' : 'pos'), ex = c.expected, want = [ex.horizontal === 'none' ? 'none' : ex.horizontal === 'left' ? 'neg' : 'pos', ex.vertical === 'none' ? 'none' : ex.vertical === 'up' ? 'neg' : 'pos'];
        const row: any = { run, k: c.k, from: c.from.slice(0, 2), to: c.to.slice(0, 2), want };
        for (const [name, prompt] of [['window', locatePrompt('SPIDY test window', 'single')], ['title', TEXT('SPIDY test window')]] as const) {
          const b1 = await ask(e, prompt), b2 = await ask(u, prompt);
          const got = b1 && b2 ? [dir(b2[0] - b1[0]), dir(b2[1] - b1[1])] : null;
          row[name] = { b1, b2, got, ok: !!got && got[0] === want[0] && got[1] === want[1] };
        }
        out.push(row); console.log(JSON.stringify({ run, k: c.k, window: row.window.ok, title: row.title.ok, wb: [row.window.b1, row.window.b2], tb: [row.title.b1, row.title.b2] }));
      }
    }
    writeFileSync('C:/Users/kames/AppData/Local/Temp/claude/s/618850707313/scratchpad/a3/title-replay.json', JSON.stringify(out, null, 2));
    console.log('window ok', out.filter((r) => r.window.ok).length, 'title ok', out.filter((r) => r.title.ok).length, 'of', out.length);
    expect(out.length).toBeGreaterThan(0);
  }, 3_600_000);

  // Per frame: top-left corner error (grid units) of the whole-window box vs the title-bar box, against the measured rect.
  test.runIf(!!process.env.SPIDY_BAR_REPLAY)('title bar vs window, per frame', async () => {
    const a = createAdapter(cfg), N = Number(process.env.SPIDY_REPLAY_N ?? 3), out: any[] = [];
    const BAR = `Find the title bar of the window titled "SPIDY test window" in this screenshot: the strip along the top of that window with its title and its minimize, maximize and close buttons.\nCoordinates are on a 0-1000 grid over the image: 0 0 is the top-left corner, 1000 1000 the bottom-right. A box is [x1, y1, x2, y2]: left, top, right, bottom edges of that title bar (it is as wide as the window).\nfound: true only if you see it; box: its box (use [0, 0, 1, 1] when not found).`;
    const ask = async (b64: string, text: string) => { const bs: Box[] = []; for (let s = 0; s < N; s++) { let r = ''; for await (const c of a.stream({ system: LOCATE_SYSTEM, messages: [{ role: 'user', text, images: [{ mediaType: 'image/png', base64: b64 }] }], schema: LOCATE_ONE_SCHEMA as any, temperature: 0.2, maxTokens: 80 })) if (c.type === 'text') r += c.text; try { const j = JSON.parse(r); if (j.found) bs.push(unpadBox(j.box, PAD)); } catch { /* skip */ } } if (bs.length * 2 <= N) return null; const m = (i: number) => bs.map((b) => b[i]).sort((p, q) => p - q)[Math.floor(bs.length / 2)]; return [m(0), m(1), m(2), m(3)] as Box; };
    for (const run of RUNS) {
      const j = JSON.parse(readFileSync(`test-results/scr02-agent-${run}.json`, 'utf8'));
      for (const c of j.p5final.runs[0].cases) for (const [which, rect] of [['1-earlier', c.from], ['2-current', c.to]] as const) {
        const b64 = readFileSync(`test-results/scr02-pairs-${run}/r0-case${c.k}-${which}.png`).toString('base64');
        const truth = [Math.round((rect[0] / 1920) * 1000), Math.round((rect[1] / 1080) * 1000), Math.round(((rect[0] + rect[2]) / 1920) * 1000)];
        const w = await ask(b64, locatePrompt('SPIDY test window', 'single')), b = await ask(b64, BAR);
        const err = (x: Box | null) => (x ? [x[0] - truth[0], x[1] - truth[1], x[2] - truth[2]] : null);
        out.push({ run, k: c.k, which, truth, window: w, bar: b, wErr: err(w), bErr: err(b) }); console.log(JSON.stringify(out.at(-1)));
      }
    }
    writeFileSync('C:/Users/kames/AppData/Local/Temp/claude/s/618850707313/scratchpad/a3/bar-replay.json', JSON.stringify(out, null, 2));
    expect(out.length).toBeGreaterThan(0);
  }, 3_600_000);

});
