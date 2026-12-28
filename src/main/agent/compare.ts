import { createHash } from 'node:crypto';
import type { Adapter, ChatChunk, ImagePart } from '../providers/types';
import { padFrame, unpadBox, type Padded } from './frame-pad';

/**
 * SCR-02: an earlier frame and the current frame compared by Qwen3.5-2B in ONE request (IMAGE 1 = earlier, IMAGE 2 = now),
 * answered as strict JSON (Ollama `format`), validated, and scored per field against the window bounds Windows measured.
 *
 * Why this exists (docs/SCR02_ROOT_CAUSE_REPORT.md): the first acceptance probe reused the planner's frame lead ("Act only
 * on this one"), split the two pictures across two messages, asked a YES/NO question with free text, and scored a move as
 * right when either axis matched. Qwen answered "NO, left" for a window that moved left and up.
 *
 * Qwen's answer is never replaced by the measurement: the measurement only decides whether the answer is accepted, and a
 * rejected answer gets ONE corrective request on the same two frames.
 */
export type Horizontal = 'left' | 'right' | 'none' | 'unknown';
export type Vertical = 'up' | 'down' | 'none' | 'unknown';
export interface FrameComparison { change_detected: boolean; object_identified: boolean; object: string; horizontal_direction: Horizontal; vertical_direction: Vertical; evidence: string }
export type Rect4 = [number, number, number, number];

export const COMPARE_SCHEMA = {
  type: 'object',
  properties: {
    change_detected: { type: 'boolean' },
    object_identified: { type: 'boolean' },
    object: { type: 'string' },
    horizontal_direction: { type: 'string', enum: ['left', 'right', 'none', 'unknown'] },
    vertical_direction: { type: 'string', enum: ['up', 'down', 'none', 'unknown'] },
    evidence: { type: 'string' },
  },
  required: ['change_detected', 'object_identified', 'object', 'horizontal_direction', 'vertical_direction', 'evidence'],
  additionalProperties: false,
} as const;

export type Parsed = { ok: true; value: FrameComparison } | { ok: false; kind: 'malformed' | 'contradictory'; why: string };
const H = ['left', 'right', 'none', 'unknown'], V = ['up', 'down', 'none', 'unknown'];

/** Strict parse: one JSON object, the six fields with their allowed values, and no contradictory combination. */
export function parseComparison(text: string): Parsed {
  let o: any; const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try { o = JSON.parse(t); } catch { return { ok: false, kind: 'malformed', why: 'not a JSON object' }; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, kind: 'malformed', why: 'not a JSON object' };
  const extra = Object.keys(o).filter((k) => !(k in COMPARE_SCHEMA.properties)); if (extra.length) return { ok: false, kind: 'malformed', why: `unexpected fields: ${extra.join(', ')}` };
  if (typeof o.change_detected !== 'boolean' || typeof o.object_identified !== 'boolean') return { ok: false, kind: 'malformed', why: 'change_detected and object_identified must be true or false' };
  if (typeof o.object !== 'string' || typeof o.evidence !== 'string') return { ok: false, kind: 'malformed', why: 'object and evidence must be text' };
  if (!H.includes(o.horizontal_direction) || !V.includes(o.vertical_direction)) return { ok: false, kind: 'malformed', why: 'a direction is not one of the allowed values' };
  const v = o as FrameComparison, moving = (d: string) => d !== 'none' && d !== 'unknown';
  if (!v.change_detected && (v.horizontal_direction !== 'none' || v.vertical_direction !== 'none')) return { ok: false, kind: 'contradictory', why: 'no change reported, but a direction is not none' };
  if (v.change_detected && v.horizontal_direction === 'none' && v.vertical_direction === 'none') return { ok: false, kind: 'contradictory', why: 'a change reported, but both directions are none' };
  if (!v.object_identified && (moving(v.horizontal_direction) || moving(v.vertical_direction))) return { ok: false, kind: 'contradictory', why: 'the window was not identified, yet a movement of it is reported' };
  const ev = v.evidence.toLowerCase(), says = (w: string) => new RegExp(`\\b${w}(?:ward)?\\b`).test(ev);
  const opp: Record<string, string> = { left: 'right', right: 'left', up: 'down', down: 'up' };
  for (const d of [v.horizontal_direction, v.vertical_direction]) if (moving(d) && says(opp[d]) && !says(d)) return { ok: false, kind: 'contradictory', why: `evidence says ${opp[d]} but the field says ${d}` };
  return { ok: true, value: v };
}

