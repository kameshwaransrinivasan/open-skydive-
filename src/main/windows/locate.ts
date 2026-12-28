import type { WindowInfo } from '../../shared/types';

/**
 * Common window identification for SPIDY COMPUTER: one module that the agent (desktop-live.ts), the screen observer, the
 * one-app capture setting (main.ts) and the integration tests all use to find, choose and re-check a window.
 *
 * A window is identified by what Windows says about it: its handle (HWND), process id, process name and image path, window
 * class, visibility, minimized / maximized / fullscreen state, bounds, monitor and foreground state. The title is only one
 * criterion among these: it is matched as a pattern and, unless `titleRequired`, only used to RANK windows that already
 * passed the identity filters, because titles change while a page loads ("Loading…", "404 Not Found", a channel name).
 *
 * Nothing here guesses silently: a lookup returns the window together with why it was chosen, or a typed failure
 * ('not_found' with the closest candidates and why each was rejected, 'ambiguous' when several fit and one was required,
 * 'cancelled', 'closed' / 'reused' when a known handle no longer names the same window).
 */

export type Pattern = string | RegExp;
const test = (p: Pattern, s: string) => (typeof p === 'string' ? s.toLowerCase() === p.toLowerCase() : p.test(s));
const fileOf = (exe = '') => exe.split(/[\\/]/).pop() ?? '';

export interface WindowQuery {
  /** This exact window (its handle). */
  hwnd?: number;
  /** Windows of these processes only (e.g. the process that was launched). */
  pid?: number | number[];
  /** Process name without `.exe` (`chrome`, `notepad`, `explorer`), or a pattern. */
  process?: Pattern;
  /** Full image path or file name of the process (`C:\…\chrome.exe`, `chrome.exe`), or a pattern. */
  exe?: Pattern;
  /** Window class (`Chrome_WidgetWin_1`, `Notepad`, `CabinetWClass`, `XLMAIN`), or a pattern. */
  className?: Pattern;
  /** Title pattern: ranks candidates; a hard filter only when `titleRequired`. */
  title?: Pattern;
  titleRequired?: boolean;
  /** Handles that existed before (a launch): only windows NOT in it, i.e. windows that opened since. */
  newSince?: Iterable<number>;
  /** Never these processes (SPIDY's own windows). */
  excludePids?: Iterable<number>;
  /** 'exclude' (default): a minimized window does not count; 'include': it does; 'only': only minimized ones. */
  minimized?: 'exclude' | 'include' | 'only';
  /** Smallest size that counts as a real window, in px (default 80 × 60; a minimized window is exempt). */
  minSize?: [number, number];
  /** On this monitor only (device name as the helper reports it, e.g. `\\.\DISPLAY1`). */
  monitor?: string;
  /** Extra condition, e.g. on the rect. */
  where?: (w: WindowInfo) => boolean;
}

/** Why a window does not match a query (empty when it matches). */
export function rejects(w: WindowInfo, q: WindowQuery): string[] {
  const why: string[] = [];
  if (q.hwnd !== undefined && w.hwnd !== q.hwnd) why.push('other handle');
  if (q.pid !== undefined && !(Array.isArray(q.pid) ? q.pid : [q.pid]).includes(w.pid)) why.push(`process id ${w.pid}`);
  if (q.excludePids && new Set(q.excludePids).has(w.pid)) why.push('excluded process');
  if (q.process !== undefined && !test(q.process, w.process)) why.push(`process ${w.process}`);
  if (q.exe !== undefined) { const e = w.exe ?? ''; if (!(test(q.exe, e) || test(q.exe, fileOf(e)))) why.push(`image ${fileOf(e) || 'unknown'}`); }
  if (q.className !== undefined && !test(q.className, w.className)) why.push(`class ${w.className}`);
  if (q.titleRequired && q.title !== undefined && !test(q.title, w.title)) why.push('title does not match');
  if (q.newSince && new Set(q.newSince).has(w.hwnd)) why.push('existed before');
  const m = q.minimized ?? 'exclude';
  if (m === 'exclude' && w.minimized) why.push('minimized'); if (m === 'only' && !w.minimized) why.push('not minimized');
  const [mw, mh] = q.minSize ?? [80, 60]; if (!w.minimized && (w.rect[2] < mw || w.rect[3] < mh)) why.push(`too small (${w.rect[2]}x${w.rect[3]})`);
  if (w.visible === false) why.push('not visible');
  if (q.monitor !== undefined && w.monitor !== undefined && w.monitor !== q.monitor) why.push(`on ${w.monitor}`);
  if (q.where && !q.where(w)) why.push('condition not met');
  return why;
}
export const matches = (w: WindowInfo, q: WindowQuery) => rejects(w, q).length === 0;

