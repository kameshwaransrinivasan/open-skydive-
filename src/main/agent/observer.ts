import { frontWindow } from '../windows/locate';
import type { Rect, UiElement, WindowInfo } from '../../shared/types';
import { difference } from './desktop';

/**
 * Continuous observation while a task runs: a timestamped sequence of still frames sampled from the live capture stream.
 * This is sampled observation, not video: Qwen3.5-2B is shown still frames (one per call) plus a short text timeline.
 * Everything lives in memory and is dropped after 60 s or 24 frames; nothing is ever written to disk.
 */

/** What the observer needs from the computer. The real one is `LiveDesktop.observerSource()`; tests use a fake. */
export interface ObserverSource {
  /** The 96×54 luma signature of the live stream. Throws when the stream is not running. */
  peek(): Promise<ArrayLike<number>>;
  windows(): Promise<WindowInfo[]>;
  /** A UI Automation read of a window on the helper's background lane, or null when it could not be read. Absent: no UIA. */
  snapshot?(hwnd: number): Promise<{ elements: UiElement[]; secure: Rect[] } | null>;
  /** Only the password fields' rectangles of a window (a quick UI Automation search), or null when it could not be read. */
  passwords?(hwnd: number): Promise<Rect[] | null>;
  /** The handle of the window in front, at once (no window list), or null when it cannot be told. */
  foreground?(): Promise<number | null>;
  /** One window described by handle (not SPIDY's own), or null. With foreground(), spares reading the whole window list. */
  window?(hwnd: number): Promise<WindowInfo | null>;
  /** Where the password fields were at the last full observation (the orchestrator's own UIA read), if known. */
  knownMask?(): { hwnd: number; secure: Rect[]; signature: ArrayLike<number> } | null;
  /**
   * A still picture of the stream with these password rects blacked out. `secure: null` means it is not known where the
   * password fields are: the source must then return no picture (jpeg null), only the signature.
   */
  still(secure: Rect[] | null): Promise<{ jpeg: string | null; width: number; height: number; at: number; signature: ArrayLike<number> }>;
}

export type ObserverMode = 'idle' | 'waiting' | 'acting';
export interface ObservedFrame {
  seq: number; at: number; phase: 'change' | 'before' | 'after'; actionId?: string; action?: string;
  hwnd: number | null; title: string; signature: Uint8Array;
  /** The rectangle of the window in front ([x, y, w, h], screen pixels) when the frame was kept, when known. */
  rect?: [number, number, number, number];
  /** Share of the screen changed since the previous kept frame (0–1). */
  diff: number;
  /** JPEG (base64) at the capture's long edge (1024 px), password fields blacked out; null when that could not be ensured. */
  jpeg: string | null; width: number; height: number;
  /** Names added and removed since the previous UI Automation read, when one was taken after this frame settled. */
  uia?: { count: number; added: string[]; removed: string[] };
}
export interface ObserverOptions {
  now?: () => number;
  /** Signature checks a second. */
  actingHz?: number; waitingHz?: number;
  /** Window list checks a second while a task is active. */
  windowsHz?: number;
  maxFrames?: number; maxAgeMs?: number;
  /** Memory cap for the ring (JPEG strings and signatures). Oldest frames go first; the newest 2 always stay (earlier + current). */
  maxBytes?: number;
  /** A frame is kept when the screen differs from the last kept one by more than this, and has then stopped changing. */
  changeAt?: number; calmBelow?: number; calmTicks?: number;
  /** A change still pending after this long is kept even if the screen never settles (a playing video, an animation):
   *  at once when the window in front or its title changed since the last kept frame, otherwise at most every unsettledEveryMs. */
  maxPendingMs?: number; unsettledEveryMs?: number; burstAt?: number;
  /** Turn the internal timer off (tests drive `tick()` themselves). */
  manual?: boolean;
}
interface Ev { at: number; text: string }

