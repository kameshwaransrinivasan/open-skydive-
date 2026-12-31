/**
 * The planner's output language: one command per line, run as soon as the line is complete, so acting starts while
 * the model is still writing. This parser is SPIDY COMPUTER's own.
 */
import type { Drawing } from '../../shared/types';
import { clearMarks } from '../../shared/marks';

/** `rel`: a point inside the control in percent of its width and height (`#12@25,30`), for canvases, sliders and maps. */
export type Target = { el: number; rel?: [number, number] } | { x: number; y: number };
/** What `clear` removes: pointers (kind 'pointer'), notes (kind 'label'), drawings (every other kind) or all of them. */
export type ClearWhat = 'all' | 'drawings' | 'pointers' | 'notes';
export type Command =
  | { op: 'open'; name: string } | { op: 'focus'; title: string } | { op: 'go'; url: string }
  | { op: 'click'; at: Target; button: 'left' | 'right' | 'middle'; count: number }
  | { op: 'move'; at: Target } | { op: 'drag'; from: Target; to: Target }
  | { op: 'scroll'; at: Target | null; dx: number; dy: number }
  | { op: 'type'; text: string; el?: number } | { op: 'set'; el: number; text: string }
  | { op: 'press'; keys: string } | { op: 'wait'; ms: number }
  | { op: 'hold'; key: string } | { op: 'release' }
  | ({ op: 'box' | 'circle'; at: { el: number } | { x: number; y: number; w: number; h: number }; label?: string } & Colours)
  | ({ op: 'arrow'; from: { x: number; y: number } | null; at: Target; label?: string } & Colours)
  | ({ op: 'label'; at: Target; text: string } & Colours) | ({ op: 'step'; n: number; at: Target; label?: string } & Colours)
  | ({ op: 'pointer'; at: Target; label?: string } & Colours) | { op: 'clear'; what: ClearWhat }
  /** Round 11: freehand ink through points on numbered controls (one control: a hand-drawn underline), and erasing one
   *  mark by its label, by the control it marks, or the last one (Skydive's annotation ink and erase). */
  | ({ op: 'ink'; at: Target[] } & Colours) | { op: 'erase'; label?: string; el?: number; last?: boolean }
  | { op: 'say' | 'answer' | 'ask' | 'note' | 'remember' | 'done' | 'fail'; text: string };

 /** Optional colours on a drawing: `circle #3 "File" red`, `label #3 "Here" text white bg black`. */
export interface Colours { color?: string; textColor?: string; background?: string }
const COLOURS: Record<string, string> = { red: '#ff3b30', green: '#34c759', blue: '#0a84ff', yellow: '#ffd60a', orange: '#ff9f0a', purple: '#bf5af2', pink: '#ff375f', white: '#ffffff', black: '#000000', grey: '#8e8e93', gray: '#8e8e93', cyan: '#32d2f5' };
function colours(words: string[]): Colours {
  const out: Colours = {}, hex = (w: string | undefined) => (w ? COLOURS[w.toLowerCase()] ?? (/^[0-9a-f]{6}$/i.test(w) ? `#${w.toLowerCase()}` : undefined) : undefined);
  for (let i = 0; i < words.length; i++) {
    const w = words[i].toLowerCase();
    if ((w === 'text' || w === 'fg') && hex(words[i + 1])) out.textColor = hex(words[++i]);
    else if ((w === 'bg' || w === 'background' || w === 'on') && hex(words[i + 1])) out.background = hex(words[++i]);
    else if (hex(w) && !out.color) out.color = hex(w);
  }
  return out;
}
const PLACEHOLDERS = new Set(['window title', 'new text', 'text', 'label', 'note', 'status', 'question', 'sentence', 'summary', 'reason', 'preference', 'your answer', 'your answer, one to four sentences', 'your own words']);
type Tok = { s: string } | { n: number; raw: string } | { id: number; rel?: [number, number] } | { w: string };
function lex(line: string): Tok[] | null {
  const out: Tok[] = []; const re = /\s*(?:"((?:[^"\\]|\\.)*)"|#(\d+)(?:@(\d{1,3}(?:\.\d+)?)[,/](\d{1,3}(?:\.\d+)?))?|(-?\d+(?:\.\d+)?)(?=[\s,]|$)|([^\s",]+))[\s,]*/y; let i = 0;
  while (i < line.length) {
    re.lastIndex = i; const m = re.exec(line); if (!m) return null; i = re.lastIndex;
    if (m[1] !== undefined) out.push({ s: m[1].replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c)) });
    else if (m[2]) out.push(m[3] !== undefined ? { id: +m[2], rel: [Math.min(100, +m[3]), Math.min(100, +m[4])] } : { id: +m[2] }); else if (m[5]) out.push({ n: +m[5], raw: m[5] }); else out.push({ w: m[6] });
  }
  return out;
}