/**
 * Order among windows that match: the title pattern first (when given), then the window in front, then not minimized,
 * then windows that opened most recently (higher in the z-order list from the helper = listed earlier), then the largest.
 */
function rank(list: WindowInfo[], q: WindowQuery): WindowInfo[] {
  const pos = new Map(list.map((w, i) => [w.hwnd, i]));
  const key = (w: WindowInfo) => [q.title !== undefined && test(q.title, w.title) ? 0 : 1, w.foreground ? 0 : 1, w.minimized ? 1 : 0, pos.get(w.hwnd) ?? 0, -(w.rect[2] * w.rect[3])];
  return [...list].sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; });
}

export type Found = { ok: true; window: WindowInfo; candidates: number; titleMatched: boolean };
export type NotFound = { ok: false; error: 'not_found' | 'ambiguous' | 'cancelled' | 'timeout'; detail: string; near: { window: string; why: string[] }[] };

/** A short, private-safe description of a window for errors and logs (process, class, size; title cut short). */
export const describeWindow = (w: WindowInfo) => `${w.process || '?'} pid ${w.pid} ${w.className} ${w.rect[2]}x${w.rect[3]}${w.minimized ? ' minimized' : w.maximized ? ' maximized' : ''} "${w.title.slice(0, 40)}"`;

/**
 * Chooses one window. `pick`: 'best' (default) the first in rank order; 'only' fails as ambiguous when more than one fits
 * the identity filters and the title (if any) does not single one out. `prefer`: tiers tried in order; the first tier with
 * a match wins (e.g. "the browser in front", then "Chrome, not minimized", then "any browser").
 */
export function chooseWindow(list: WindowInfo[], q: WindowQuery, o: { pick?: 'best' | 'only'; prefer?: WindowQuery[] } = {}): Found | NotFound {
  // An open popup menu is listed with the windows (to see that it opened) but is never the window asked for.
  list = list.filter((w) => !w.menu);
  const tiers = o.prefer?.length ? o.prefer.map((p) => ({ ...q, ...p })) : [q];
  for (const t of tiers) {
    const ok = list.filter((w) => matches(w, t)); if (!ok.length) continue;
    const ranked = rank(ok, t), titled = t.title !== undefined ? ranked.filter((w) => test(t.title!, w.title)) : ranked;
    if ((o.pick ?? 'best') === 'only' && (titled.length || ranked.length) > 1 && titled.length !== 1)
      return { ok: false, error: 'ambiguous', detail: `${titled.length || ranked.length} windows fit`, near: (titled.length ? titled : ranked).slice(0, 5).map((w) => ({ window: describeWindow(w), why: [] })) };
    const w = titled[0] ?? ranked[0];
    return { ok: true, window: w, candidates: ok.length, titleMatched: t.title !== undefined && test(t.title, w.title) };
  }
  const near = list.map((w) => ({ w, why: rejects(w, q) })).filter((x) => x.why.length <= 2).slice(0, 6).map((x) => ({ window: describeWindow(x.w), why: x.why }));
  return { ok: false, error: 'not_found', detail: 'no window fits', near };
}

/**
 * Waits for a window: the list is read every `intervalMs` until one fits or `timeoutMs` passes. With `stableMs`, the same
 * window must keep fitting for that long (a window that opens and is replaced at once, as some launchers do, is not taken).
 * When a title pattern is given and `titleWaitMs` is set, a window that fits the identity filters but not yet the title is
 * waited on until then (pages load), and is returned with `titleMatched: false` if the title never matches.
 */
export async function waitForWindow(list: () => Promise<WindowInfo[]>, q: WindowQuery, o: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal; pick?: 'best' | 'only'; prefer?: WindowQuery[]; stableMs?: number; titleWaitMs?: number } = {}): Promise<Found | NotFound> {
  const end = Date.now() + (o.timeoutMs ?? 15_000), titleEnd = Date.now() + (o.titleWaitMs ?? 0), every = o.intervalMs ?? 250;
  let last: Found | NotFound = { ok: false, error: 'timeout', detail: 'not looked yet', near: [] }, since = 0, held = -1;
  for (;;) {
    if (o.signal?.aborted) return { ok: false, error: 'cancelled', detail: 'stopped', near: [] };
    let ws: WindowInfo[] = []; try { ws = await list(); } catch (e) { last = { ok: false, error: 'not_found', detail: `window list failed: ${(e as Error).message}`, near: [] }; }
    if (ws.length) last = chooseWindow(ws, q, { pick: o.pick, prefer: o.prefer });
    if (last.ok) {
      if (last.window.hwnd !== held) { held = last.window.hwnd; since = Date.now(); }
      const stable = Date.now() - since >= (o.stableMs ?? 0), titled = last.titleMatched || q.title === undefined || Date.now() >= titleEnd;
      if (stable && titled) return last;
    } else held = -1;
    if (Date.now() >= end) return last.ok ? last : { ...last, error: last.error === 'ambiguous' ? 'ambiguous' : 'timeout', detail: `${last.detail} within ${o.timeoutMs ?? 15_000} ms` };
    await new Promise((r) => setTimeout(r, every));
  }
}