/** What the measured bounds say (screen pixels, x grows right, y grows down); moves of `tol` px or less count as none. */
export interface Expected { change: boolean; horizontal: Horizontal; vertical: Vertical; dx: number; dy: number }
export function expectedFromBounds(before: Rect4, after: Rect4, tol = 8): Expected {
  const dx = after[0] - before[0], dy = after[1] - before[1];
  const horizontal: Horizontal = Math.abs(dx) <= tol ? 'none' : dx < 0 ? 'left' : 'right', vertical: Vertical = Math.abs(dy) <= tol ? 'none' : dy < 0 ? 'up' : 'down';
  return { change: horizontal !== 'none' || vertical !== 'none', horizontal, vertical, dx, dy };
}

export type Verdict = 'correct' | 'incorrect' | 'incomplete' | 'malformed';
export interface Score { verdict: Verdict; fields: { valid: boolean; change: boolean; object: boolean; horizontal: boolean; vertical: boolean }; why: string[] }
/** Each field on its own. "unknown" on an axis that moved is incomplete; a wrong value anywhere is incorrect. */
export function scoreComparison(p: Parsed, e: Expected): Score {
  if (!p.ok) return { verdict: 'malformed', fields: { valid: false, change: false, object: false, horizontal: false, vertical: false }, why: [`${p.kind}: ${p.why}`] };
  const v = p.value, why: string[] = [];
  const fields = { valid: true, change: v.change_detected === e.change, object: v.object_identified, horizontal: v.horizontal_direction === e.horizontal, vertical: v.vertical_direction === e.vertical };
  if (!fields.change) why.push(`change_detected ${v.change_detected}, measured ${e.change}`);
  if (!fields.object) why.push('target window not identified');
  if (!fields.horizontal) why.push(`horizontal ${v.horizontal_direction}, measured ${e.horizontal} (dx ${e.dx})`);
  if (!fields.vertical) why.push(`vertical ${v.vertical_direction}, measured ${e.vertical} (dy ${e.dy})`);
  if (!why.length) return { verdict: 'correct', fields, why };
  const onlyUnknown = fields.change && fields.object && [['horizontal', v.horizontal_direction], ['vertical', v.vertical_direction]].every(([k, d]) => (fields as any)[k] || d === 'unknown');
  return { verdict: onlyUnknown ? 'incomplete' : 'incorrect', fields, why };
}

export const COMPARE_SYSTEM = 'You compare two screenshots of the same Windows desktop, taken at different times. Answer with the JSON object only.';
export interface CompareInput { earlier: ImagePart; current: ImagePart; target: string; ageS: number; bounds?: { earlier: Rect4; current: Rect4 } }
/** The comparison question. mode 'visual' gives only the two pictures; 'assisted' adds the window bounds Windows measured. */
export function comparePrompt(i: CompareInput, mode: 'visual' | 'assisted'): string {
  const lines = [
    `IMAGE 1 is the EARLIER screen (${i.ageS.toFixed(1)} s ago). IMAGE 2 is the CURRENT screen (now).`,
    `Target: the window titled "${i.target}". Find this same window in IMAGE 1 and in IMAGE 2.`,
    'Compare where the target window is on the screen in IMAGE 2 with where it was in IMAGE 1, using the screen edges and things that did not move as reference.',
    'Judge the two axes separately:',
    '- horizontal_direction: "left" if the window is farther left in IMAGE 2, "right" if farther right, "none" if at the same horizontal place, "unknown" if you cannot tell.',
    '- vertical_direction: "up" if the window is higher in IMAGE 2, "down" if lower, "none" if at the same height, "unknown" if you cannot tell.',
    '- change_detected: true if the window\'s position changed on either axis, false if it did not (then both directions are "none").',
    '- object_identified: true only if you found the target window in both images.',
    '- object: "target_window".',
    '- evidence: one short sentence about what you see in the two images.',
  ];
  if (mode === 'assisted' && i.bounds) {
    const r = (b: Rect4) => `left edge x=${b[0]}, top edge y=${b[1]}, width ${b[2]}, height ${b[3]}`;
    lines.push(`Trusted measurement from Windows, in screen pixels (x grows to the right, y grows downward): IMAGE 1: ${r(i.bounds.earlier)}. IMAGE 2: ${r(i.bounds.current)}. Check it against the images.`);
  }
  lines.push('Use only what the images show and the information given here.');
  return lines.join('\n');
}

