/**
 * Progress notes and resume after SPIDY closes in the middle of a task (round 11, GB-36).
 *
 * Skydive keeps its tasks in a store. When the app crashes or quits mid-task it pauses the task automatically, and the
 * task can be resumed later (REA strings at offsets 11256272 and 11256368). When a context window fills, it writes
 * progress notes (goal, decisions, progress, next steps; offsets 11349648 to 11349728). SPIDY's version, written for
 * SPIDY: the notes are built from the session's own event log, which is saved after every event, so they survive a crash
 * with no extra file. The same notes work for every app and every task, because they only read the log.
 */
import type { RunState, Session, TaskEvent } from '../../shared/types';

/** States in which a task is still running. A session saved in one of them (or paused) when SPIDY starts was cut off. */
export const RUNNING: ReadonlySet<RunState> = new Set<RunState>(['observing', 'thinking', 'acting', 'confirming']);
/** What the event log says when SPIDY marks a cut-off task. The Continue button looks for it. */
export const INTERRUPTED = 'SPIDY closed while this task was running. Press Continue to resume it.';
/** The stop reason main.ts gives when the app quits with a task running: such a task is resumable too, as in Skydive. */
export const QUIT_REASON = 'SPIDY COMPUTER closed';

export interface ProgressNotes {
  /** The person's words that started the task, plus anything they added while it ran. */
  goal: string; added: string[];
  /** Steps that worked, oldest first (at most 12, the newest kept). */
  done: string[];
  /** The last thing that failed or was refused, if any came after the last success. */
  problem: string | null;
}

/** Only the run since the latest task start: a session can hold several tasks, one after another. */
function lastTask(events: TaskEvent[]): TaskEvent[] {
  let start = 0, ended = false;
  for (let i = 0; i < events.length; i++) {
    const e = events[i], prev = events[i - 1];
    // A task ends with an answer, a stop, or a failure (an error that is the last thing before new words). New words
    // after an end start a new task; words while a task runs are a follow-up to it.
    if (e.kind === 'user' && i > 0 && (ended || prev?.kind === 'error')) { start = i; ended = false; continue; }
    if (e.kind === 'answer' || (e.kind === 'state' && /^stop/i.test(e.text))) ended = true;
  }
  return events.slice(start);
}

/** Notes about the latest task in a session: what was asked, what worked, what went wrong last. */
export function progressNotes(s: Pick<Session, 'events'>): ProgressNotes | null {
  const run = lastTask(s.events), users = run.filter((e) => e.kind === 'user' && e.text.trim());
  if (!users.length) return null;
  const done: string[] = []; let problem: string | null = null;
  for (const e of run) {
    if (e.kind === 'action' && e.ok !== false && e.text.trim()) { done.push(e.text.trim()); problem = null; }
    else if ((e.kind === 'error' || (e.kind === 'result' && e.ok === false)) && e.text.trim()) problem = e.text.trim();
  }
  const dedup = done.filter((d, i) => d !== done[i - 1]);
  return { goal: users[0].text.trim(), added: users.slice(1).map((u) => u.text.trim()).filter((t) => t !== INTERRUPTED), done: dedup.slice(-12), problem };
}

/**
 * The note the planner reads when a cut-off task resumes. It never repeats words the person did not say as their own:
 * it goes into the model's notes, not into the person's words, so the safety gate still judges only what they said.
 */
export function resumeNote(n: ProgressNotes): string {
  const parts = [`This task was interrupted before it finished, and is being resumed now.`];
  if (n.done.length) parts.push(`Already done before the interruption: ${n.done.map((d) => d.replace(/\s+/g, ' ').slice(0, 80)).join('; ')}.`);
  else parts.push('Nothing was done yet.');
  if (n.problem) parts.push(`The last problem: ${n.problem.replace(/\s+/g, ' ').slice(0, 160)}.`);
  parts.push('Look at the screen first. Do not repeat a step whose result is already visible; continue with what is left.');
  return parts.join(' ');
}

/** True for a session that was running when SPIDY stopped without finishing it. */
export function wasCutOff(s: Pick<Session, 'state' | 'events'>): boolean {
  if (RUNNING.has(s.state) || (s.state === 'paused' && !isInterrupted(s))) return true;
  // Quit with a task running: the stop's own log line is the last thing in the session.
  return s.state === 'stopped' && s.events.at(-1)?.kind === 'state' && s.events.at(-1)?.text === QUIT_REASON;
}
/** True for a session marked as cut off (by `markInterrupted`) that has not been resumed or ended since. */
export function isInterrupted(s: Pick<Session, 'state' | 'events'>): boolean {
  if (s.state !== 'paused') return false;
  const last = [...s.events].reverse().find((e) => e.kind === 'state' || e.kind === 'user');
  return !!last && last.kind === 'state' && last.text === INTERRUPTED;
}

/** The session as saved after SPIDY found it cut off: paused, with a plain note in its log. */
export function markInterrupted(s: Session, now = Date.now()): Session {
  return { ...s, state: 'paused', updatedAt: now, events: [...s.events, { at: now, kind: 'state', text: INTERRUPTED }] };
}

/** A short signature of the display layout: each display's bounds and scale, in a fixed order. */
export function displayLayout(displays: { id: number; bounds: { x: number; y: number; width: number; height: number }; scaleFactor: number }[]): string {
  return displays.map((d) => `${d.bounds.x},${d.bounds.y},${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}`).sort().join(';');
}
/**
 * Skydive, before resuming: "Check the display layout before resuming. Start a new task if the original monitor or its
 * geometry changed." (REA offset 11459424, evidence ev_d107cf52… for the pause strings). SPIDY's check: null when the task
 * may resume, else the plain reason it may not. A session saved before round 11 has no layout and may resume.
 */
export function resumeBlocked(s: Pick<Session, 'screens'>, now: string): string | null {
  return s.screens && s.screens !== now ? 'The screens changed since this task ran (a display was added, removed, moved or rescaled), so its steps may land in the wrong place. Start it again as a new task.' : null;
}