export type Validity = { ok: true; window: WindowInfo; changed: string[] } | { ok: false; state: 'closed' | 'reused' | 'minimized' | 'hidden'; detail: string; window?: WindowInfo };
/**
 * Re-checks a window known from earlier before it is used (captured, typed into, verified): the handle must still name a
 * window, of the SAME process and class (Windows reuses handles, so a different pid or class means a different window),
 * visible and, unless allowed, not minimized. What changed since (moved, resized, title, maximized) is reported.
 */
export function checkWindow(known: WindowInfo, now: WindowInfo | null | undefined, o: { allowMinimized?: boolean } = {}): Validity {
  if (!now) return { ok: false, state: 'closed', detail: 'the window has closed' };
  if (now.pid !== known.pid || now.className !== known.className) return { ok: false, state: 'reused', detail: `the handle now belongs to another window (${describeWindow(now)})`, window: now };
  if (now.visible === false) return { ok: false, state: 'hidden', detail: 'the window is hidden', window: now };
  if (now.minimized && !o.allowMinimized) return { ok: false, state: 'minimized', detail: 'the window is minimized', window: now };
  return { ok: true, window: now, changed: windowDiff(known, now) };
}

/** What changed about one window between two reads. */
export function windowDiff(a: WindowInfo, b: WindowInfo): string[] {
  const c: string[] = [], [x0, y0, w0, h0] = a.rect, [x1, y1, w1, h1] = b.rect;
  if (a.minimized !== b.minimized) c.push(b.minimized ? 'minimized' : 'restored');
  if (!!a.maximized !== !!b.maximized) c.push(b.maximized ? 'maximized' : 'unmaximized');
  if (!!a.fullscreen !== !!b.fullscreen) c.push(b.fullscreen ? 'fullscreen' : 'left fullscreen');
  if (!a.minimized && !b.minimized) { if (Math.abs(w1 - w0) > 2 || Math.abs(h1 - h0) > 2) c.push('resized'); if (Math.abs(x1 - x0) > 2 || Math.abs(y1 - y0) > 2) c.push('moved'); }
  if (a.title !== b.title) c.push('title changed');
  if (a.monitor !== undefined && b.monitor !== undefined && a.monitor !== b.monitor) c.push('monitor changed');
  if (a.foreground !== b.foreground) c.push(b.foreground ? 'came to the front' : 'went to the back');
  return c;
}
export interface WindowEvent { kind: 'opened' | 'closed' | 'changed' | 'foreground'; hwnd: number; what?: string[]; window?: WindowInfo }
/** Windows that opened, closed or changed between two lists, and the window in front changing. */
export function windowEvents(before: WindowInfo[], after: WindowInfo[]): WindowEvent[] {
  const a = new Map(before.map((w) => [w.hwnd, w])), b = new Map(after.map((w) => [w.hwnd, w])), out: WindowEvent[] = [];
  for (const [h, w] of b) { const p = a.get(h); if (!p) out.push({ kind: 'opened', hwnd: h, window: w }); else if (p.pid !== w.pid || p.className !== w.className) out.push({ kind: 'closed', hwnd: h, window: p }, { kind: 'opened', hwnd: h, window: w }); else { const d = windowDiff(p, w).filter((x) => !/front|back/.test(x)); if (d.length) out.push({ kind: 'changed', hwnd: h, what: d, window: w }); } }
  for (const [h, w] of a) if (!b.has(h)) out.push({ kind: 'closed', hwnd: h, window: w });
  const fa = before.find((w) => w.foreground)?.hwnd, fb = after.find((w) => w.foreground)?.hwnd; if (fb !== undefined && fa !== fb) out.push({ kind: 'foreground', hwnd: fb, window: b.get(fb) });
  return out;
}

/**
 * The window the person is working in: the foreground window that is not SPIDY's own, else the topmost one that is not
 * minimized. (Used by the observer and by each planning look, so both always mean the same window.)
 */
export function frontWindow(list: WindowInfo[], excludePids: Iterable<number> = []): WindowInfo | null {
  const own = new Set(excludePids);
  return list.find((w) => w.foreground && !w.menu && !own.has(w.pid)) ?? list.find((w) => !w.minimized && !w.menu && !own.has(w.pid)) ?? null;
}

/** Every window that is not SPIDY's own and not an open popup menu (the "open apps" list and the planner's list of other windows). */
export function otherWindows(list: WindowInfo[], excludePids: Iterable<number> = []): WindowInfo[] { const own = new Set(excludePids); return list.filter((w) => !own.has(w.pid) && !w.menu); }