export const sameImage = (a: ImagePart, b: ImagePart) => createHash('sha1').update(a.base64).digest('hex') === createHash('sha1').update(b.base64).digest('hex');

export interface Attempt { prompt: string; reply: string; parsed: Parsed; ms: number }
export interface CompareResult { attempts: Attempt[]; final: Parsed; score: Score | null; firstScore: Score | null; corrected: boolean }
/**
 * Asks Qwen to compare the two frames. In 'assisted' mode with `expected` (from the measured bounds), an answer that is malformed,
 * contradictory or disagrees with the measurement is rejected and asked ONCE more on the same frames; the retry says only
 * why it was rejected in general terms, never the measured directions. Without `expected`, only malformed or contradictory
 * answers are retried.
 */
export async function compareFrames(planner: Adapter, i: CompareInput, o: { mode: 'visual' | 'assisted'; temperature?: number; seed?: number; signal?: AbortSignal; expected?: Expected; retry?: boolean; maxTokens?: number }): Promise<CompareResult> {
  if (sameImage(i.earlier, i.current)) throw new Error('The earlier and current frames are the same picture; nothing to compare.');
  const prompt = comparePrompt(i, o.mode), attempts: Attempt[] = [];
  const ask = async (extra: string) => {
    const t = Date.now(); let reply = '';
    const messages = [{ role: 'user' as const, text: extra ? `${prompt}\n\n${extra}` : prompt, images: [i.earlier, i.current] }];
    for await (const c of planner.stream({ system: COMPARE_SYSTEM, messages, schema: COMPARE_SCHEMA as unknown as Record<string, unknown>, temperature: o.temperature, seed: o.seed, signal: o.signal, maxTokens: o.maxTokens ?? 160 }) as AsyncGenerator<ChatChunk>) if (c.type === 'text') reply += c.text;
    const a: Attempt = { prompt: extra ? `${prompt}\n\n${extra}` : prompt, reply, parsed: parseComparison(reply), ms: Date.now() - t }; attempts.push(a); return a;
  };
  const first = await ask(''), firstScore = o.expected ? scoreComparison(first.parsed, o.expected) : null;
  // Visual-only mode never learns from the measurement: only malformed or contradictory answers are asked again there.
  const rejected = (a: Attempt, s: Score | null) => !a.parsed.ok || (o.mode === 'assisted' && s !== null && s.verdict !== 'correct');
  let final = first, score = firstScore;
  if (o.retry !== false && rejected(first, firstScore) && !o.signal?.aborted) {
    const why = !first.parsed.ok ? `it was ${first.parsed.kind} (${first.parsed.why})` : 'it does not agree with the window positions Windows measured';
    final = await ask(`Your previous answer was rejected because ${why}. Look again at IMAGE 1 and IMAGE 2 and answer again, judging each axis separately.`);
    score = o.expected ? scoreComparison(final.parsed, o.expected) : null;
  }
  return { attempts, final: final.parsed, score, firstScore, corrected: attempts.length > 1 };
}

