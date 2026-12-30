/**
 * The action ledger: every step SPIDY takes on the computer has an id, a state and, when repeating it would be harmful or
 * pointless, a dedup key. It sits between the orchestrator's per-line commands and the helper:
 *   planned → validated (gate) → running (sent to the helper) → done | failed | unknown
 *   planned/validated → cancelled (Stop) | obsolete (the person took back the segment that asked for it)
 * A `done` or `running` key is never run again ("already done (aN)"). An action interrupted after it was sent is `unknown`:
 * the next look at the screen decides what happened. Stop closes dispatch until the next explicit instruction.
 * See docs/TASK_CONTEXT_DESIGN.md.
 */

export type ActionState = 'planned' | 'validated' | 'running' | 'done' | 'failed' | 'cancelled' | 'obsolete' | 'unknown';
/** Exactly as docs/TASK_CONTEXT_DESIGN.md. */
export interface ActionRecord {
  id: string; segmentId: string; turn: number; epoch: number; kind: string; target: string; key?: string;
  risk: 'low' | 'ask' | 'refuse'; state: ActionState; detail?: string; startedAt?: number; endedAt?: number;
}
/** The task-context shape this module and the orchestrator rely on (Agent 2's task-context.ts provides it). */
export interface SegmentLike { id: string; raw?: string; normalized: string; state?: string; kind?: string; cancels?: string[]; source?: string; at?: number }

const FINAL = new Set<ActionState>(['done', 'failed', 'cancelled', 'obsolete', 'unknown']);
const PENDING = new Set<ActionState>(['planned', 'validated']);
export const isFinal = (s: ActionState) => FINAL.has(s);