/** The open popup menus in a window list (see WindowInfo.menu), optionally only one process's. */
export function openMenus(list: WindowInfo[], pid?: number): WindowInfo[] { return list.filter((w) => w.menu && (pid === undefined || w.pid === pid)); }

/**
 * The open window of an app by name (process, image file, or a title ending in " <name>"), never one of SPIDY's own:
 * the one in front, else not minimized, else the most recent (chooseWindow's ranking). Used for "open X" when X is open.
 */
export function windowOfApp(list: WindowInfo[], name: string, excludePids: Iterable<number> = []): WindowInfo | null {
  const r = chooseWindow(list, { excludePids, minimized: 'include', minSize: [0, 0], where: (w) => isWindowOf(w, name) });
  return r.ok ? r.window : null;
}

/**
 * A window remembered across reads (the one-app capture target, the window a task works in): its handle is only trusted
 * while the process and class are the same (Windows reuses handles). `follow` re-reads it; a closed or reused handle is an
 * error, never a silent switch to another window.
 */
export class WindowHandle {
  private known: WindowInfo | null = null;
  constructor(readonly hwnd: number) {}
  /** Checks the window as listed now; the first read becomes the identity. */
  follow(now: WindowInfo | null | undefined, o: { allowMinimized?: boolean } = {}): Validity {
    if (!this.known) { if (!now) return { ok: false, state: 'closed', detail: 'the window has closed' }; this.known = now; return { ok: true, window: now, changed: [] }; }
    const v = checkWindow(this.known, now, { allowMinimized: o.allowMinimized ?? true }); if (v.ok) this.known = v.window; return v;
  }
  get identity() { return this.known; }
}

/** The app a name means: its process name, its title, or a title ending in " <name>" (" - Notepad"). Not a tab that mentions it. */
export function isWindowOf(w: WindowInfo, name: string) { const q = name.toLowerCase().trim().replace(/\.exe$/, ''), t = w.title.toLowerCase(); return !!q && (w.process.toLowerCase() === q || fileOf(w.exe).toLowerCase() === `${q}.exe` || t === q || t.endsWith(` ${q}`)); }
/** The window an app name from Settings means (one-app capture): exact title, title containing it, process name, then a process name containing it. */
export function pick(windows: WindowInfo[], title: string): WindowInfo | undefined { const q = title.toLowerCase().trim(); if (!q) return undefined; return windows.find((w) => w.title.toLowerCase() === q) ?? windows.find((w) => w.title.toLowerCase().includes(q)) ?? windows.find((w) => w.process.toLowerCase() === q.replace(/\.exe$/, '')) ?? windows.find((w) => q.length > 3 && w.process.toLowerCase().includes(q)); }

/** Browsers SPIDY drives through the address bar. */
export const BROWSER_PROCESS = /^(?:chrome|msedge|firefox|brave|opera|vivaldi)$/i;

// ------------------------------------------------------------------------------------------------- browser pages
/** An address as a browser's address bar shows it: no scheme, no `www.`, no trailing slash. */
export const bareAddress = (u: string) => u.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
/** Titles of browser error pages: a page that loaded but is not the page that was asked for. */
export const ERROR_PAGE_TITLE = /^(?:404\b|Not Found\b|This site can.t be reached|.*\bis not available\b|Error \d{3}\b)/i;
/**
 * Whether a browser window shows the page that was asked for: the address bar (the first non-empty Edit, as UI Automation
 * reads it) holds the address or its site, the title is not an error page, and the web content itself is exposed (at least
 * `minContent` controls below the toolbar, not only the browser's own buttons). Pure: the caller reads the elements.
 */
export function browserPage(w: WindowInfo, elements: { role: string; value?: string; rect: [number, number, number, number] }[], url: string, minContent = 5): { ok: boolean; state: 'ready' | 'error page' | 'other address' | 'loading'; address: string; content: number } {
  const address = elements.find((e) => e.role === 'Edit' && typeof e.value === 'string' && e.value.length > 0)?.value ?? '';
  const content = elements.filter((e) => e.rect[1] > w.rect[1] + 110 && e.rect[2] > 4 && e.rect[3] > 4).length;
  if (ERROR_PAGE_TITLE.test(w.title)) return { ok: false, state: 'error page', address, content };
  const want = bareAddress(url).split(/[?#]/)[0], have = bareAddress(address).split(/[?#]/)[0];
  const there = /^chrome:|^edge:|^about:/i.test(url) || (!!have && (have.startsWith(want) || (want.includes('/') ? false : have.startsWith(want.split('/')[0]))));
  if (!there) return { ok: false, state: address ? 'other address' : 'loading', address, content };
  return content >= minContent ? { ok: true, state: 'ready', address, content } : { ok: false, state: 'loading', address, content };
}