const sig8 = (a: ArrayLike<number>) => Uint8Array.from(a as ArrayLike<number>, (v) => Math.max(0, Math.min(255, Math.round(v))));
const pct = (d: number) => `${Math.round(d * 100)}%`;
const short = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export class VisualObserver {
  private frames: ObservedFrame[] = []; private events: Ev[] = []; private seq = 0;
  private mode: ObserverMode = 'idle'; private timer: ReturnType<typeof setInterval> | null = null; private busy = false;
  private live: Uint8Array | null = null; private prev: Uint8Array | null = null; private pending = false; private pendingSince = 0; private forcedAt = -Infinity; private changeKeeping = false; private uiaFilling = false; private winSeq = 0; private winApplied = 0; private burst = false; private windowsReading = false; private calm = 0;
  private lastWindowsAt = 0; private fg: { hwnd: number | null; title: string; rect?: [number, number, number, number] } = { hwnd: null, title: '' };
  private lastUia: { hwnd: number; names: Set<string>; secure: Rect[]; signature: Uint8Array } | null = null;
  private actions = new Map<string, string>();
  /** Moves on every reset: a frame still being kept when the ring was cleared (Stop, task end) is dropped, never added after. */
  private gen = 0;
  /** Frames are kept one at a time, in order: a timer tick and an action's before/after frame never interleave. */
  private keeping: Promise<void> = Promise.resolve();
  private counts = { since: 0, ticks: 0, skipped: 0, peeks: 0, peekMs: [] as number[], kept: 0, keepMs: [] as number[], noStream: 0, dropped: 0, maskMs: [] as number[], phases: {} as Record<string, number[]> };
  private readonly o: Required<Omit<ObserverOptions, 'now' | 'manual'>> & { now: () => number; manual: boolean };

  constructor(private src: ObserverSource, opts: ObserverOptions = {}) {
    this.o = { now: Date.now, manual: false, actingHz: 4, waitingHz: 1, windowsHz: 2, maxFrames: 24, maxAgeMs: 60_000, maxBytes: 8 * 1048576, changeAt: 0.02, calmBelow: 0.004, calmTicks: 2, maxPendingMs: 700, unsettledEveryMs: 5000, burstAt: 0.1, ...opts };
    this.counts.since = this.o.now();
  }

  get state() { return this.mode; }
  /** idle: off. waiting: 1 check a second. acting: 4 a second. The window list is read 2 a second whenever not idle. */
  setMode(m: ObserverMode) {
    if (m === this.mode) return; if (this.mode === 'idle') this.resetCounts(); this.mode = m; if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (m === 'idle') { this.pending = false; this.calm = 0; return; }
    if (!this.o.manual) { this.timer = setInterval(() => void this.tick(), 1000 / (m === 'acting' ? this.o.actingHz : this.o.waitingHz)); this.timer.unref?.(); }
  }
  /** Forget everything (a new task, or Stop). */
  reset() { this.gen++; this.resetCounts(); this.frames = []; this.events = []; this.actions.clear(); this.prev = this.live = null; this.pending = false; this.calm = 0; this.forcedAt = -Infinity; this.burst = false; this.lastUia = null; }
  private resetCounts() { this.counts = { since: this.o.now(), ticks: 0, skipped: 0, peeks: 0, peekMs: [], kept: 0, keepMs: [], noStream: 0, dropped: 0, maskMs: [], phases: {} }; }
  dispose() { this.setMode('idle'); this.reset(); }

  /** One sampling step. Safe to call from a timer: a step still running makes the next one a no-op. */
  async tick(): Promise<void> {
    if (this.mode === 'idle') return; if (this.busy) { this.counts.skipped++; return; } this.busy = true; this.counts.ticks++;
    try {
      const now = this.o.now();
      const t0 = performance.now(); let s: Uint8Array; try { s = sig8(await this.src.peek()); } catch { this.counts.noStream++; return; } // the stream is not running: nothing to see
      this.counts.peeks++; this.counts.peekMs.push(performance.now() - t0); if (this.counts.peekMs.length > 400) this.counts.peekMs.shift();
      const step = this.live ? difference(this.live, s) : 1; this.live = s;
      const base = this.frames.at(-1)?.signature ?? this.prev;
      if (!base || difference(base, s) > this.o.changeAt) {
        // A new change: which window is in front is asked at once, not at the next 2 Hz slot, so a switch is seen sooner.
        if (!this.pending) {
          this.pendingSince = now;
          if (this.src.foreground && this.src.window) { const q = this.frontNow().then((ok) => { if (!ok) this.lastWindowsAt = -Infinity; }); if (this.o.manual) await q; else void q.catch(() => {}); }
          else this.lastWindowsAt = -Infinity;
        }
        this.pending = true;
      }
      // The window list comes from the helper, which may be busy with a UI Automation read for a kept frame: on the timer
      // it is read beside the sampling (the newest answer wins), so a slow read never makes the peeks skip.
      if (!this.windowsReading && now - this.lastWindowsAt >= 1000 / this.o.windowsHz) {
        this.lastWindowsAt = now; this.windowsReading = true; const r = this.readWindows().finally(() => { this.windowsReading = false; });
        if (this.o.manual) await r; else void r.catch(() => {});
      }
      this.calm = step < this.o.calmBelow ? this.calm + 1 : 0;
      // A sudden large change between two checks (a scroll, a page or dialog opening) is an event of its own, not the
      // steady motion of a video: it lifts the once-per-5-s limit for unsettled screens (to once per second).
      if (step >= this.o.burstAt!) this.burst = true;
      // Kept once the screen settles; or, when something keeps moving (a video playing beside the change), after maxPendingMs.
      const last = this.frames.at(-1), newWindow = !last || last.hwnd !== this.fg.hwnd || last.title !== this.fg.title;
      const unsettled = this.pending && this.calm < this.o.calmTicks && now - this.pendingSince >= this.o.maxPendingMs! && (newWindow || now - this.forcedAt >= (this.burst ? 1000 : this.o.unsettledEveryMs!));
      // Another window came to the front: that is the change, kept at once (not after the screen settles), so a switch is
      // in the ring within the window read's period plus one keep. A later settled picture is kept as its own change.
      const switched = this.pending && !!last && last.hwnd !== this.fg.hwnd; // another window; a new title in the same window waits to settle
      if (this.pending && !this.changeKeeping && (this.calm >= this.o.calmTicks || unsettled || switched)) {
        this.pending = false; this.burst = false; if (unsettled || (switched && this.calm < this.o.calmTicks)) this.forcedAt = now;
        // Keeping a change frame reads UI Automation too (hundreds of ms on a busy page): on the timer it runs beside the
        // sampling, so the next checks are not skipped while it works (manual mode waits for it, as tests expect).
        this.changeKeeping = true; const k = this.keep('change').finally(() => { this.changeKeeping = false; });
        if (this.o.manual) await k; else void k.catch(() => {});
      }
    } finally { this.busy = false; }
  }

  /** Call just before an action runs: keeps a "before" frame and turns sampling up. */
  async beginAction(id: string, label = '') { this.actions.set(id, label); this.setMode('acting'); await this.keep('before', id); }
  /** Call after the action has settled: keeps an "after" frame (with a UI Automation read when available). */
  async endAction(id: string, next: ObserverMode = 'waiting') { const gen = this.gen; await this.keep('after', id, true); if (gen === this.gen) this.setMode(next); } // a reset meanwhile (task over) leaves it idle

  /** The sequence number of the newest frame kept so far (0 before the first). Frames kept later have a higher one. */
  lastSeq(): number { return this.seq; }
  /** The newest kept frame that has a picture. */
  latestStill(): ObservedFrame | null { this.prune(); for (let i = this.frames.length - 1; i >= 0; i--) if (this.frames[i].jpeg) return this.frames[i]; return null; }
  /** The before and after frames of one action. */
  around(actionId: string): { before: ObservedFrame | null; after: ObservedFrame | null } {
    this.prune(); const f = this.frames.filter((x) => x.actionId === actionId);
    return { before: f.find((x) => x.phase === 'before') ?? null, after: [...f].reverse().find((x) => x.phase === 'after') ?? null };
  }
  /** Frames kept after `seq`, and how much the live screen differs from frame `seq` (1 when that frame is gone). */
  changedSince(seq: number): { changed: boolean; diff: number; frames: ObservedFrame[] } {
    this.prune(); const from = this.frames.find((f) => f.seq === seq), frames = this.frames.filter((f) => f.seq > seq);
    const diff = from && this.live ? difference(from.signature, this.live) : from ? (frames.length ? difference(from.signature, frames.at(-1)!.signature) : 0) : 1;
    return { changed: diff > this.o.calmBelow || frames.some((f) => f.diff > this.o.changeAt), diff, frames };
  }
  /**
   * Bytes held by the frame ring: the JPEG strings (UTF-16 in V8 is 1 byte per char for base64, Latin-1 strings), the
   * 96×54 signatures and a small fixed cost per frame. Measured, not estimated from settings.
   */
  memoryBytes(): { frames: number; bytes: number } {
    let bytes = 0; for (const f of this.frames) bytes += frameBytes(f);
    return { frames: this.frames.length, bytes };
  }
  /**
   * The newest `n` kept frames, oldest first, for anything that needs the recent sequence (the live-video path): strictly
   * increasing `seq` and `at`, each with its age in ms. `pictures` (default true) skips frames without a JPEG.
   * Since a frame is kept only once the screen settles after a change (or before/after an action), consecutive frames
   * show different screens.
   */
  recentChanged(n = 8, o: { pictures?: boolean; sinceSeq?: number } = {}): (ObservedFrame & { ageMs: number })[] {
    this.prune(); const now = this.o.now(), pics = o.pictures ?? true;
    return this.frames.filter((f) => (!pics || !!f.jpeg) && (o.sinceSeq === undefined || f.seq > o.sinceSeq)).slice(-Math.max(0, n)).map((f) => ({ ...f, ageMs: Math.max(0, now - f.at) }));
  }
  /**
   * Measured sampling since the last reset or the last start from idle: checks run, checks skipped because the previous one was still running, peeks
   * that read the stream and their latency, frames kept and how long keeping one took. Rates are per second of wall time.
   */
  stats() {
    const c = this.counts, secs = Math.max(0.001, (this.o.now() - c.since) / 1000), q = (a: number[], p: number) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.max(0, Math.ceil(p * s.length) - 1)]); };
    return { mode: this.mode, seconds: +secs.toFixed(2), ticks: c.ticks, skipped: c.skipped, noStream: c.noStream, dropped: c.dropped, peeks: c.peeks, peekHz: +(c.peeks / secs).toFixed(2), peekMs: { p50: q(c.peekMs, 0.5), p95: q(c.peekMs, 0.95) }, kept: c.kept, keepMs: { p50: q(c.keepMs, 0.5), p95: q(c.keepMs, 0.95) }, maskMs: { n: c.maskMs.length, p50: q(c.maskMs, 0.5), p95: q(c.maskMs, 0.95) }, keepSteps: Object.fromEntries(Object.entries(c.phases).map(([k, v]) => [k, { p50: q(v, 0.5), p95: q(v, 0.95) }])), ...this.memoryBytes() };
  }
  /** All kept frames, oldest first. */
  list(): ObservedFrame[] { this.prune(); return [...this.frames]; }
  /** The last `n` things seen, oldest first, as short lines for the prompt: `[-3.2s] after "Open chrome": "New Tab - Google Chrome", screen changed 42%`. */
  timeline(n = 6): string[] {
    this.prune(); const now = this.o.now();
    return this.events.slice(-n).map((e) => `[-${Math.max(0, (now - e.at) / 1000).toFixed(1)}s] ${e.text}`);
  }

  private async readWindows() {
    // Reads can overlap (the timer's and a kept frame's): an answer older than one already applied is dropped.
    const my = ++this.winSeq; let ws: WindowInfo[]; try { ws = await this.src.windows(); } catch { return; }
    if (my < this.winApplied) return; this.winApplied = my;
    this.setFront(frontWindow(ws));
  }
  private setFront(w: WindowInfo | null) {
    const hwnd = w?.hwnd ?? null, title = w?.title ?? '', rect = w?.rect ? [...w.rect] as [number, number, number, number] : undefined;
    if (hwnd !== this.fg.hwnd || title !== this.fg.title) { if (this.fg.hwnd !== null || this.fg.title) this.event(hwnd !== this.fg.hwnd ? `window in front: "${short(title)}"` : `title changed to "${short(title)}"`); }
    this.fg = { hwnd, title, ...(rect ? { rect } : {}) };
  }
  /**
   * Which window is in front, without the window list (which describes every window and can take a second when an app
   * hangs): the one-call foreground handle, and only that window described when it is new. False when the source cannot
   * tell (no such calls, SPIDY's own window, an error): the caller then reads the list.
   */
  private async frontNow(): Promise<boolean> {
    if (!this.src.foreground || !this.src.window) return false;
    const my = ++this.winSeq, h = await this.src.foreground().catch(() => null); if (h === null || my < this.winApplied) return false;
    if (h === this.fg.hwnd) return true;
    const w = await this.src.window(h).catch(() => null); if (!w || my < this.winApplied) return false;
    this.winApplied = my; this.setFront(w); return true;
  }
  private event(text: string) { this.events.push({ at: this.o.now(), text }); if (this.events.length > 60) this.events.splice(0, this.events.length - 60); }

  /**
   * Keeps one frame. Password fields are masked from a UI Automation read of the window in front: a fresh one when the
   * source can read in the background, else the last one if the screen has hardly changed since. Otherwise no picture.
   */
  private keep(phase: ObservedFrame['phase'], actionId?: string, readUia = phase === 'change'): Promise<void> {
    const run = this.keeping.then(() => this.keepNow(phase, actionId, readUia)); this.keeping = run.catch(() => {}); return run;
  }
  private async keepNow(phase: ObservedFrame['phase'], actionId?: string, readUia = phase === 'change') {
    const t0 = performance.now(), gen = this.gen;
    // The window list read since this change began is fresh enough; otherwise it is read now.
    // Which window is in front: the quick calls when the source has them, else the window list.
    const tp = performance.now(); if (!(await this.frontNow())) await this.readWindows(); this.phase('pre', tp);
    const hwnd = this.fg.hwnd;
    try { this.live = sig8(await this.src.peek()); } catch { /* the still below will fail too */ }
    let uia: ObservedFrame['uia']; let secure: Rect[] | null = null, fast = false;
    // The picture is masked from the quick password-field search (one UI Automation query for the password fields'
    // rectangles, fresh for this picture), not the full read, which can take a second on a big window. The full read
    // follows after the picture, for the frame's element summary.
    if (readUia && hwnd !== null && this.src.passwords) {
      const t = performance.now(), pw = await this.src.passwords(hwnd).catch(() => null);
      if (pw) { secure = pw; fast = true; this.counts.maskMs.push(performance.now() - t); if (this.counts.maskMs.length > 200) this.counts.maskMs.shift(); }
    }
    if (readUia && !fast && hwnd !== null && this.src.snapshot) {
      const snap = await this.src.snapshot(hwnd).catch(() => null);
      if (snap) { uia = this.summarize(hwnd, snap); secure = snap.secure; }
    }
    // No fresh read: an older mask is trusted only for the same window on a screen that has hardly changed since.
    const fits = (m: { hwnd: number; signature: ArrayLike<number> } | null | undefined): boolean => !!m && m.hwnd === hwnd && !!this.live && m.signature.length > 0 && difference(m.signature, this.live) <= this.o.changeAt;
    if (!secure && fits(this.lastUia)) secure = this.lastUia!.secure;
    if (!secure) { const k = this.src.knownMask?.() ?? null; if (k && fits(k)) secure = k.secure; }
    const ts = performance.now(); let g; try { g = await this.src.still(secure); } catch { return; } this.phase('still', ts);
    if (gen !== this.gen) return; // cleared while this frame was being taken
    // Another window came to the front while this frame was being taken (the UI Automation read can take a second): the
    // picture may show it under the old window's name and password mask. It is not kept; the next check keeps it properly.
    // Checked with the one-call foreground handle; only a different answer costs a full window-list read to be sure.
    const tw = performance.now(); if (!(await this.frontNow())) await this.readWindows(); this.phase('post', tw);
    if (this.fg.hwnd !== hwnd) { this.pending = true; this.pendingSince = this.o.now(); this.counts.dropped++; return; }
    const signature = sig8(g.signature), last = this.frames.at(-1), label = actionId ? this.actions.get(actionId) ?? '' : '';
    // Never let a frame's time run backwards (the capture window's clock and ours are the same wall clock, but be safe).
    const at = Math.max(g.at || this.o.now(), last?.at ?? 0);
    const f: ObservedFrame = { seq: ++this.seq, at, phase, ...(actionId ? { actionId } : {}), ...(label ? { action: label } : {}), hwnd, title: this.fg.title, ...(this.fg.rect ? { rect: this.fg.rect } : {}), signature, diff: last ? difference(last.signature, signature) : 1, jpeg: g.jpeg, width: g.width, height: g.height, ...(uia ? { uia } : {}) };
    if (fast && this.src.snapshot) { const fill = this.fillUia(f, hwnd!); if (this.o.manual) await fill; }
    this.frames.push(f); this.prev = signature; this.live ??= signature; this.prune(); this.counts.kept++; this.counts.keepMs.push(performance.now() - t0); if (this.counts.keepMs.length > 200) this.counts.keepMs.shift();
    const what = phase === 'change' ? 'screen changed' : phase === 'before' ? `before "${short(label || actionId!, 50)}"` : `after "${short(label || actionId!, 50)}"`;
    const extra = uia && (uia.added.length || uia.removed.length) ? `; new: ${uia.added.slice(0, 3).join(', ') || 'none'}` : '';
    this.event(`${what}: "${short(f.title)}"${phase === 'before' ? '' : `, ${pct(f.diff)} of the screen differs`}${extra}`);
  }
  /** The element summary of a UIA read (what was added or removed since the last read of the same window); it becomes the last read. */
  private summarize(hwnd: number, snap: { elements: UiElement[]; secure: Rect[] }, signature?: Uint8Array): NonNullable<ObservedFrame['uia']> {
    const names = new Set(snap.elements.map((e) => `${e.role} "${short(e.name, 50)}"`).filter((x) => !x.endsWith(' ""')));
    const old = this.lastUia?.hwnd === hwnd ? this.lastUia.names : null;
    this.lastUia = { hwnd, names, secure: snap.secure, signature: signature ?? this.live ?? new Uint8Array() };
    return { count: snap.elements.length, added: old ? [...names].filter((x) => !old.has(x)).slice(0, 8) : [], removed: old ? [...old].filter((x) => !names.has(x)).slice(0, 8) : [] };
  }
  /** The full read for a frame that was masked from the quick search: filled in when it arrives; one at a time. */
  private fillUia(f: ObservedFrame, hwnd: number): Promise<void> {
    if (this.uiaFilling) return Promise.resolve(); this.uiaFilling = true; const gen = this.gen;
    return this.src.snapshot!(hwnd).then((snap) => { if (snap && gen === this.gen) f.uia = this.summarize(hwnd, snap, f.signature); }, () => {}).finally(() => { this.uiaFilling = false; });
  }
  /** How long each step of keeping a frame took (the last 100 of each), for stats(). */
  private phase(name: string, t0: number) { const a = (this.counts.phases[name] ??= []); a.push(performance.now() - t0); if (a.length > 100) a.shift(); }
  private prune() {
    const cut = this.o.now() - this.o.maxAgeMs;
    while (this.frames.length && (this.frames.length > this.o.maxFrames || this.frames[0].at < cut)) this.frames.shift();
    // Byte cap (8 GB laptop): a full-HD screen gives larger JPEGs than the 1366 px frames the frame count was sized for.
    let bytes = this.memoryBytes().bytes; while (this.frames.length > 2 && bytes > this.o.maxBytes!) bytes -= frameBytes(this.frames.shift()!);
    while (this.events.length && this.events[0].at < cut) this.events.shift();
  }
}

