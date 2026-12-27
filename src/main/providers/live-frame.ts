import { randomInt } from 'node:crypto';

/**
 * Unpredictable test frames for the Live evaluation: a randomly chosen shape, colour and two-digit number, drawn into a
 * 640×360 bitmap (BGRA, the layout Electron's nativeImage takes). Nothing in a frame comes from the screen. Grading is
 * strict: the reply must name the right shape, the right colour and the right number, and must not name a second
 * shape or colour from the set (so a hedge such as "red and green" fails).
 */
export const SHAPES = ['circle', 'square', 'triangle', 'star', 'diamond', 'cross'] as const;
export const COLOURS = { red: [220, 30, 30], green: [30, 160, 60], blue: [30, 70, 220], yellow: [235, 195, 20], orange: [245, 125, 20], purple: [140, 50, 180] } as const;
export type Shape = (typeof SHAPES)[number]; export type Colour = keyof typeof COLOURS;
export interface FrameTruth { shape: Shape; colour: Colour; number: number }
export interface Frame { truth: FrameTruth; width: number; height: number; bgra: Buffer }

const pick = <T,>(a: readonly T[]) => a[randomInt(a.length)];
/** A new random frame description, different in every field from `avoid` (so two frames in a row cannot both be right by luck). */
export function randomTruth(avoid?: FrameTruth): FrameTruth {
  for (;;) { const t: FrameTruth = { shape: pick(SHAPES), colour: pick(Object.keys(COLOURS) as Colour[]), number: randomInt(10, 100) }; if (!avoid || (t.shape !== avoid.shape && t.colour !== avoid.colour && t.number !== avoid.number)) return t; }
}

const FONT: Record<string, string[]> = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'], 1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'], 3: ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'], 5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'], 7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], 9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};
const star = (cx: number, cy: number, r: number) => Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, k = i % 2 ? r * 0.42 : r; return [cx + k * Math.cos(a), cy + k * Math.sin(a)] as const; });
const inPoly = (x: number, y: number, p: readonly (readonly [number, number])[]) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };

export function inShape(shape: Shape, dx: number, dy: number, r: number, poly?: readonly (readonly [number, number])[]) {
  switch (shape) {
    case 'circle': return dx * dx + dy * dy <= r * r;
    case 'square': return Math.abs(dx) <= r * 0.82 && Math.abs(dy) <= r * 0.82;
    case 'diamond': return Math.abs(dx) + Math.abs(dy) <= r;
    case 'triangle': return dy >= -r && dy <= r * 0.8 && Math.abs(dx) <= ((dy + r) / (1.8 * r)) * r * 1.05;
    case 'cross': return (Math.abs(dx) <= r * 0.28 && Math.abs(dy) <= r) || (Math.abs(dy) <= r * 0.28 && Math.abs(dx) <= r);
    case 'star': return inPoly(dx, dy, poly ?? star(0, 0, r));
  }
}

export function drawFrame(truth: FrameTruth, width = 640, height = 360): Frame {
  const bgra = Buffer.alloc(width * height * 4), [R, G, B] = COLOURS[truth.colour], cx = width * 0.28, cy = height / 2, r = height * 0.36, poly = star(0, 0, r);
  const put = (x: number, y: number, [r1, g1, b1]: readonly number[]) => { const i = (y * width + x) * 4; bgra[i] = b1; bgra[i + 1] = g1; bgra[i + 2] = r1; bgra[i + 3] = 255; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(x, y, inShape(truth.shape, x - cx, y - cy, r, poly) ? [R, G, B] : [245, 245, 245]);
  const s = Math.floor(height / 15), digits = String(truth.number), w = digits.length * 5 * s + (digits.length - 1) * s, x0 = Math.round(width * 0.72 - w / 2), y0 = Math.round(cy - 3.5 * s);
  digits.split('').forEach((d, k) => FONT[d].forEach((row, ry) => [...row].forEach((bit, rx) => { if (bit === '1') for (let yy = 0; yy < s; yy++) for (let xx = 0; xx < s; xx++) put(x0 + k * 6 * s + rx * s + xx, y0 + ry * s + yy, [20, 20, 20]); })));
  return { truth, width, height, bgra };
}

const SHAPE_WORDS: Record<Shape, RegExp> = { circle: /\b(circle|circular|disc|disk)\b/i, square: /\bsquare\b/i, triangle: /\btriang/i, star: /\bstar\b/i, diamond: /\b(diamond|rhomb\w*)\b/i, cross: /\b(cross|plus)\b/i };
const COLOUR_WORDS: Record<Colour, RegExp> = { red: /\b(red|crimson|scarlet)\b/i, green: /\bgreen\b/i, blue: /\bblue\b/i, yellow: /\b(yellow|golden)\b/i, orange: /\borange\b/i, purple: /\b(purple|violet|magenta)\b/i };
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** Matches a number written as digits ("47", "4 7") or English words ("forty-seven"): spoken answers arrive as transcripts. */
export const saysNumber = (text: string, n: number) => new RegExp(`(^|[^0-9])${String(n).split('').join('[ ,.]?')}([^0-9]|$)`).test(text) || new RegExp(`\\b${n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `[- ]?${ONES[n % 10]}` : ''}`}\\b`, 'i').test(text);
export interface FrameGrade { ok: boolean; shape: boolean; colour: boolean; number: boolean }
export function gradeFrame(reply: string, t: FrameTruth): FrameGrade {
  const only = <K extends string>(words: Record<K, RegExp>, right: K) => words[right].test(reply) && !(Object.keys(words) as K[]).some((k) => k !== right && words[k].test(reply));
  const g = { shape: only(SHAPE_WORDS, t.shape), colour: only(COLOUR_WORDS, t.colour), number: saysNumber(reply, t.number) }; return { ...g, ok: g.shape && g.colour && g.number };
}
export const describeTruth = (t: FrameTruth) => `${t.colour} ${t.shape}, number ${t.number}`;
