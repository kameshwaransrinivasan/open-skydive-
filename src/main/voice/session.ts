/**
 * The wiring of incremental voice (docs/REALTIME_VOICE_ARCHITECTURE.md, "Pipeline"):
 *
 *   STT event → stop check (every partial) → SegmentTracker → classify (rules) → TaskContext → early start → orchestrator
 *
 * Typed instructions take the same path from "classify" on, so "YouTube vendam" works typed or spoken.
 *
 * Rules kept here (the architecture's "rules that do not bend"):
 * - Stop is checked on every partial, before anything else, and stops at once.
 * - A clause whose own words carry a risk is held until the utterance's final transcript. The gate still asks after that.
 * - Early starts are only what `earlyAction` allows: opening a known app or going to a site the person named.
 * - A follow-up joins the running task (the running step is not cut short); a correction cancels only what it negates.
 *
 * Listening modes (docs/archive/WAKEWORD_INTEGRATION_REPORT.md):
 * - 'push' (the mic button): every utterance is an instruction, as before.
 * - 'wake' (the mic stays open, every VAD-gated utterance is transcribed): outside a session an utterance is ignored unless it
 *   begins with "Spidy" or "Hey Spidy". That opens a session; the words after the wake phrase in the same utterance are kept.
 *   The session stays open while the person keeps talking, while a task runs, and for `quietMs` (15 s) after the last speech
 *   or the last SPIDY action; then it closes. Stop phrases always stop, in a session or not.
 *
 * Qwen's clause rewrite (`intent.ts rewrite`) is NOT in this live path. With one model and NUM_PARALLEL=1, a rewrite call
 * queues in front of the plan and delays it. The planner already gets the person's raw and normalized words in the task
 * block, so the rewrite stays a measured tool (tests/integration) rather than a step every clause waits for.
 */
import type { Attachment, TaskEvent } from '../../shared/types';
import type { Ledger, SegmentLike } from '../agent/execution';
import type { EarlyAction, TaskContextLike, UpdateMode } from '../agent/orchestrator';
import { TaskContext, type Segment } from '../agent/task-context';
import { isStop } from '../agent/decide';
import { afterWake, continuesStatement, stripWake, wakeDecision } from '../spidy/language';
import { earlyAction, hear, SegmentTracker, splitClauses, type Classified, type StableClause, type SttEvent } from './intent';

/** What the session needs from the orchestrator (a subset of its public surface, so tests can pass a fake). */
export interface VoiceAgent {
  readonly active: boolean;
  context: TaskContextLike | null;
  readonly ledger: Ledger;
  instruct(text: string, meta?: Pick<TaskEvent, 'raw' | 'via'> & { segment?: SegmentLike }, attachments?: Attachment[], ticket?: number): Promise<void>;
  update(segment: SegmentLike, mode: UpdateMode, meta?: Pick<TaskEvent, 'raw' | 'via'>, attachments?: Attachment[]): Promise<void>;
  early(segment: SegmentLike, a: EarlyAction): Promise<{ ok: boolean; id?: string; detail: string }>;
  stop(why?: string): Promise<void>;
  ticket(): number;
}
export interface VoiceHooks {
  /** Live text while the person speaks (null when the utterance ended). Raw (committed + tentative) and normalized apart. */
  heard(h: { committed: string; tentative: string; normalized: string } | null): void;
  /** A short line for the panel (held for the final, unclear reference, already heard). */
  status(text: string): void;
  /** Stop everything now (the same path as the Stop button). */
  stopAll(why: string): Promise<void>;
  /** Before a NEW task starts (consent, focus): false means do not start. Follow-ups and corrections skip it. */
  prepare?(): Promise<boolean>;
  /** Early starts on (Settings › Voice) and whether SPIDY is bound to one app (no early starts then). */
  options(): { earlyStart: boolean; private: boolean };
  /** Every segment as it was classified, for the panel and the tests. */
  segment?(s: Segment, k: Classified): void;
  /** Wake mode: a session opened or closed (for the panel: "Listening…" / "Say “Hey Spidy”"). */
  session?(s: { open: boolean; reason: SessionReason }): void;
  /** Wake mode: an utterance outside a session that did not begin with the wake phrase, so it was ignored. */
  ignored?(text: string): void;
}
export type ListenMode = 'push' | 'wake';
export type SessionReason = 'wake' | 'quiet' | 'stop' | 'mode' | 'closed' | 'mention';
export interface VoiceSessionOptions {
  /** 'push' (default): every utterance counts. 'wake': only after "Spidy" / "Hey Spidy", for the session's length. */
  mode?: ListenMode;
  /** How long a wake session stays open after the last speech or SPIDY action. Default 15 s. */
  quietMs?: number;
  /** Clock, for tests. */
  now?: () => number;
}
export const DEFAULT_QUIET_MS = 15_000;
/** Per utterance in wake mode: let through (in a session or woken), or not yet. Events seen before the wake are kept to replay. */
interface Gate { admitted: boolean; stopped: boolean; buffer: SttEvent[]; committed: string; committedRaw: string; at: number }