/** Request-level sampling for comparisons (the planner's global SAMPLING is unchanged). Chosen from docs/SCR02_PARAMETER_BENCHMARK.md. */
/** checkAgainst: when Windows reports the window's bounds, an answer that disagrees is located ONCE more (spec section 8); the retry never says which way it moved, and a second miss is a failure. */
/** retrySamples: the corrective request looks harder (5 locates per frame); it only runs when the first answer was rejected (scr02 agent run 1: the one miss was 3 inconsistent samples). */
/** pad: every frame gets a neutral margin of this fraction of its width before Qwen locates in it, so a window flush with the
 * screen edge still has a visible edge (frame-pad.ts; docs/FINAL_SCR02_REPORT.md). Boxes are mapped back to the frame's grid. */
export const COMPARE_SETTINGS: { method: 'locate'; layout: 'pair' | 'single'; samples: number; retrySamples: number; temperature: number; checkAgainst: boolean; pad: number } = { method: 'locate', layout: 'single', samples: 3, retrySamples: 5, temperature: 0.2, checkAgainst: true, pad: 0.04 };

// ------------------------------------------------------------------------------------------------- locate, then compare
/**
 * Second method, chosen after the parameter benchmark (docs/SCR02_PARAMETER_BENCHMARK.md): asked to JUDGE the movement
 * across two full-screen frames, Qwen3.5-2B mostly answered "same position" (visual) or "left, up" whatever the move
 * (assisted). Locating a named window in a picture (grounding: a box on the 0-1000 grid) is the task it does well, so here
 * Qwen returns the target window's box in IMAGE 1 and in IMAGE 2 (no measurement is given), and the change and directions
 * are derived from QWEN'S OWN boxes. The Windows bounds are used only to score the boxes and the derived answer.
 */
const BOX = { type: 'array', items: { type: 'integer', minimum: 0, maximum: 1000 }, minItems: 4, maxItems: 4 } as const;
export const LOCATE_PAIR_SCHEMA = { type: 'object', properties: { image1_found: { type: 'boolean' }, image1_box: BOX, image2_found: { type: 'boolean' }, image2_box: BOX }, required: ['image1_found', 'image1_box', 'image2_found', 'image2_box'], additionalProperties: false } as const;
export const LOCATE_ONE_SCHEMA = { type: 'object', properties: { found: { type: 'boolean' }, box: BOX }, required: ['found', 'box'], additionalProperties: false } as const;
export type Box = [number, number, number, number];
const okBox = (b: unknown): b is Box => Array.isArray(b) && b.length === 4 && b.every((n) => Number.isInteger(n) && n >= 0 && n <= 1000) && b[0] < b[2] && b[1] < b[3];
export const LOCATE_SYSTEM = 'You find windows in screenshots of a Windows desktop and give their position as a box on a 0-1000 grid. Answer with the JSON object only.';
export function locatePrompt(target: string, layout: 'pair' | 'single', ageS = 0): string {
  const grid = 'Coordinates are on a 0-1000 grid over each image: 0 0 is the top-left corner, 1000 1000 the bottom-right. A box is [x1, y1, x2, y2]: left, top, right, bottom edges of the whole window, title bar included.';
  return layout === 'pair'
    ? [`IMAGE 1 is the EARLIER screen (${ageS.toFixed(1)} s ago). IMAGE 2 is the CURRENT screen (now).`, `Find the window titled "${target}" in IMAGE 1 and, separately, in IMAGE 2. Locate it in each image on its own; do not assume it is in the same place.`, grid, 'image1_found / image2_found: true only if you see that window in that image; then image1_box / image2_box is its box in that image (use [0, 0, 1, 1] when not found).'].join('\n')
    : [`Find the window titled "${target}" in this screenshot.`, grid, 'found: true only if you see that window; box: its box (use [0, 0, 1, 1] when not found).'].join('\n');
}
/** Measured window bounds (screen px) on the same 0-1000 grid as Qwen's boxes. */
export const toGrid = (r: Rect4, screen: { width: number; height: number }): Box => [Math.round((r[0] / screen.width) * 1000), Math.round((r[1] / screen.height) * 1000), Math.round(((r[0] + r[2]) / screen.width) * 1000), Math.round(((r[1] + r[3]) / screen.height) * 1000)];
export const iou = (a: Box, b: Box) => { const w = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), h = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])), i = w * h, u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i; return u > 0 ? +(i / u).toFixed(3) : 0; };
/**
 * Direction tolerance on the 0-1000 grid (SCR-02, docs/FINAL_SCR02_REPORT.md). On every recorded padded comparison (runs 9-19,
 * 110 pairs) the reference edge of an axis that did NOT move came back within 22 units (p90 12), and an axis that DID move
 * changed by at least 45 (the smallest move used, 87 px). 30 sits in that gap. Moves smaller than it are not resolved by the
 * comparison: the measured move is then reported to the planner as unconfirmed, never as Qwen's answer.
 */
