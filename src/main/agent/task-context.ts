/**
 * Short-term memory of the active task (docs/TASK_CONTEXT_DESIGN.md). It is separate from personal memory, and the two are
 * never mixed. Everything stays in memory; the session file gets it only through the session text when history is kept.
 *
 * What it does:
 * - Keeps the person's words as segments (raw and normalized side by side) with what the intent rules made of them.
 * - Follows the goal: the first `new` segment sets it, follow-ups extend it, and a follow-up within 2 minutes of the end
 *   continues the task.
 * - Applies corrections. A negated segment becomes `cancelled`, and its words stop counting as the person's words for the
 *   safety gate. Its pending actions are returned so the ledger can make them obsolete; done actions stay done.
 * - Records what verification found for each action (`setVerified`) and what app or page is in front (`setApp`/`updateApp`).
 * - Writes the prompt block Qwen sees every turn, capped at about 1,000 tokens.
 * - After Stop, new words start a new task (the old words must not be replayed); after done or failed, a follow-up within
 *   2 minutes continues the task.
 */

import type { ActionRecord } from './execution';
import { latinNames } from '../spidy/language';
export type { ActionRecord };

export type SegmentKind = 'new' | 'follow_up' | 'correction' | 'question' | 'stop' | 'incomplete';
export interface Segment { id: string; raw: string; normalized: string; source: 'voice' | 'text' | 'spidy'; state: 'partial' | 'stable' | 'final' | 'cancelled';
  kind: SegmentKind; command?: string; at: number; cancels?: string[] }
export type TaskStatus = 'listening' | 'planning' | 'acting' | 'observing' | 'waiting' | 'done' | 'failed' | 'stopped';
export interface ScreenElement { id: number; name: string; role: string; rect: number[] }
export interface ScreenState { at: number; frameSeq: number; elements: ScreenElement[] }
export interface AppState { hwnd?: number; title?: string; process?: string; url?: string }
export interface Correction { segmentId: string; cancelled: string[]; replacement?: string }
export interface PendingDecision { id: string; question: string; actionId?: string }
/** What checking the screen after an action found (fed by the orchestrator's verify step). `ok: null` means it could not be checked. */
/** Something the task opened from a list: the channel, or a video that played. The newest is the current selection. */
export interface Selection { kind: 'channel' | 'video' | 'item'; name: string; at: number }
export interface Verification { actionId: string; ok: boolean | null; detail: string; at: number }

/** What the intent rules decided about one stable clause (src/main/voice/intent.ts `classify`). */
export interface Classification { kind: SegmentKind; cancels?: string[]; replacement?: string; newTask?: boolean }
export interface Heard { raw: string; normalized: string; source?: Segment['source']; final?: boolean; at?: number; id?: string }
export interface Added {
  segment: Segment;
  /** True when this segment started a new task (the context was reset first). */
  started: boolean;
  /** Pending actions (planned or validated) of the segments this correction negated: make them obsolete in the ledger. */
  obsolete: string[];
  /** A running action that belongs to a negated segment: cancel it. Running actions of other segments keep running. */
  cancelRunning: string[];
  /** The same words were already heard in this task: nothing was added. */
  duplicate?: Segment;
}

