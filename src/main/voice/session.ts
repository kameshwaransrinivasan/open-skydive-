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
 * Qwen's clause rewrite (`intent.ts rewrite`) is NOT in this live path. With one model and NUM_PARALLEL=1, a rewrite call
 * queues in front of the plan and delays it. The planner already gets the person's raw and normalized words in the task
 * block, so the rewrite stays a measured tool (tests/integration) rather than a step every clause waits for.
 */
import type { Attachment, TaskEvent } from '../../shared/types';
import type { Ledger, SegmentLike } from '../agent/execution';
import type { EarlyAction, TaskContextLike, UpdateMode } from '../agent/orchestrator';
import { TaskContext, type Segment } from '../agent/task-context';
import { earlyAction, hear, SegmentTracker, type Classified, type StableClause, type SttEvent } from './intent';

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
}

const FILLER_ONLY = /^(?:ம்*|ம்ம்+|ஹ்ம்+|ஆ+|ஓ+|ஏ+|hm+|um+|uh+|ah+|aa+|oh+|eh+)$/iu;
/** Nothing but a hum, a filler sound or punctuation. */
export const isFillerOnly = (t: string) => FILLER_ONLY.test(t.normalize('NFC').replace(/[\s.,!?…'"“”-]+/gu, ''));

export class VoiceSession {
  readonly task = new TaskContext();
  private tracker = new SegmentTracker();
  /** Clauses with a risk in the person's words, waiting for their utterance's final transcript. */
  private held = new Map<string, { clause: StableClause; seg: Segment; k: Classified }[]>();
  private typedN = 0;
  /** Dispatch runs one clause at a time, in the order heard: a correction never overtakes the clause it corrects. */
  private chain: Promise<void> = Promise.resolve();

  constructor(private agent: VoiceAgent, private hooks: VoiceHooks) {
    this.task.attachLedger(() => agent.ledger.records);
    agent.context = this.task;
  }

  /** One event from the STT sidecar (src/main/spidy/voice.ts). Returns when its clauses are dispatched. */
  handle(e: SttEvent | { type: string }): Promise<void> {
    if (!['partial', 'commit', 'revision', 'final'].includes(e.type)) return this.chain;
    const ev = e as SttEvent;
    if (ev.type === 'partial') this.hooks.heard({ committed: ev.committed, tentative: ev.tentative, normalized: ev.normalized });
    const out = this.tracker.push(ev);
    if (out.stop) {
      // Stop first: before any clause of this event, and without waiting for anything queued.
      this.held.clear(); this.task.setStatus('stopped'); this.hooks.heard(null);
      const stopped = this.hooks.stopAll('You said stop');
      this.chain = this.chain.then(() => stopped, () => stopped);
      return this.chain;
    }
    for (const r of out.revisions) this.hooks.status(`Heard again: “${r.before}” → “${r.after}”`);
    for (const c of out.clauses) this.enqueue(c, 'voice');
    if (ev.type === 'final') {
      this.hooks.heard(null);
      const utt = String(ev.utt), wait = this.held.get(utt) ?? []; this.held.delete(utt);
      for (const h of wait) this.chain = this.chain.then(() => this.dispatch(h.clause, h.seg, h.k, 'voice')).catch(() => {});
    }
    return this.chain;
  }

  /** A typed instruction: classified like a final spoken clause, so typed corrections and follow-ups behave the same. */
  typed(text: string, attachments: Attachment[] = [], via: 'text' | 'spidy' = 'text'): Promise<void> {
    const t = text.trim(); if (!t) return this.chain;
    const clause: StableClause = { id: `x${++this.typedN}`, utt: 'typed', raw: t, normalized: t, final: true, at: Date.now(), by: 'final' };
    this.enqueue(clause, via, attachments);
    return this.chain;
  }

  /** Stop pressed elsewhere: nothing held may run later. */
  stopped() { this.held.clear(); this.tracker.clear(); this.task.setStatus('stopped'); }
  /** The task ended (done or failed): a follow-up within 2 minutes continues it. */
  ended(state: 'done' | 'failed') { this.task.setStatus(state); }

  private enqueue(c: StableClause, via: 'voice' | 'text' | 'spidy', attachments: Attachment[] = []) {
    this.chain = this.chain.then(() => this.take(c, via, attachments)).catch(() => {});
  }

  private async take(c: StableClause, via: 'voice' | 'text' | 'spidy', attachments: Attachment[]) {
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
    if (k.kind === 'stop') { this.held.clear(); await this.hooks.stopAll('You said stop'); return; }
    if (k.unclear) { this.hooks.status(`Which one do you mean by “${c.normalized}”? Please name it.`); return; }
    // Partial speech never authorizes anything with a risk: hold it until the person has finished speaking.
    if (k.risk && !c.final) { const l = this.held.get(c.utt) ?? []; l.push({ clause: c, seg, k }); this.held.set(c.utt, l); this.hooks.status('Waiting for you to finish before anything sensitive.'); return; }
    if (this.hooks.options().earlyStart) {
      const o = this.hooks.options(), ea = earlyAction({ raw: seg.raw, normalized: seg.normalized, kind: k.kind, replacement: k.replacement }, { personWords: this.task.personWords(), private: o.private });
      if (ea) void this.agent.early(this.like(seg, via), ea).catch(() => {});
    }
    await this.dispatch(c, seg, k, via, attachments);
  }

  private like(seg: Segment, via: string): SegmentLike { return { id: seg.id, raw: seg.raw, normalized: seg.normalized, state: seg.state, kind: seg.kind, cancels: seg.cancels, source: via, at: seg.at }; }

  private async dispatch(c: StableClause, seg: Segment, k: Classified, via: 'voice' | 'text' | 'spidy', attachments: Attachment[] = []) {
    const meta: Pick<TaskEvent, 'raw' | 'via'> = { via, ...(c.raw && c.raw !== c.normalized ? { raw: c.raw } : {}) }, s = this.like(seg, via);
    if (k.kind === 'correction') { await this.started(this.agent.update(s, 'correct', meta, attachments)); return; }
    // An explicit new task ("pudhu task ...") ends the running one first.
    if (k.newTask && this.agent.active) await this.agent.stop('New task');
    if (this.agent.active) { await this.started(this.agent.update(s, 'append', meta, attachments)); return; }
    if (this.hooks.prepare && !(await this.hooks.prepare())) return;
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
