import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { COMPARE_SETTINGS, expectedFromBounds, LOCATE_ONE_SCHEMA, LOCATE_SYSTEM, locateAndCompare, locatePrompt } from '../../src/main/agent/compare';
import { createAdapter } from '../../src/main/providers';
import type { ModelConfig } from '../../src/shared/types';

/**
 * Offline replay for the SCR-02 corner weakness (AGENT 3 investigation; not an acceptance test): the real local Qwen3.5-2B
 * locates the test window in saved frames, as they were sent, and in copies padded by a neutral border. Gated SPIDY_SCR02_REPLAY=<dir>.
 */
const DIR = process.env.SPIDY_SCR02_REPLAY ?? '';
const cfg: ModelConfig = { id: 'q', label: 'Qwen3.5-2B', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', baseUrl: 'http://127.0.0.1:11434', hasKey: false, coords: 'norm1000' };
// Screen-pixel top-left of the window in each saved frame (DWM bounds, 1920 x 1080 screen), from the recorded move sequence.
const TRUTH: Record<string, [number, number]> = { 'r0-case0-1-earlier': [94, 80], 'r0-case0-2-current': [7, 0], 'r0-case1-1-earlier': [7, 0], 'r0-case1-2-current': [254, 120], 'r0-case3-1-earlier': [21, 0], 'r0-case4-1-earlier': [268, 120], 'r0-case5-1-earlier': [35, 0], 'r0-case6-1-earlier': [282, 120] };

describe.runIf(!!DIR)('SCR-02 corner replay', () => {
  test('locate in raw vs padded frames', async () => {
    const a = createAdapter(cfg), N = Number(process.env.SPIDY_REPLAY_N ?? 8), W = 1024, H = 576, P = Number(process.env.SPIDY_REPLAY_PAD ?? 41), out: any[] = [];
    for (const [name, [sx, sy]] of Object.entries(TRUTH)) {
      const tx = Math.round((sx / 1920) * 1000), ty = Math.round((sy / 1080) * 1000);
      for (const variant of (process.env.SPIDY_REPLAY_VARIANTS ?? 'raw,pad').split(',')) {
        const b64 = readFileSync(`${DIR}/${variant}/${name}.jpg`).toString('base64'), pw = variant === 'raw' ? W : W + 2 * P, ph = variant === 'raw' ? H : H + 2 * P, off = variant === 'raw' ? 0 : P;
        const boxes: number[][] = [];
        for (let s = 0; s < N; s++) {
          let reply = ''; for await (const c of a.stream({ system: LOCATE_SYSTEM, messages: [{ role: 'user', text: locatePrompt('SPIDY test window', 'single'), images: [{ mediaType: 'image/jpeg', base64: b64 }] }], schema: LOCATE_ONE_SCHEMA as any, temperature: 0.2, maxTokens: 80 })) if (c.type === 'text') reply += c.text;
          try { const j = JSON.parse(reply); if (j.found) { const m = (v: number, full: number, o: number, img: number) => Math.round((((v / 1000) * full - o) / img) * 1000); boxes.push([m(j.box[0], pw, off, W), m(j.box[1], ph, off, H), m(j.box[2], pw, off, W), m(j.box[3], ph, off, H)]); } else boxes.push([]); } catch { boxes.push([]); }
        }
        const errs = boxes.filter((b) => b.length).map((b) => Math.max(Math.abs(b[0] - tx), Math.abs(b[1] - ty)));
        const r = { name, variant, truth: [tx, ty], gross: errs.filter((e) => e > 40).length + boxes.filter((b) => !b.length).length, within12: errs.filter((e) => e <= 12).length, n: N, boxes };
        out.push(r); console.log(JSON.stringify({ name, variant, truth: r.truth, within12: r.within12, gross: r.gross, tl: boxes.map((b) => b.slice(0, 2).join(',')).join(' ') }));
      }
    }
    writeFileSync(`${DIR}/replay-${process.env.SPIDY_REPLAY_TAG ?? 'run'}.json`, JSON.stringify(out, null, 2));
    expect(out.length).toBeGreaterThan(0);
  }, 3_600_000);

  // The production comparison (agent/compare.ts locateAndCompare with COMPARE_SETTINGS) over saved pairs, padded vs not.
  test.runIf(!!process.env.SPIDY_REPLAY_PAIRS)('pairs through locateAndCompare', async () => {
    const a = createAdapter(cfg), pairs = String(process.env.SPIDY_REPLAY_PAIRS), out: any[] = [];
    // DWM top-left of the window per case, replaying the test's move rule from (87, 80) set → (94, 80) DWM (7 px invisible border).
    const seq = (start: [number, number], n: number) => { const s: [number, number][] = [start]; let [x, y] = start; for (let k = 0; k < n; k++) { const back = k % 2 === 1; x = Math.max(0, x - 7 + (back ? 240 : -240)) + 7; y = Math.max(0, y + (back ? 120 : -120)); s.push([x, y]); } return s; };
    const r0 = seq([94, 80], 10), r1 = seq(r0[10], 10);
    for (const pad of (process.env.SPIDY_REPLAY_PADS ?? '0,0.04').split(',').map(Number)) {
      let ok = 0, first = 0, n = 0;
      for (const [rep, pos] of [['r0', r0], ['r1', r1]] as const) for (let k = 0; k < 10; k++) {
        const e = `${pairs}/${rep}-case${k}-1-earlier.jpg`, c = `${pairs}/${rep}-case${k}-2-current.jpg`; let eb: Buffer, cb: Buffer; try { eb = readFileSync(e); cb = readFileSync(c); } catch { continue; }
        const b0 = [...pos[k], 560, 462] as [number, number, number, number], b1 = [...pos[k + 1], 560, 462] as [number, number, number, number], expected = expectedFromBounds(b0, b1);
        const r = await locateAndCompare(a, { earlier: { mediaType: 'image/jpeg', base64: eb.toString('base64'), width: 1024, height: 576 }, current: { mediaType: 'image/jpeg', base64: cb.toString('base64'), width: 1024, height: 576 }, target: 'SPIDY test window', ageS: 1 }, { layout: 'single', samples: COMPARE_SETTINGS.samples, retrySamples: COMPARE_SETTINGS.retrySamples, temperature: COMPARE_SETTINGS.temperature, expected, checkAgainst: true, pad });
        n++; if (r.score?.verdict === 'correct') ok++; if (r.firstScore?.verdict === 'correct') first++;
        out.push({ pad, rep, k, from: pos[k], to: pos[k + 1], padded: r.padded, first: r.firstScore?.verdict, verdict: r.score?.verdict, boxes: r.boxes, why: r.score?.why });
        console.log(JSON.stringify(out.at(-1)));
      }
      out.push({ pad, summary: { n, correct: ok, firstCorrect: first } }); console.log(JSON.stringify(out.at(-1)));
    }
    writeFileSync(`${DIR}/pairs-${process.env.SPIDY_REPLAY_TAG ?? 'run'}.json`, JSON.stringify(out, null, 2));
  }, 3_600_000);
});