/** Bytes one kept frame holds (its JPEG string, signature, fixed record cost and texts). */
function frameBytes(f: ObservedFrame): number { return (f.jpeg?.length ?? 0) + f.signature.byteLength + 256 + (f.title.length + (f.action?.length ?? 0)) * 2; }

/** One neighbour of an element: its index in the element list, the element, and the gap between them in pixels. */
export interface Near { i: number; e: UiElement; gap: number }
export interface Neighbours { anchor: number; left: Near[]; right: Near[]; above: Near[]; below: Near[] }

/**
 * The nearest elements in the same row (left, right) and the same column (above, below) of one element, from the
 * rectangles UI Automation reported. `id` is the element's index (#N) or its UI Automation id. Elements that contain the
 * anchor or lie inside it (its window, its own label) are not neighbours. Null when the element is unknown.
 */
export function neighbours(elements: UiElement[], id: number | string, limit = 2): Neighbours | null {
  const a = typeof id === 'number' ? id : elements.findIndex((e) => e.id === id), e = elements[a]; if (!e || e.rect[2] < 2 || e.rect[3] < 2) return null;
  const [ax, ay, aw, ah] = e.rect, ar = ax + aw, ab = ay + ah, out: Neighbours = { anchor: a, left: [], right: [], above: [], below: [] }, slack = 4;
  const overlap = (p1: number, l1: number, p2: number, l2: number) => Math.max(0, Math.min(p1 + l1, p2 + l2) - Math.max(p1, p2));
  const seen = new Set<string>();
  elements.forEach((c, i) => {
    if (i === a || c.rect[2] < 2 || c.rect[3] < 2) return; const [x, y, w, h] = c.rect, r = x + w, b = y + h;
    if ((x <= ax && y <= ay && r >= ar && b >= ab) || (x >= ax && y >= ay && r <= ar && b <= ab)) return; // container or contained
    const key = `${x},${y},${w},${h},${c.name}`; if (seen.has(key)) return; seen.add(key);
    const row = overlap(y, h, ay, ah) >= 0.5 * Math.min(h, ah), col = overlap(x, w, ax, aw) >= 0.5 * Math.min(w, aw);
    if (row && r <= ax + slack) out.left.push({ i, e: c, gap: Math.max(0, ax - r) });
    else if (row && x >= ar - slack) out.right.push({ i, e: c, gap: Math.max(0, x - ar) });
    else if (col && b <= ay + slack) out.above.push({ i, e: c, gap: Math.max(0, ay - b) });
    else if (col && y >= ab - slack) out.below.push({ i, e: c, gap: Math.max(0, y - ab) });
  });
  // Ties go to the one best lined up with the anchor (centre to centre across the direction of travel).
  const off = (p: Near, k: string) => k === 'left' || k === 'right' ? Math.abs(p.e.rect[1] + p.e.rect[3] / 2 - (ay + ah / 2)) : Math.abs(p.e.rect[0] + p.e.rect[2] / 2 - (ax + aw / 2));
  // A control's own text or icon inside it is the same neighbour: keep the outer one.
  const inside = (p: Near, q: Near) => p !== q && p.e.rect[0] >= q.e.rect[0] && p.e.rect[1] >= q.e.rect[1] && p.e.rect[0] + p.e.rect[2] <= q.e.rect[0] + q.e.rect[2] && p.e.rect[1] + p.e.rect[3] <= q.e.rect[1] + q.e.rect[3];
  for (const k of ['left', 'right', 'above', 'below'] as const) out[k] = out[k].filter((p, _, all) => !all.some((q) => inside(p, q))).sort((p, q) => p.gap - q.gap || off(p, k) - off(q, k) || p.i - q.i).slice(0, limit);
  return out;
}

/** Neighbours as prompt lines: `left of #12 "File": #11 MenuItem "Home" (8 px)`. */
export function neighbourLines(elements: UiElement[], n: Neighbours): string[] {
  const name = (i: number) => `#${i} ${elements[i].role} "${short(elements[i].name.replace(/"/g, "'"), 60)}"`, out: string[] = [];
  const where = { left: 'left of', right: 'right of', above: 'above', below: 'below' } as const;
  for (const k of ['left', 'right', 'above', 'below'] as const) if (n[k].length) out.push(`${where[k]} ${name(n.anchor)}: ${n[k].map((x) => `${name(x.i)} (${Math.round(x.gap)} px)`).join('; ')}`);
  return out.length ? out : [`nothing is next to ${name(n.anchor)} in the controls Windows reported`];
}