const APP_ALIAS: Record<string, string> = { 'google chrome': 'chrome', 'chrome.exe': 'chrome', 'microsoft edge': 'edge', msedge: 'edge', 'file explorer': 'explorer', 'visual studio code': 'vscode', 'vs code': 'vscode', code: 'vscode', 'command prompt': 'cmd', calculator: 'calc', 'microsoft word': 'word', 'microsoft excel': 'excel' };
/** Lower-case, no ".exe", common aliases folded: "Google Chrome" and "chrome.exe" are both `chrome`. */
export function appName(name: string): string { const q = name.toLowerCase().trim().replace(/\s+/g, ' '); const n = APP_ALIAS[q] ?? q.replace(/\.exe$/, ''); return APP_ALIAS[n] ?? n; }
/** Whether "open X" names a web address rather than an app. */
export const isAddress = (s: string) => /^(?:https?:\/\/)/i.test(s.trim()) || /^(?:www\.)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:[/?#]\S*)?$/i.test(s.trim());
/** host + path (+ query), lower-case host without www., no trailing slash: `youtube.com/@aiwiththiru`. */
export function addressKey(address: string): string | null {
  try {
    const u = new URL(/^[a-z][\w+.-]*:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
    const path = u.pathname.replace(/\/+$/, ''); return `${u.hostname.toLowerCase().replace(/^www\./, '')}${path}${u.search}`;
  } catch { return null; }
}
export const keys = {
  open: (app: string) => `open:app:${appName(app)}`,
  nav: (address: string) => { const k = addressKey(address); return k ? `nav:${k}` : undefined; },
  focus: (hwnd: number) => `focus:${hwnd}`,
  /** Text typed (or filled) into one window. Skydive-like progress tracking (L04): the same text is not typed twice. */
  text: (hwnd: number, text: string) => `text:${hwnd}:${text.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 200)}`,
  /** One stroke on a canvas, by its two points in percent of the canvas (L05): a drawn shape is not drawn again. */
  drag: (hwnd: number, from: [number, number], to: [number, number]) => `drag:${hwnd}:${from.join(',')}:${to.join(',')}`,
  /** One click at a point of a canvas (a fill), by percent of the canvas: not clicked twice. */
  point: (hwnd: number, at: [number, number]) => `point:${hwnd}:${at.join(',')}`,
};

export class ClosedError extends Error { code = 'closed'; constructor() { super('Dispatch is closed after Stop. A new instruction opens it again.'); } }

export class Ledger {
  readonly records: ActionRecord[] = [];
  private seq = 0; private closedFlag = false;
  /** Records whose key no longer blocks a repeat: an older navigation after a newer one, an older focus after another switch. */
  private superseded = new Set<string>();
  private waiters = new Map<string, { promise: Promise<void>; resolve: () => void }>();

  get closed() { return this.closedFlag; }
  /** Stop: no new record can be created until `open()`. */
  close() { this.closedFlag = true; }
  open() { this.closedFlag = false; }

  create(r: { segmentId: string; turn: number; epoch: number; kind: string; target: string; key?: string }): ActionRecord {
    if (this.closedFlag) throw new ClosedError();
    const rec: ActionRecord = { id: `a${++this.seq}`, segmentId: r.segmentId, turn: r.turn, epoch: r.epoch, kind: r.kind, target: r.target, ...(r.key ? { key: r.key } : {}), risk: 'low', state: 'planned' };
    this.records.push(rec); let ok!: () => void; const p = new Promise<void>((res) => { ok = res; }); this.waiters.set(rec.id, { promise: p, resolve: ok });
    if (this.records.length > 300) { const old = this.records.splice(0, this.records.length - 300); for (const o of old) this.end(o); }
    return rec;
  }
  get(id: string) { return this.records.find((r) => r.id === id); }
  /** The gate's verdict. A refused record ends at once as failed. */
  validate(id: string, risk: ActionRecord['risk'], detail?: string) {
    const r = this.get(id); if (!r || r.state !== 'planned') return r; r.risk = risk;
    if (risk === 'refuse') { r.state = 'failed'; r.detail = detail ?? 'refused'; r.endedAt = Date.now(); this.end(r); } else r.state = 'validated';
    return r;
  }
  /** Sent to the helper. From here on, an interruption makes it `unknown`, never `cancelled`. */
  start(id: string, epoch?: number) {
    const r = this.get(id); if (!r || !PENDING.has(r.state)) return r; if (this.closedFlag) throw new ClosedError();
    r.state = 'running'; r.startedAt = Date.now(); if (epoch !== undefined) r.epoch = epoch; return r;
  }
  finish(id: string, ok: boolean, detail?: string) {
    const r = this.get(id); if (!r || isFinal(r.state)) return r;
    r.state = ok ? 'done' : 'failed'; if (detail) r.detail = detail; r.endedAt = Date.now();
    if (ok) this.supersede(r); this.end(r); return r;
  }
  /** Interrupted after it was sent: the screen decides what happened. */
  markUnknown(id: string, detail = 'interrupted after it was sent; check the screen') {
    const r = this.get(id); if (!r || isFinal(r.state)) return r;
    if (PENDING.has(r.state)) { r.state = 'cancelled'; r.detail = 'interrupted before it was sent'; } else { r.state = 'unknown'; r.detail = detail; }
    r.endedAt = Date.now(); this.end(r); return r;
  }
  cancel(id: string, detail = 'cancelled') { const r = this.get(id); if (!r || isFinal(r.state)) return r; r.state = 'cancelled'; r.detail = detail; r.endedAt = Date.now(); this.end(r); return r; }
  obsolete(id: string, detail = 'no longer wanted') { const r = this.get(id); if (!r || !PENDING.has(r.state)) return r; r.state = 'obsolete'; r.detail = detail; r.endedAt = Date.now(); this.end(r); return r; }

  /** A correction: pending records of the negated segments become obsolete. Done ones stay done. Returns the running record of those segments, if any. */
  correct(segmentIds: string[], why = 'the person took this back'): { obsoleted: ActionRecord[]; running: ActionRecord | null } {
    const ids = new Set(segmentIds), obsoleted: ActionRecord[] = []; let running: ActionRecord | null = null;
    for (const r of this.records) if (ids.has(r.segmentId)) { if (PENDING.has(r.state)) { this.obsolete(r.id, why); obsoleted.push(r); } else if (r.state === 'running') running = r; }
    return { obsoleted, running };
  }
  /**
   * Stop: dispatch closes first, then every record not yet finished ends. Planned and validated ones are cancelled (they
   * never reached the helper). A running one was already sent and may have half happened (some letters typed), so it
   * becomes `unknown`, never `cancelled`: the next look at the screen decides.
   */
  cancelAll(why = 'stopped') {
    this.close(); const out: ActionRecord[] = [];
    for (const r of this.records) if (!isFinal(r.state)) { if (r.state === 'running') this.markUnknown(r.id, `${why} while it was running; check the screen`); else this.cancel(r.id, why); out.push(r); }
    return out;
  }

  /** The latest record with this key that still blocks a repeat (running, or done and not superseded). */
  byKey(key: string): ActionRecord | undefined {
    for (let i = this.records.length - 1; i >= 0; i--) { const r = this.records[i]; if (r.key !== key) continue; if (r.state === 'running' || (r.state === 'done' && !this.superseded.has(r.id))) return r; }
    return undefined;
  }
  /** Resolves when the record reaches a final state. */
  settled(id: string): Promise<void> { return this.waiters.get(id)?.promise ?? Promise.resolve(); }
  running(): ActionRecord | undefined { return this.records.find((r) => r.state === 'running'); }
  pending(): ActionRecord[] { return this.records.filter((r) => PENDING.has(r.state)); }

  /** One line per record for the prompt, ids cited: "a3 open chrome: done". */
  lines(max = 10): string[] { return this.records.slice(-max).map((r) => `${r.id} ${r.kind} ${r.target}: ${r.state}${r.detail && r.state !== 'done' ? ` (${r.detail.slice(0, 80)})` : ''}`); }
  /** New task: forget everything except records kept on purpose (early starts made for the words that start this task). */
  reset(keep: (r: ActionRecord) => boolean = () => false) {
    const kept = this.records.filter(keep); for (const r of this.records) if (!kept.includes(r)) this.end(r);
    this.records.length = 0; this.records.push(...kept); this.superseded.clear(); this.closedFlag = false;
  }

  private end(r: ActionRecord) { const w = this.waiters.get(r.id); if (w) { w.resolve(); this.waiters.delete(r.id); } }
  /** A newer navigation or window switch makes older ones repeatable: going back to YouTube after Google is a new step. */
  private supersede(r: ActionRecord) {
    const nav = r.key?.startsWith('nav:') || ['click', 'press', 'type', 'set'].includes(r.kind), sw = r.key?.startsWith('focus:') || r.key?.startsWith('open:') || r.key?.startsWith('nav:');
    for (const o of this.records) {
      if (o === r || o.state !== 'done' || !o.key) continue;
      if (nav && o.key.startsWith('nav:') && o.key !== r.key) this.superseded.add(o.id);
      if (sw && o.key.startsWith('focus:') && o.key !== r.key) this.superseded.add(o.id);
    }
  }
}

/**
 * Which segment a planned command serves. The model plans from all of them at once, so the command's own target decides:
 * the latest live segment that names it ("youtube" in "YouTube open pannu"); otherwise the latest live segment.
 */
export function attribute(target: string, segments: SegmentLike[], fallback = 'task'): string {
  const live = segments.filter((s) => s.state !== 'cancelled' && s.kind !== 'stop'); if (!live.length) return fallback;
  const t = target.toLowerCase(), host = addressKey(target)?.split('/')[0] ?? '', site = host.split('.').slice(-2, -1)[0] ?? '';
  const words = [...new Set([...t.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2), site].filter(Boolean))];
  for (let i = live.length - 1; i >= 0; i--) { const s = `${live[i].normalized} ${live[i].raw ?? ''}`.toLowerCase(); if (words.some((w) => s.includes(w))) return live[i].id; }
  return live[live.length - 1].id;
}