export const DIRECTION_TOL = 30;
/** An edge within this many grid units of the frame's border counts as lying on it (Qwen's border edges land 0-22 short). */
export const BORDER_BAND = 25;
/** The comparison derived from two located boxes: the reference edge moving more than `tol` grid units on an axis is a move. */
export function fromBoxes(b1: Box | null, b2: Box | null, tol = DIRECTION_TOL): FrameComparison {
  if (!b1 || !b2) return { change_detected: false, object_identified: false, object: 'target_window', horizontal_direction: 'unknown', vertical_direction: 'unknown', evidence: 'The window was not found in both images.' };
  // A window's position is its top-left corner (as Windows reports x, y); the far edges (right, bottom) are the least precise
  // part of Qwen's boxes in open screen. One exception, the same for every axis and position: when BOTH boxes lie on the
  // frame's far border on an axis (within BORDER_BAND), that shared border is the reference. A window flush with the right
  // screen edge got a right edge at 978-1000 but a left edge up to 187 units too far right (runs 10 and 19, case 4), which
  // turned a pure vertical move into "left". A box at the near border (0) already uses its start edge.
  const far = (k: 2 | 3) => b1[k] >= 1000 - BORDER_BAND && b2[k] >= 1000 - BORDER_BAND;
  const dx = far(2) ? b2[2] - b1[2] : b2[0] - b1[0], dy = far(3) ? b2[3] - b1[3] : b2[1] - b1[1];
  const h: Horizontal = Math.abs(dx) <= tol ? 'none' : dx < 0 ? 'left' : 'right', v: Vertical = Math.abs(dy) <= tol ? 'none' : dy < 0 ? 'up' : 'down';
  return { change_detected: h !== 'none' || v !== 'none', object_identified: true, object: 'target_window', horizontal_direction: h, vertical_direction: v, evidence: `Located at [${b1.join(', ')}] in IMAGE 1 and [${b2.join(', ')}] in IMAGE 2 (0-1000 grid): ${far(2) || far(3) ? 'window (right/bottom edge where both boxes lie on the far border, else top-left corner)' : 'top-left corner'} moved by (${Math.round(dx)}, ${Math.round(dy)}).` };
}
export interface LocateResult extends CompareResult { boxes: [Box | null, Box | null]; padded: boolean }
/**
 * Locates the target window in both frames ('pair': one request, IMAGE 1 then IMAGE 2; 'single': one request per frame) and
 * derives the comparison. A malformed answer or a window not found is asked once more. With `expected` and `checkAgainst`
 * (production with trusted bounds), a derived answer that disagrees with the measurement is located once more too; the retry
 * never says which way the window moved.
 */