const FILLER_ONLY = /^(?:ம்*|ம்ம்+|ஹ்ம்+|ஆ+|ஓ+|ஏ+|hm+|um+|uh+|ah+|aa+|oh+|eh+)$/iu;
/** Nothing but a hum, a filler sound or punctuation. */
export const isFillerOnly = (t: string) => FILLER_ONLY.test(t.normalize('NFC').replace(/[\s.,!?…'"“”-]+/gu, ''));

/** Media apps and sites whose sound could be heard as a command (architecture rule 8). */
const MEDIA = /youtube|spotify|netflix|prime video|hotstar|jiocinema|soundcloud|gaana|jiosaavn|wynk|vlc|media player|groove|apple music|twitch/i;
/** Whether SPIDY's last step may have started sound: a click or key press in a media app or site. */
export const mayStartMedia = (kind: string, window: string) => (kind === 'click' || kind === 'press') && MEDIA.test(window);

export class VoiceSession {
  readonly task = new TaskContext();
  private tracker = new SegmentTracker();
  /** Clauses with a risk in the person's words, waiting for their utterance's final transcript. */
  private held = new Map<string, { clause: StableClause; seg: Segment; k: Classified; started: boolean }[]>();
  private typedN = 0;
  /** Dispatch runs one clause at a time, in the order heard: a correction never overtakes the clause it corrects. */
  private chain: Promise<void> = Promise.resolve();
  /**
   * Stop generation. Every stop (spoken, the Stop button, a stop clause) adds one. A clause queued or held before a stop
   * carries the old number and is dropped when its turn comes: Stop cancels what is running AND what was waiting to run.
   */
  private gen = 0;

  private mode: ListenMode; private quietMs: number; private now: () => number;
  /** The session was opened by the name alone ("Spidy."): the next utterance's final decides whether it was a call. */
  private nameOnly = false;
  private open = false; private lastActivity = 0; private timer: ReturnType<typeof setTimeout> | null = null;
  private gates = new Map<string, Gate>();

  constructor(private agent: VoiceAgent, private hooks: VoiceHooks, o: VoiceSessionOptions = {}) {
    this.task.attachLedger(() => agent.ledger.records);
    agent.context = this.task;
    this.mode = o.mode ?? 'push'; this.quietMs = Math.max(1000, o.quietMs ?? DEFAULT_QUIET_MS); this.now = o.now ?? Date.now;
  }

  // ------------------------------------------------------------------ wake session
  get listenMode(): ListenMode { return this.mode; }
  /** Wake mode: whether a session is open now (closes lazily when the quiet window has passed). */
  get sessionOpen(): boolean { if (this.mode === 'push') return true; this.expire(); return this.open; }
  /** Switch between the mic button ('push') and the open mic with wake phrase ('wake'). Closes any open session. */
  setMode(m: ListenMode) { if (m === this.mode) return; this.close('mode'); this.mode = m; this.gates.clear(); }
  /** SPIDY did something (an action started or finished, an answer was shown): the quiet window starts again. */
  activity() { if (this.mode === 'wake' && this.open) { this.lastActivity = this.now(); this.arm(); } }
  /** Close the session now (echo guard: media SPIDY started is playing; the wake phrase is needed again). */
  closeSession(reason: SessionReason = 'closed') { this.close(reason); }

  private openSession() {
    this.lastActivity = this.now(); this.arm();
    if (!this.open) { this.open = true; this.hooks.session?.({ open: true, reason: 'wake' }); }
  }
  private close(reason: SessionReason) {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.nameOnly = false;
    if (!this.open) return; this.open = false; this.hooks.session?.({ open: false, reason });
  }
  /** Still busy: an admitted utterance is in progress, or a task is running. Then the quiet window does not run out. */
  private busy() { const t = this.now(); return this.agent.active || [...this.gates.values()].some((g) => g.admitted && !g.stopped && t - g.at < this.quietMs); }
  private expire() {
    if (!this.open) return;
    if (this.busy()) { this.lastActivity = Math.max(this.lastActivity, this.now() - this.quietMs + 1000); return; }
    if (this.now() - this.lastActivity >= this.quietMs) this.close('quiet');
  }
  private arm() {
    if (this.timer) clearTimeout(this.timer);
    const wait = Math.max(250, this.lastActivity + this.quietMs - this.now());
    this.timer = setTimeout(() => { this.timer = null; this.expire(); if (this.open) this.arm(); }, wait);
    (this.timer as { unref?: () => void }).unref?.();
  }
  private gate(utt: string): Gate { let g = this.gates.get(utt); if (!g) { g = { admitted: false, stopped: false, buffer: [], committed: '', committedRaw: '', at: this.now() }; this.gates.set(utt, g); if (this.gates.size > 16) this.gates.delete(this.gates.keys().next().value!); } return g; }

  /**
   * Wake mode: which events of this utterance go on to the tracker. Returns the events to process now (the buffered ones
   * first when the wake phrase has just been heard), or null when the utterance is not (yet) for SPIDY.
   */
  private admit(ev: SttEvent): SttEvent[] | 'stop' | null {
    const utt = String(ev.utt), g = this.gate(utt);
    if (g.stopped) return null;
    g.at = this.now(); if (ev.type === 'final') this.gates.delete(utt);
    if (g.admitted) { this.lastActivity = this.now(); return [ev]; }
    // Opened by the name alone: this next utterance is held to its final. "Spidey." | "should understand my command …" was a
    // sentence about SPIDY split by a pause, not a call: the session is withdrawn and nothing of it is acted on.
    if (this.nameOnly && this.sessionOpen) {
      const r = ev.type === 'partial' ? `${ev.committed} ${ev.tentative}` : ev.type === 'final' ? ev.raw : '';
      if (ev.type !== 'final') { if (g.buffer.length < 64) g.buffer.push(ev); this.lastActivity = this.now(); return null; }
      if (continuesStatement(ev.normalized) || continuesStatement(r)) { this.close('mention'); this.hooks.ignored?.((ev.normalized || r).trim()); return null; }
      this.nameOnly = false; g.admitted = true; this.lastActivity = this.now(); this.arm();
      const replay = [...g.buffer, ev]; g.buffer = []; return replay;
    }
    // A new utterance while the session is open belongs to it.
    if (this.sessionOpen && !g.buffer.length) { g.admitted = true; this.lastActivity = this.now(); this.arm(); return [ev]; }
    let raw = '', norm = '';
    if (ev.type === 'partial') { raw = `${ev.committed} ${ev.tentative}`.trim(); norm = ev.normalized; }
    else if (ev.type === 'commit') { g.committed = `${g.committed} ${ev.normalized}`.trim(); g.committedRaw = `${g.committedRaw} ${ev.raw}`.trim(); raw = g.committedRaw; norm = g.committed; }
    else if (ev.type === 'final') { raw = ev.raw; norm = ev.normalized; }
    // Stop phrases always stop, even outside a session and without the wake phrase.
    const cands = [raw, norm, stripWake(raw), stripWake(norm), ...splitClauses(norm).slice(-1)];
    if (cands.some((c) => c && isStop(c))) { g.stopped = true; return 'stop'; }
    // language.ts wakeDecision: "Hey Spidy" opens (a partial "ஏய் Spidy" waits for the final: it may be "டேய் Spidy"); the bare
    // name opens unless what follows it makes it the subject of a statement; the name alone waits for more, or for the final.
    const ds = [wakeDecision(norm, ev.type === 'final'), wakeDecision(raw, ev.type === 'final')];
    const open = ds.some((d) => d.decision === 'mention') ? undefined : ds.find((d) => d.decision === 'open');
    if (open && open.decision === 'open') {
      g.admitted = true; this.openSession(); this.nameOnly = open.nameOnly;
      const replay = [...g.buffer, ev]; g.buffer = [];
      return replay;
    }
    if (ev.type === 'final') { if ((norm || raw).trim()) this.hooks.ignored?.((norm || raw).trim()); return null; }
    if (g.buffer.length < 64) g.buffer.push(ev);
    return null;
  }

  /** One event from the STT sidecar (src/main/spidy/voice.ts). Returns when its clauses are dispatched. */
  handle(e: SttEvent | { type: string }): Promise<void> {
    if (!['partial', 'commit', 'revision', 'final'].includes(e.type)) return this.chain;
    const ev = e as SttEvent;
    if (this.mode === 'wake') {
      const a = this.admit(ev);
      if (a === 'stop') return this.stopNow();
      if (!a) return this.chain;
      for (const x of a) this.process(x);
      return this.chain;
    }
    this.process(ev);
    return this.chain;
  }

  /** Stop first: before any clause of this event, and without waiting for anything queued. */
  private stopNow(): Promise<void> {
    this.gen++; this.held.clear(); this.task.setStatus('stopped'); this.hooks.heard(null);
    if (this.mode === 'wake') { for (const g of this.gates.values()) if (g.admitted) g.stopped = true; this.close('stop'); }
    const stopped = this.hooks.stopAll('You said stop');
    this.chain = this.chain.then(() => stopped, () => stopped);
    return this.chain;
  }

  private process(ev: SttEvent) {
    if (ev.type === 'partial') this.hooks.heard({ committed: afterWake(ev.committed) ?? ev.committed, tentative: ev.tentative, normalized: ev.normalized });
    const out = this.tracker.push(ev);
    if (out.stop) { void this.stopNow(); return; }
    for (const r of out.revisions) this.hooks.status(`Heard again: “${r.before}” → “${r.after}”`);
    for (const c of out.clauses) this.enqueue(c, 'voice');
    if (ev.type === 'final') {
      this.hooks.heard(null);
      const utt = String(ev.utt), wait = this.held.get(utt) ?? []; this.held.delete(utt);
      const g = this.gen;
      for (const h of wait) this.chain = this.chain.then(() => (g === this.gen ? this.dispatch(h.clause, h.seg, h.k, 'voice', [], h.started, g) : undefined)).catch(() => {});
    }
  }

  /** A typed instruction: classified like a final spoken clause, so typed corrections and follow-ups behave the same. */
  typed(text: string, attachments: Attachment[] = [], via: 'text' | 'spidy' = 'text'): Promise<void> {
    const t = text.trim(); if (!t) return this.chain;
    const clause: StableClause = { id: `x${++this.typedN}`, utt: 'typed', raw: t, normalized: t, final: true, at: Date.now(), by: 'final' };
    this.enqueue(clause, via, attachments);
    return this.chain;
  }

  /** Stop pressed elsewhere: nothing held may run later. */
  stopped() { this.gen++; this.held.clear(); this.tracker.clear(); this.task.setStatus('stopped'); for (const g of this.gates.values()) if (g.admitted) g.stopped = true; this.close('stop'); }
  /** The task ended (done or failed): a follow-up within 2 minutes continues it. */
  ended(state: 'done' | 'failed') { this.task.setStatus(state); }

  private enqueue(c: StableClause, via: 'voice' | 'text' | 'spidy', attachments: Attachment[] = []) {
    const g = this.gen;
    this.chain = this.chain.then(() => (g === this.gen ? this.take(c, via, attachments, g) : undefined)).catch(() => {});
  }

  private async take(c: StableClause, via: 'voice' | 'text' | 'spidy', attachments: Attachment[], g = this.gen) {
    // A hum or a noise burst on its own ("ம்.", "hmm") is not an instruction. Measured: a 1 s burst before "Hey Spidy" in a
    // real recording came out as "ம்." and would have started a task.
    if (isFillerOnly(c.normalized) && isFillerOnly(c.raw)) return;
    // A revised clause replaces the one it revised: that one is taken back first.
    if (c.revises && this.task.byId(c.revises) && this.task.byId(c.revises)!.state !== 'cancelled') {
      const old = this.task.byId(c.revises)!; old.state = 'cancelled';
      await this.started(this.agent.update({ ...c, id: `${c.id}r`, kind: 'correction', cancels: [old.id], state: 'final', source: via }, 'correct', { via }));
    }
    const r = hear(this.task, c, via), seg = r.segment, k = r.classified;
    this.hooks.segment?.(seg, k);
    if (r.duplicate) return;
    if (seg.state === 'partial') return; // incomplete and not final yet: wait for more words
    if (k.kind === 'stop') { this.gen++; this.held.clear(); await this.hooks.stopAll('You said stop'); return; }
    if (k.unclear) { this.hooks.status(`Which one do you mean by “${c.normalized}”? Please name it.`); return; }
    // Partial speech never authorizes anything with a risk: hold it until the person has finished speaking.
    if (k.risk && !c.final) { const l = this.held.get(c.utt) ?? []; l.push({ clause: c, seg, k, started: r.started }); this.held.set(c.utt, l); this.hooks.status('Waiting for you to finish before anything sensitive.'); return; }
    if (g !== this.gen) return;
    if (this.hooks.options().earlyStart) {
      const o = this.hooks.options(), ea = earlyAction({ raw: seg.raw, normalized: seg.normalized, kind: k.kind, replacement: k.replacement }, { personWords: this.task.personWords(), private: o.private });
      if (ea) void this.agent.early(this.like(seg, via), ea).catch(() => {});
    }
    await this.dispatch(c, seg, k, via, attachments, r.started, g);
  }

  private like(seg: Segment, via: string): SegmentLike { return { id: seg.id, raw: seg.raw, normalized: seg.normalized, state: seg.state, kind: seg.kind, cancels: seg.cancels, source: via, at: seg.at }; }

  private async dispatch(c: StableClause, seg: Segment, k: Classified, via: 'voice' | 'text' | 'spidy', attachments: Attachment[] = [], started = true, g = this.gen) {
    if (g !== this.gen) return; // a stop came after these words were heard
    const meta: Pick<TaskEvent, 'raw' | 'via'> = { via, ...(c.raw && c.raw !== c.normalized ? { raw: c.raw } : {}) }, s = this.like(seg, via);
    if (k.kind === 'correction') { await this.started(this.agent.update(s, 'correct', meta, attachments)); return; }
    // An explicit new task ("pudhu task ...") ends the running one first.
    if (k.newTask && this.agent.active) await this.agent.stop('New task');
    if (this.agent.active) { await this.started(this.agent.update(s, 'append', meta, attachments)); return; }
    // The task ended a moment ago (done or failed, within 2 minutes) and these words continue it: carry on that task with its
    // ledger, so the plan sees Chrome and YouTube as already open instead of starting over.
    if (!started && (k.kind === 'follow_up' || k.kind === 'question') && this.task.live().length > 1) {
      this.task.setStatus('planning'); await this.started(this.agent.update(s, 'append', meta, attachments)); return;
    }
    if (this.hooks.prepare && !(await this.hooks.prepare())) return;
    if (g !== this.gen) return; // stopped while the consent or focus check was open
    this.task.setStatus('planning');
    await this.started(this.agent.instruct(seg.normalized, { ...meta, segment: s }, attachments, this.agent.ticket()));
  }
  /**
   * instruct() and update() resolve when the whole task ends. The next clause must not wait for that, only for the task to
   * be running, so that it joins it as a follow-up instead of starting another task.
   */
  private async started(p: Promise<void>) {
    let settled = false; const done = p.catch(() => {}).finally(() => { settled = true; });
    for (let i = 0; i < 200 && !settled && !this.agent.active; i++) await new Promise((ok) => setTimeout(ok, 10));
    if (!this.agent.active) await done;
  }
}