export const FOLLOW_WINDOW_MS = 2 * 60_000;
export const CONTEXT_TOKENS = 1000;
/** Measured on Qwen3.5-2B with Tanglish task text: 2.82 characters a token (Phase 0). */
export const CHARS_PER_TOKEN = 2.8;
const FULL_SEGMENTS = 8, MAX_ACTIONS = 10, MAX_CHECKS = 6, MAX_VERIFIED = 50;
const ENDED: TaskStatus[] = ['done', 'failed', 'stopped'];
const key = (t: string) => t.toLowerCase().normalize('NFC').replace(/[\s.,!?;:'"“”-]+/g, ' ').trim();
const q = (t: string, n = 160) => `"${t.replace(/"/g, "'").replace(/\s+/g, ' ').trim().slice(0, n)}"`;

export class TaskContext {
  id = ''; goal = ''; segments: Segment[] = []; corrections: Correction[] = []; pending: PendingDecision[] = [];
  app: AppState = {}; screen: ScreenState | null = null; status: TaskStatus = 'listening';
  /** Verification results by action id, oldest first (at most 50 kept). */
  verified: Verification[] = [];
  /** When the task ended (done, failed or stopped); a follow-up within FOLLOW_WINDOW_MS continues it. */
  endedAt = 0;
  /** Window titles seen in front during this task, oldest first (at most 30): how a click is known to have opened something. */
  titles: string[] = [];
  /** Things the task picked and opened, oldest first: a channel, then each video played ("vera video" adds the next one). */
  selections: Selection[] = [];
  private n = 0; private tasks = 0; private ledger: () => ActionRecord[] = () => this.own; private own: ActionRecord[] = [];
  constructor(private now: () => number = Date.now) { this.reset(); }

  /** The ledger's records. execution.ts owns them; `attachLedger` makes this a live view instead of a copy. */
  get actions(): ActionRecord[] { return this.ledger(); }
  attachLedger(read: () => ActionRecord[]) { this.ledger = read; }
  setActions(a: ActionRecord[]) { this.own = a; this.ledger = () => this.own; }

  /** A task is going on, or ended less than 2 minutes ago: new words continue it. */
  isActive(at = this.now()): boolean {
    if (!this.goal && !this.segments.some((s) => s.state !== 'cancelled' && (s.kind === 'new' || s.kind === 'follow_up'))) return false;
    // The person said stop: whatever comes next is a new task, so the stopped task's words are never planned again.
    if (this.status === 'stopped') return false;
    return !ENDED.includes(this.status) || at - this.endedAt <= FOLLOW_WINDOW_MS;
  }
  reset() { this.id = `t${(++this.tasks).toString(36)}-${this.now().toString(36)}`; this.goal = ''; this.segments = []; this.corrections = []; this.pending = []; this.verified = []; this.status = 'listening'; this.endedAt = 0; this.own = []; this.titles = []; this.selections = []; }
  setStatus(s: TaskStatus) { this.status = s; this.endedAt = ENDED.includes(s) ? this.now() : 0; }
  /** The window (and page) being controlled now: replaces what was known. */
  setApp(a: AppState) { this.app = { ...a }; this.seen(a.title); }
  /** Part of it changed (a new URL in the same browser window): merges. */
  updateApp(a: Partial<AppState>) { this.app = { ...this.app, ...Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) }; this.seen(a.title); }
  private seen(t?: string) {
    const s = (t ?? '').replace(/\s+-\s+(?:Google Chrome|Microsoft\u200b? Edge|Mozilla Firefox|Brave)$/i, '').trim(); if (!s || this.titles.at(-1) === s) return;
    this.titles.push(s); if (this.titles.length > 30) this.titles.shift();
    // A click whose control name is now the page in front opened that thing: on YouTube a "<title> - YouTube" page after
    // clicking "<title>" is a video that plays (a channel page is recorded as the channel).
    const page = s.replace(/^\(\d+\)\s+/, '').replace(/\s+-\s+YouTube$/i, '').trim(), low = page.toLowerCase();
    const clicked = this.actions.filter((a) => a.kind === 'click' && a.state === 'done').map((a) => /“(.+)”/.exec(a.target)?.[1] ?? '').filter(Boolean);
    const hit = clicked.reverse().find((c) => { const n = c.toLowerCase(); return n === low || (n.length > 12 && (low.startsWith(n.slice(0, 40)) || n.startsWith(low.slice(0, 40)))); });
    // A bare site or placeholder title is a page still loading, not something opened (set 2, 31 Dec: "YouTube" was taken for a video).
    if (!hit || this.selections.at(-1)?.name === page || /^(?:youtube|google|new tab|untitled|loading\W*)$/i.test(page)) return;
    const channel = this.channelAsked();
    this.select(channel && channel.toLowerCase() === low ? 'channel' : /youtube/i.test(s) ? 'video' : 'item', page);
  }
  /** Record what was opened from a list (the orchestrator may call it directly when it knows; titles do it otherwise). */
  select(kind: Selection['kind'], name: string) { this.selections.push({ kind, name, at: this.now() }); if (this.selections.length > 20) this.selections.shift(); }
  /** Titles of the videos played in this task, oldest first ("vera video" must pick one not in this list). */
  played(): string[] { return this.selections.filter((x) => x.kind === 'video').map((x) => x.name); }
  /** The current selection: the newest thing opened from a list. */
  get selection(): Selection | undefined { return this.selections.at(-1); }
  /** The channel the person named in this task ("AI with Thiru channel open pannu"), newest first. */
  channelAsked(): string | undefined {
    for (const s of [...this.live()].reverse()) { const m = /^(?:hey\s+)?(?:spidy[,\s]+)?(.+?)\s+(?:youtube\s+)?channel\b/i.exec(s.normalized) ?? /\b(?:open|go to)\s+(?:the\s+)?(.+?)\s+channel\b/i.exec(s.normalized); if (m) return m[1].replace(/^(?:open|go to)\s+(?:the\s+)?/i, '').trim(); }
    return undefined;
  }
  /** The instruction being worked on now: the newest live segment (a correction counts by its replacement). */
  current(): string {
    const s = this.live().at(-1); if (!s) return this.goal;
    if (s.kind === 'correction') return this.corrections.find((c) => c.segmentId === s.id)?.replacement ?? s.normalized;
    return s.normalized;
  }
  /**
   * What checking the screen found after an action: `ok` true (it happened), false (it did not) or null (could not tell). A
   * later check of the same action replaces the earlier one. Shown to Qwen as "Checked:", so a follow-up plans from what is
   * really on the screen, not from what was meant to happen.
   */
  setVerified(actionId: string, ok: boolean | null, detail = '') {
    this.verified = this.verified.filter((v) => v.actionId !== actionId);
    this.verified.push({ actionId, ok, detail: detail.replace(/\s+/g, ' ').trim(), at: this.now() });
    if (this.verified.length > MAX_VERIFIED) this.verified.splice(0, this.verified.length - MAX_VERIFIED);
  }
  verification(actionId: string): Verification | undefined { return this.verified.find((v) => v.actionId === actionId); }
  setScreen(s: ScreenState | null) { this.screen = s; }
  ask(question: string, actionId?: string): PendingDecision { const d = { id: `d${++this.n}`, question, ...(actionId ? { actionId } : {}) }; this.pending.push(d); return d; }
  answered(id: string) { this.pending = this.pending.filter((d) => d.id !== id); }

  /** Adds one stable or final clause with what the rules made of it. `command` is Qwen's plain rewrite (a hint, never the record). */
  add(h: Heard, c: Classification, command?: string): Added {
    const at = h.at ?? this.now(), none = { obsolete: [], cancelRunning: [] };
    if (c.kind === 'incomplete' && !h.final) return { segment: this.make(h, c, at, command, 'partial'), started: false, ...none };
    // The same words twice (overlapping audio windows, a partial and then its final, a typed repeat): one segment.
    // A clause that starts a new task is never a duplicate of the old task's words: after Stop, saying it again must work.
    const starts = (c.kind === 'new' && (!!c.newTask || !this.isActive(at))) || ((c.kind === 'follow_up' || c.kind === 'question') && !this.isActive(at) && ENDED.includes(this.status));
    const k = key(h.normalized), dup = !starts && c.kind !== 'stop' && this.segments.find((s) => s.state !== 'cancelled' && key(s.normalized) === k && at - s.at < FOLLOW_WINDOW_MS);
    if (dup) { if (h.final && dup.state === 'stable') dup.state = 'final'; return { segment: dup, started: false, duplicate: dup, ...none }; }
    let started = false;
    if (starts) { if (this.segments.length) this.reset(); started = true; }
    if (ENDED.includes(this.status) && c.kind !== 'stop') { this.status = 'listening'; this.endedAt = 0; }
    const seg = this.make(h, c, at, command, h.final ? 'final' : 'stable');
    if ((c.kind === 'new' || c.kind === 'follow_up' || c.kind === 'question') && !this.goal) this.goal = command || h.normalized;
    // "YouTube vendam." and then "Google open pannu." as the next clause: that clause is the replacement.
    const open = this.corrections[this.corrections.length - 1];
    if ((c.kind === 'new' || c.kind === 'follow_up') && open && !open.replacement && at - (this.byId(open.segmentId)?.at ?? 0) < 8000) open.replacement = h.normalized;
    this.segments.push(seg);
    if (c.kind !== 'correction' || !c.cancels?.length) return { segment: seg, started, ...none };
    const cancelled = c.cancels.filter((id) => this.byId(id)); for (const id of cancelled) this.byId(id)!.state = 'cancelled';
    seg.cancels = cancelled; this.corrections.push({ segmentId: seg.id, cancelled, ...(c.replacement ? { replacement: c.replacement } : {}) });
    if (!this.goal || cancelled.some((id) => key(this.byId(id)!.command ?? this.byId(id)!.normalized) === key(this.goal))) this.goal = c.replacement || this.goal;
    const mine = this.actions.filter((a) => cancelled.includes(a.segmentId));
    return { segment: seg, started, obsolete: mine.filter((a) => a.state === 'planned' || a.state === 'validated').map((a) => a.id), cancelRunning: mine.filter((a) => a.state === 'running').map((a) => a.id) };
  }
  /** Sets Qwen's rewrite on a segment once it arrives (the rewrite runs after the rules, so it can come later). */
  setCommand(id: string, command: string) { const s = this.byId(id); if (s) { s.command = command; if (this.goal === s.normalized && this.segments.find((x) => x.kind === 'new' || x.kind === 'follow_up' || x.kind === 'question') === s) this.goal = command; } }
  byId(id: string) { return this.segments.find((s) => s.id === id); }
  /** Segments that still stand: not cancelled, not partial, not stop. */
  live(): Segment[] { return this.segments.filter((s) => s.state !== 'cancelled' && s.state !== 'partial' && s.kind !== 'stop'); }

  /**
   * The person's own words in this task for the safety gate (`GateContext.words`). Cancelled segments are left out: after
   * "YouTube vendam" a youtube.com address no longer counts as one the person named. Qwen's rewrites are never included.
   */
  personWords(): string {
    // A correction's own words name what it took back ("YouTube vendam, Google open pannu"): only its replacement counts.
    const own = (s: Segment) => s.kind !== 'correction' || !s.cancels?.length ? (s.raw && s.raw !== s.normalized ? [s.normalized, s.raw] : [s.normalized])
      : [this.corrections.find((c) => c.segmentId === s.id)?.replacement ?? ''].filter(Boolean);
    const said = this.live().flatMap(own), en = latinNames(said.join('\n'));
    // A site named in Tamil script ("யூடியூப்") is named all the same: its Latin name is added so the gate recognises it.
    return [...said, ...(en.length ? [en.join(' ')] : [])].join('\n');
  }

  /** The block Qwen gets every turn: about `maxTokens` at most. The last 8 segments in full, older ones on one line each. */
  promptBlock(maxTokens = CONTEXT_TOKENS): string {
    const segs = this.segments.filter((s) => s.state !== 'partial'), recent = segs.slice(-FULL_SEGMENTS), older = segs.slice(0, -FULL_SEGMENTS);
    const mark = (s: Segment) => (s.state === 'cancelled' ? ' (taken back)' : s.kind === 'correction' ? ' (correction)' : s.kind === 'question' ? ' (question)' : '');
    const full = (s: Segment) => `- ${s.id}${mark(s)}: ${q(s.normalized)}${s.raw && s.raw !== s.normalized ? ` (heard ${q(s.raw, 100)})` : ''}${s.command && key(s.command) !== key(s.normalized) ? ` = ${q(s.command, 100)}` : ''}`;
    const short = (s: Segment) => `- ${s.id}${mark(s)}: ${q(s.command || s.normalized, 50)}`;
    const acts = this.actions, line = (a: ActionRecord) => `${a.id} ${a.kind} ${a.target.slice(0, 60)}${a.detail ? ` (${a.detail.slice(0, 60)})` : ''}`;
    const group = (label: string, states: ActionRecord['state'][], n: number) => { const l = acts.filter((a) => states.includes(a.state)).slice(-n); return l.length ? `${label}: ${l.map(line).join('; ')}` : ''; };
    const checks = (n: number) => this.verified.slice(-n).map((v) => `${v.actionId} ${v.ok === true ? 'ok' : v.ok === false ? 'NOT done' : 'could not check'}${v.detail ? ` (${v.detail.slice(0, 60)})` : ''}`);
    const app = this.app.title || this.app.process || this.app.url ? `Working in: ${this.app.process ?? ''}${this.app.title ? ` ${q(this.app.title, 80)}` : ''}${this.app.url ? ` at ${this.app.url.slice(0, 100)}` : ''}` : '';
    const corr = this.corrections.slice(-4).map((c) => `${c.segmentId} took back ${c.cancelled.join(', ') || 'nothing'}${c.replacement ? `, instead: ${q(c.replacement, 80)}` : ''}`);
    /** `old`: older segments on one line each; `fullN`: how many recent segments in full (the rest short); `n`: actions and checks per list. */
    const build = (old: Segment[], fullN: number, n: number) => { const ch = checks(Math.min(n, MAX_CHECKS)); return [
      'Task so far (the person\'s words, newest last; later words override earlier ones):',
      this.goal ? `Goal: ${q(this.goal)}` : '',
      ...(old.length ? ['Earlier:', ...old.map(short)] : []), ...recent.map((s, i) => (i >= recent.length - fullN ? full(s) : short(s))),
      corr.length ? `Corrections: ${corr.join(' | ')}` : '',
      group('Done', ['done'], n), group('Running now', ['running'], n), group('Still to do', ['planned', 'validated'], n), group('Outcome unknown, check the screen', ['unknown'], n),
      ch.length ? `Checked on the screen: ${ch.join('; ')}` : '',
      app, this.selections.length ? `Opened from lists: ${this.selections.slice(-4).map((x) => `${x.kind} ${q(x.name, 70)}`).join('; ')} (newest is the current one)` : '', this.pending.length ? `Waiting for the person: ${this.pending.map((d) => q(d.question, 80)).join('; ')}` : '',
    ].filter(Boolean).join('\n'); };
    // Over the cap, give up detail in this order: the full text of all but the 3 newest segments, long action lists (down to
    // 4 each), the oldest one-line segments, the full text of all but the newest, then action lists down to 2. The newest
    // segment, the current state (running, to do, checks, app) and pending questions are kept to the end.
    const cap = Math.floor(maxTokens * CHARS_PER_TOKEN), fits = (t: string) => t.length <= cap;
    let old = older, fullN = recent.length, n = MAX_ACTIONS, out = build(old, fullN, n);
    while (!fits(out) && fullN > 3) out = build(old, --fullN, n);
    while (!fits(out) && n > 4) out = build(old, fullN, --n);
    while (!fits(out) && old.length) out = build(old = old.slice(1), fullN, n);
    while (!fits(out) && fullN > 1) out = build(old, --fullN, n);
    while (!fits(out) && n > 2) out = build(old, fullN, --n);
    return fits(out) ? out : out.slice(0, cap);
  }

  private make(h: Heard, c: Classification, at: number, command: string | undefined, state: Segment['state']): Segment {
    return { id: h.id ?? `s${++this.n}`, raw: h.raw.trim(), normalized: h.normalized.trim(), source: h.source ?? 'voice', state, kind: c.kind, ...(command ? { command } : {}), at };
  }
}