export function parseLine(raw: string): Command | null {
  let line = raw.trim().replace(/^```\w*|```$/g, '').replace(/^(?:[-*•]|\d+[.)])\s+/, '').replace(/^`(.*)`$/, '$1').replace(/[“”]/g, '"').trim();
  if (!line) return null;
  const sp = line.search(/[\s(]/), op = (sp < 0 ? line : line.slice(0, sp)).toLowerCase().replace(/:$/, '');
  let rest = sp < 0 ? '' : line.slice(sp).trim(); if (rest.startsWith('(') && rest.endsWith(')')) rest = rest.slice(1, -1);
  const t = lex(rest); if (!t) return null;
  // On a drawing, six digits (`123456`) are a hex colour, not a coordinate: no screen is 100,000 pixels wide.
  const hexDigits = (x: Tok) => DRAW_OPS.has(op) && 'raw' in x && /^\d{6}$/.test(x.raw);
  const strs = t.flatMap((x) => ('s' in x ? [x.s] : [])), nums = t.flatMap((x) => ('n' in x && !hexDigits(x) ? [x.n] : [])), ids = t.flatMap((x) => ('id' in x ? [x.id] : [])), rels = t.flatMap((x) => ('id' in x ? [x.rel] : [])), words = t.flatMap((x) => ('w' in x ? [x.w] : 'raw' in x && hexDigits(x) ? [x.raw] : []));
  const pt = (i = 0): Target | null => (ids.length > i ? (rels[i] ? { el: ids[i], rel: rels[i]! } : { el: ids[i] }) : nums.length >= i * 2 + 2 ? { x: nums[i * 2], y: nums[i * 2 + 1] } : null);
  const text = strs[0] ?? (rest.startsWith('"') ? rest.slice(1) : rest), label = strs[0];
  // A small model can copy the command menu itself ("focus \"Window title\"", "done \"summary\""). Such a line is not a command.
  if (strs.some((x) => PLACEHOLDERS.has(x.trim().toLowerCase())) || /^(?:x y|#n|n)$/i.test(rest.trim())) return null;
  switch (op) {
    case 'open': return text ? { op, name: text } : null;
    case 'focus': case 'switch': return text ? { op: 'focus', title: text } : null;
    case 'go': case 'goto': case 'navigate': { const url = webAddress(strs[0] ?? words[0] ?? ''); return url ? { op: 'go', url } : null; }
    case 'click': case 'double': case 'right': {
      const at = pt(); if (!at) return null; const x = words.find((w) => /^x[23]$/i.test(w));
      const button = op === 'right' || words.includes('right') ? 'right' : words.includes('middle') ? 'middle' : 'left';
      return { op: 'click', at, button, count: op === 'double' || words.includes('double') ? 2 : x ? +x[1] : 1 };
    }
    case 'move': { const at = pt(); return at && { op, at }; }
    case 'drag': { const from = pt(0); const to = ids.length === 1 && nums.length >= 2 ? { x: nums[0], y: nums[1] } : pt(1); return from && to ? { op, from, to } : null; }
    case 'scroll': {
      const dir = words.find((w) => /^(up|down|left|right)$/i.test(w))?.toLowerCase();
      if (dir) { const amt = nums.at(-1) && (nums.length === 1 || nums.length === 3) ? Math.abs(nums.at(-1)!) : 480, px = amt <= 20 ? amt * 120 : amt; const at = ids.length ? { el: ids[0] } : nums.length >= 2 ? { x: nums[0], y: nums[1] } : null; return { op, at, dx: dir === 'left' ? -px : dir === 'right' ? px : 0, dy: dir === 'up' ? -px : dir === 'down' ? px : 0 }; }
      if (ids.length && nums.length >= 1) return { op, at: { el: ids[0] }, dx: nums.length > 1 ? nums[0] : 0, dy: nums.at(-1)! };
      if (nums.length >= 4) return { op, at: { x: nums[0], y: nums[1] }, dx: nums[2], dy: nums[3] };
      return nums.length ? { op, at: null, dx: nums.length > 1 ? nums[0] : 0, dy: nums.at(-1)! } : null;
    }
    case 'type': return strs.length ? { op, text: strs[0], ...(ids.length ? { el: ids[0] } : {}) } : null;
    case 'set': return ids.length && strs.length ? { op, el: ids[0], text: strs[0] } : null;
    case 'press': case 'key': { const k = (strs[0] ?? words.join('+') + (nums.length ? (words.length ? '+' : '') + nums[0] : '')).replace(/\s+/g, '').replace(/\+{2,}/g, '+').toLowerCase(); return k ? { op: 'press', keys: k } : null; }
    case 'wait': return { op, ms: Math.min(10_000, Math.max(0, nums[0] ?? 500)) };
    case 'hold': return words[0] && /^(mouse|shift|ctrl|control|alt)$/i.test(words[0]) ? { op, key: words[0].toLowerCase() } : null;
    case 'release': return { op };
    case 'box': case 'circle': case 'highlight': {
      const o = op === 'circle' ? 'circle' : 'box', k = colours(words);
      if (ids.length) return { op: o, at: { el: ids[0] }, label, ...k };
      if (o === 'circle' && nums.length === 3) return { op: o, at: { x: nums[0] - nums[2], y: nums[1] - nums[2], w: nums[2] * 2, h: nums[2] * 2 }, label, ...k };
      return nums.length >= 4 ? { op: o, at: { x: nums[0], y: nums[1], w: nums[2], h: nums[3] }, label, ...k } : null;
    }
    case 'point': case 'pointer': { const at = pt(); return at && { op: 'pointer', at, label, ...colours(words) }; }
    case 'arrow': { const k = colours(words); if (ids.length) return { op: 'arrow', from: null, at: { el: ids[0] }, label, ...k }; if (nums.length >= 4) return { op: 'arrow', from: { x: nums[0], y: nums[1] }, at: { x: nums[2], y: nums[3] }, label, ...k }; const at = pt(); return at && { op: 'arrow', from: null, at, label, ...k }; }
    case 'label': case 'note_on': { const at = pt(); return at && strs.length ? { op: 'label', at, text: strs[0], ...colours(words) } : null; }
    case 'step': { const at = ids.length ? { el: ids[0] } : nums.length >= 3 ? { x: nums[1], y: nums[2] } : null; return at ? { op, n: nums[0] ?? 1, at, label, ...colours(words) } : null; }
    case 'ink': case 'underline': case 'scribble': { const at = ids.map((id, i) => (rels[i] ? { el: id, rel: rels[i]! } : { el: id })); return at.length ? { op: 'ink', at: at.slice(0, 12), ...colours(words) } : null; }
    case 'erase': case 'remove': case 'unmark': { if (strs.length) return { op: 'erase', label: strs[0] }; if (ids.length) return { op: 'erase', el: ids[0] }; return /^(?:last|that|it)?$/i.test(words[0] ?? '') ? { op: 'erase', last: true } : null; }
    case 'clear': { const w = (words[0] ?? strs[0] ?? 'all').toLowerCase(); const what = CLEAR[w]; return what ? { op, what } : null; }
    case 'say': case 'answer': case 'ask': case 'note': case 'remember': case 'done': case 'fail': return { op, text };
  }
  return null;
}

/**
 * Turns streamed text into commands the moment each line ends. This parser is the schema every model action passes
 * before dispatch: a line that is not exactly one command of the grammar above (prose, JSON, a copied menu line, a
 * placeholder) is rejected and kept in `rejected` for feedback, never guessed at.
 * Within one reply an action that changes the screen or its text (open, focus, go, set, type, click) is taken once only:
 * an identical second copy is dropped into `duplicates` (a small model repeats lines; typing or submitting twice is harm).
 */
export class LineParser {
  private buf = ''; private taken = new Set<string>(); rejected: string[] = []; duplicates: string[] = [];
  push(chunk: string): Command[] { this.buf += chunk; const parts = this.buf.split('\n'); this.buf = parts.pop()!; return parts.flatMap((l) => this.one(l)); }
  end(): Command[] { const l = this.buf; this.buf = ''; return this.one(l); }
  /** Throws away an unfinished last line (the reply was cut off); returns it. */
  cut(): string { const l = this.buf; this.buf = ''; return l; }
  private one(l: string): Command[] {
    const s = l.trim(); if (!s || /^```\w*$/.test(s)) return []; const c = parseLine(s); if (!c) { this.rejected.push(s.slice(0, 400)); return []; }
    if (ONCE.has(c.op)) { const k = JSON.stringify(c); if (this.taken.has(k)) { this.duplicates.push(s.slice(0, 200)); return []; } this.taken.add(k); }
    return [c];
  }
}
const ONCE = new Set(['open', 'focus', 'go', 'set', 'type', 'click']);

/** What a reply looked like, for feedback to the model: stream signals from the adapter plus the parser's findings. */
export interface ReplyShape { commands: number; rejected: string[]; duplicates?: string[]; guard?: string | null; empty?: boolean }
/**
 * The one-line notes that go back to the model in "What happened" after a reply that was not (only) valid commands.
 * Empty, JSON, prose, cut-off and looping replies each get their own instruction, so the next reply can be corrected.
 */
export function replyFeedback(r: ReplyShape): string[] {
  const out: string[] = [];
  if (r.guard === 'repeat') out.push('Your last reply was cut off because it repeated the same line. Write a few short command lines only.');
  else if (r.guard === 'stray_think') out.push('Your last reply lost its format and was cut off. Write command lines only.');
  else if (r.guard) out.push('Your last reply was cut off because it ran too long; its unfinished last line was ignored. Write at most 6 short command lines.');
  if (r.empty || (!r.commands && !r.rejected.length && !r.guard)) out.push('Your reply was empty. Write the next command lines, or done "summary" if the screen shows the task is finished, or fail "reason".');
  else if (!r.commands && r.rejected.length) {
    const first = r.rejected[0];
    out.push(/^[[{]/.test(first) ? `Your reply was JSON ("${first.slice(0, 120)}"). JSON is not accepted: write plain command lines, one per line, like click #12.` : `Your reply was not valid commands: "${first.slice(0, 200)}". Reply with command lines only.`);
  }
  if (r.duplicates?.length) out.push(`You wrote "${r.duplicates[0]}" twice in one reply; it was done once only.`);
  return out;
}

/**
 * Repeated plans across turns. A turn's plan (its commands, without say/note/wait) is compared with the previous turn's,
 * keyed together with the screen it was planned for (the caller passes e.g. the active window title and control names).
 * `note` returns how many turns in a row planned exactly this on an unchanged screen: 1 the first time. The caller ends
 * the task, or tells the model, when it reaches its limit (e.g. 3): the model is stuck and nothing it does changes anything.
 */
export class PlanHistory {
  private last = ''; private n = 0;
  note(commands: Command[], screen = ''): number {
    const plan = commands.filter((c) => c.op !== 'say' && c.op !== 'note' && c.op !== 'wait');
    if (!plan.length) { this.last = ''; this.n = 0; return 0; }
    const k = `${screen}\u0000${JSON.stringify(plan)}`; this.n = k === this.last ? this.n + 1 : 1; this.last = k; return this.n;
  }
  reset() { this.last = ''; this.n = 0; }
}

const DRAW_OPS = new Set(['box', 'circle', 'highlight', 'arrow', 'point', 'pointer', 'label', 'note_on', 'step', 'ink', 'underline', 'scribble']);
const CLEAR: Record<string, ClearWhat> = { all: 'all', everything: 'all', screen: 'all', drawings: 'drawings', drawing: 'drawings', marks: 'drawings', pointers: 'pointers', pointer: 'pointers', notes: 'notes', note: 'notes', labels: 'notes' };

/**
 * A web address the browser may be sent to: http(s) URLs and bare host names (`youtube.com/@x/videos`). Returns the full
 * https URL, or null for anything else (file:, javascript:, data:, words with spaces, app names).
 */
export function webAddress(raw: string): string | null {
  const s = raw.trim(); if (!s || /\s/.test(s) || s.length > 2000) return null;
  if (/^https?:\/\//i.test(s)) { try { const u = new URL(s); return u.hostname.includes('.') || u.hostname === 'localhost' ? u.href : null; } catch { return null; } }
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return null; // another scheme (file:, javascript:, mailto:)
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i.test(s)) return null;
  try { return new URL(`https://${s}`).href; } catch { return null; }
}

/** The drawings left after `clear <what>`: the same groups as the panel's Clear drawings / pointers / notes buttons
 *  (drawings = box, circle, line; pointers = arrow, pointer; notes = label, step). */
export function afterClear(drawings: Drawing[], what: ClearWhat): Drawing[] { return clearMarks(drawings, what); }

export const DRAWS = new Set(['box', 'circle', 'arrow', 'label', 'step', 'pointer', 'clear', 'ink', 'erase']);
export const TALKS = new Set(['say', 'answer', 'ask', 'note', 'remember', 'done', 'fail']);
export const isAction = (c: Command) => !DRAWS.has(c.op) && !TALKS.has(c.op) && c.op !== 'wait';
export function describe(c: Command, name?: (el: number) => string): string {
  const at = (t: Target | null) => (!t ? '' : 'el' in t ? `“${name?.(t.el) || `#${t.el}`}”${t.rel ? ` at ${t.rel[0]}%,${t.rel[1]}%` : ''}` : `(${Math.round(t.x)}, ${Math.round(t.y)})`), short = (s: string) => (s.length > 60 ? s.slice(0, 60) + '…' : s).replace(/\n/g, ' ⏎ ');
  switch (c.op) {
    case 'open': return `Open ${c.name}`; case 'focus': return `Switch to ${c.title}`; case 'go': return `Go to ${c.url.replace(/^https:\/\//, '').replace(/\/$/, '')}`;
    case 'click': return `${c.count > 1 ? 'Double-click' : c.button === 'right' ? 'Right-click' : 'Click'} ${at(c.at)}`;
    case 'move': return `Move to ${at(c.at)}`; case 'drag': return `Drag ${at(c.from)} to ${at(c.to)}`;
    case 'scroll': return `Scroll ${c.dy > 0 ? 'down' : c.dy < 0 ? 'up' : c.dx > 0 ? 'right' : 'left'}`;
    case 'type': return `Type “${short(c.text)}”`; case 'set': return `Fill ${at({ el: c.el })} with “${short(c.text)}”`;
    case 'press': return `Press ${c.keys.split('+').map((k) => k[0].toUpperCase() + k.slice(1)).join('+')}`; case 'wait': return 'Wait';
    case 'hold': return `Hold ${c.key}`; case 'release': return 'Release';
    case 'box': case 'circle': case 'arrow': return `Point at ${at(('w' in c.at ? { x: c.at.x, y: c.at.y } : c.at) as Target)}`; case 'pointer': return `Point at ${at(c.at)}`;
    case 'label': case 'step': return `Mark ${at(c.at)}`; case 'ink': return `Draw on ${c.at.map((t) => at(t)).join(', ')}`;
    case 'erase': return c.label ? `Erase “${c.label}”` : c.el !== undefined ? `Erase the mark on ${at({ el: c.el })}` : 'Erase the last mark'; case 'clear': return c.what === 'all' ? 'Clear drawings' : `Clear ${c.what}`;
    default: return c.text;
  }
}