export async function locateAndCompare(planner: Adapter, i: CompareInput, o: { layout: 'pair' | 'single'; samples?: number; retrySamples?: number; temperature?: number; seed?: number; signal?: AbortSignal; expected?: Expected; checkAgainst?: boolean; pad?: number }): Promise<LocateResult> {
  if (sameImage(i.earlier, i.current)) throw new Error('The earlier and current frames are the same picture; nothing to compare.');
  // Edge-safe framing: both frames padded the same way, or neither (a frame the decoder cannot read leaves both unpadded).
  let pads: [Padded, Padded] | null = null;
  if (o.pad && o.pad > 0) try { pads = [padFrame(i.earlier, o.pad), padFrame(i.current, o.pad)]; i = { ...i, earlier: pads[0].image, current: pads[1].image }; } catch { pads = null; }
  const back = (b: Box | null, k: 0 | 1): Box | null => (b && pads ? unpadBox(b, pads[k]) : b);
  const attempts: Attempt[] = [];
  const call = async (text: string, images: ImagePart[], schema: object) => { const t = Date.now(); let reply = ''; for await (const c of planner.stream({ system: LOCATE_SYSTEM, messages: [{ role: 'user', text, images }], schema: schema as Record<string, unknown>, temperature: o.temperature, seed: o.seed, signal: o.signal, maxTokens: 80 }) as AsyncGenerator<ChatChunk>) if (c.type === 'text') reply += c.text; return { reply, ms: Date.now() - t, text }; };
  const parse = (s: string): any => { try { return JSON.parse(s.trim()); } catch { return null; } };
  const once = async (extra: string, samples = o.samples ?? 1): Promise<[Box | null, Box | null, string]> => {
    if (o.layout === 'pair') {
      const r = await call(locatePrompt(i.target, 'pair', i.ageS) + extra, [i.earlier, i.current], LOCATE_PAIR_SCHEMA), j = parse(r.reply);
      const b1 = back(j?.image1_found === true && okBox(j.image1_box) ? j.image1_box : null, 0), b2 = back(j?.image2_found === true && okBox(j.image2_box) ? j.image2_box : null, 1);
      attempts.push({ prompt: r.text, reply: r.reply, ms: r.ms, parsed: j ? { ok: true, value: fromBoxes(b1, b2) } : { ok: false, kind: 'malformed', why: 'not a JSON object' } }); return [b1, b2, j ? '' : 'malformed'];
    }
    const one = async (img: ImagePart, k: 0 | 1) => { const r = await call(locatePrompt(i.target, 'single') + extra, [img], LOCATE_ONE_SCHEMA), j = parse(r.reply); return { r, b: back(j?.found === true && okBox(j.box) ? (j.box as Box) : null, k), bad: !j }; };
    // samples > 1 (single layout): each frame is located that many times and the component-wise median box is kept
    // (self-consistency over Qwen's own answers; a frame counts as found when most of its answers found it).
    const many = async (img: ImagePart, k: 0 | 1) => { const n = Math.max(1, samples), rs = []; for (let s = 0; s < n; s++) rs.push(await one(img, k)); const found = rs.map((x) => x.b).filter((b): b is Box => !!b);
      const med = (k: number) => { const v = found.map((b) => b[k]).sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
      return { r: { text: rs[0].r.text, reply: rs.map((x) => x.r.reply).join(' / '), ms: rs.reduce((t, x) => t + x.r.ms, 0) }, b: found.length * 2 > n ? ([med(0), med(1), med(2), med(3)] as Box) : null, bad: rs.every((x) => x.bad) }; };
    const a = await many(i.earlier, 0), b = await many(i.current, 1);
    attempts.push({ prompt: a.r.text, reply: `${a.r.reply} | ${b.r.reply}`, ms: a.r.ms + b.r.ms, parsed: a.bad || b.bad ? { ok: false, kind: 'malformed', why: 'not a JSON object' } : { ok: true, value: fromBoxes(a.b, b.b) } });
    return [a.b, b.b, a.bad || b.bad ? 'malformed' : ''];
  };
  let [b1, b2, bad] = await once(''); const first = attempts[0].parsed, firstScore = o.expected ? scoreComparison(first, o.expected) : null;
  const needs = bad || !b1 || !b2 || (o.checkAgainst && firstScore?.verdict !== 'correct');
  if (needs && !o.signal?.aborted) [b1, b2, bad] = await once(`\n\nYour previous answer was rejected because ${bad ? 'it was not valid JSON' : !b1 || !b2 ? 'the window was not found in both images' : 'it does not agree with the window positions Windows measured'}. Look again carefully.`, o.retrySamples ?? o.samples ?? 1);
  const final = attempts.at(-1)!.parsed;
  return { attempts, final, score: o.expected ? scoreComparison(final, o.expected) : null, firstScore, corrected: attempts.length > 1, boxes: [b1, b2], padded: !!pads };
}
