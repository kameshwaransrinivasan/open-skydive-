import type { Adapter, ChatChunk, ImagePart } from '../providers/types';
import type { Rect, UiElement, WindowInfo } from '../../shared/types';
import { difference } from './desktop';
import { verticalShift } from './video';
import { padFrame, unpadBox, type Padded } from './frame-pad';
import { LOCATE_ONE_SCHEMA, LOCATE_SYSTEM, sameImage, type Box } from './compare';

/**
 * SCR-02 beyond window moves: timestamped earlier/current screenshots (not video) of a change MEASURED on this computer are
 * interpreted by the local Qwen3.5-2B, event by event.
 *
 * 1. `lookState` keeps a compact digest of what each planning look measured (window list, dialogs, open menu, browser address
 *    and selected tab, text anchors), and `detectChange` classifies the change from the previous look to this one into one
 *    typed event: minimize/restore, dialog, menu, app switch, foreground change, browser tab switch, navigation, title change,
 *    resize, move, scroll or content update. Nothing is sent to the model when nothing changed (change-triggered only).
 * 2. `interpretChange` asks Qwen ONE structured question about EACH frame on its own (one picture per request, JSON schema,
 *    temperature 0.2; frames padded so edges stay visible): the question that fits the event (which window is in front, is a
 *    dialog/menu open, which tab is selected, what address is shown, where is this window / this text). The interpretation is
 *    derived from Qwen's two answers.
 * 3. The measurement only ACCEPTS or REJECTS that interpretation; a rejected one gets one corrective request that never says
 *    what was measured, and a second rejection is reported as unreliable. Qwen's answer is never replaced by the measurement.
 * Window moves keep their own path (compare.ts locateAndCompare via Orchestrator.compare), which this module also classifies.
 */
export type ChangeType = 'move' | 'resize' | 'scroll' | 'app_switch' | 'foreground' | 'tab_switch' | 'navigation' | 'title_change' | 'dialog' | 'menu' | 'content_update' | 'minimize_restore';
export const CHANGE_TYPES: ChangeType[] = ['move', 'resize', 'scroll', 'app_switch', 'foreground', 'tab_switch', 'navigation', 'title_change', 'dialog', 'menu', 'content_update', 'minimize_restore'];

export interface LookWindow { hwnd: number; title: string; pid: number; className: string; minimized: boolean; rect: Rect }
/** What one planning look measured, in a few hundred bytes (no pictures). */
export interface LookState {
  hwnd: number | null; pid: number | null; title: string; className: string; rect?: Rect;
  windows: LookWindow[];
  /** Titles of dialogs shown: a dialog window (#32770, or a new owned window of the same app) or a Window element inside the app. */
  dialogs: string[];
  /** An open drop-down or context menu, and some of its items. */
  menuOpen: boolean; menuItems: string[];
  /** Browser only: the address bar's text and the selected tab's name. */
  address: string | null; tab: string | null;
  /** A digest (not the text) of the editable text in the window in front: Edit and Document values, password fields excluded. */
  content?: string;
  /** Text controls with their screen rectangles, for scrolling. */
  anchors: { text: string; rect: Rect }[];
}

const ADDRESS = /address and search bar|address bar|search or type (?:web )?address|search or enter (?:web )?address/i;
const BROWSER_CLASS = /^Chrome_WidgetWin_|^MozillaWindowClass$/;
export function lookState(o: { windows: WindowInfo[]; active: WindowInfo | null; elements: UiElement[] }): LookState {
  const a = o.active, els = o.elements ?? [];
  const inside = (r: Rect) => !a || (r[0] + r[2] / 2 >= a.rect[0] && r[0] + r[2] / 2 <= a.rect[0] + a.rect[2] && r[1] + r[3] / 2 >= a.rect[1] && r[1] + r[3] / 2 <= a.rect[1] + a.rect[3]);
  const windows: LookWindow[] = (o.windows ?? []).map((w) => ({ hwnd: w.hwnd, title: w.title, pid: w.pid, className: w.className, minimized: w.minimized, rect: w.rect }));
  const dialogWins = windows.filter((w) => !w.minimized && w.className === '#32770').map((w) => w.title);
  const dialogEls = els.filter((e) => e.role === 'Window' && e.name.trim() && (!a || e.name.trim() !== a.title.trim())).map((e) => e.name.trim());
  const menus = els.filter((e) => e.role === 'Menu' && e.rect[2] > 0 && e.rect[3] > 0);
  const menuItems = els.filter((e) => e.role === 'MenuItem' && menus.some((m) => e.rect[1] >= m.rect[1] && e.rect[1] < m.rect[1] + m.rect[3] && e.rect[0] >= m.rect[0] - 2 && e.rect[0] < m.rect[0] + m.rect[2])).map((e) => e.name.trim()).filter(Boolean);
  const browser = !!a && BROWSER_CLASS.test(a.className);
  const address = browser ? (els.find((e) => (e.role === 'Edit' || e.role === 'ComboBox') && ADDRESS.test(e.name))?.value ?? null) : null;
  const tab = browser ? (els.find((e) => e.role === 'TabItem' && e.state === 'Selected')?.name ?? null) : null;
  const anchors = els.filter((e) => (e.role === 'Text' || e.role === 'Hyperlink' || e.role === 'ListItem' || e.role === 'DataItem') && !e.password && e.name.trim().length >= 6 && e.name.trim().length <= 60 && e.rect[3] > 0 && e.rect[3] < 80 && inside(e.rect))
    .slice(0, 60).map((e) => ({ text: e.name.trim(), rect: e.rect }));
  // Content: only a digest of the editable text is kept (FNV-1a), so a typed or loaded text change is measured without storing it.
  let fnv = 0x811c9dc5; for (const e of els) if ((e.role === 'Edit' || e.role === 'Document') && !e.password && !(browser && ADDRESS.test(e.name)) && inside(e.rect)) for (const ch of `${e.name}\u0001${e.value ?? ''}\u0002`) { fnv ^= ch.charCodeAt(0); fnv = Math.imul(fnv, 0x01000193) >>> 0; }
  const content = fnv.toString(16);
  // A Win32 popup menu is its own top-level window (#32768); listed only when the helper reports untitled popup menus.
  const popup = windows.some((w) => w.className === '#32768' && !w.minimized);
  return { hwnd: a?.hwnd ?? null, pid: a?.pid ?? null, title: a?.title ?? '', className: a?.className ?? '', rect: a?.rect, windows: windows.filter((w) => w.className !== '#32768'), dialogs: [...new Set([...dialogWins, ...dialogEls])], content, menuOpen: menus.length > 0 || popup, menuItems: [...new Set(menuItems)].slice(0, 6), address, tab, anchors };
}

/** What was measured, as the event the model is asked about. `before`/`after` are the measured values the answer is checked against. */
export interface MeasuredChange {
  type: ChangeType; detail: string; target: string;
  before: { title?: string; open?: boolean; text?: string; found?: boolean; size?: [number, number] };
  after: { title?: string; open?: boolean; text?: string; found?: boolean; size?: [number, number] };
  /** scroll: the anchor text and the way the content scrolled ('down' = content moved up). */
  anchor?: { text: string; dy: number | null }; scroll?: 'up' | 'down';
  elements: string[];
}
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const bareAddress = (s: string) => s.replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');

/**
 * The one change from the previous look to this one, measured (window list, accessibility tree, signatures), most specific
 * first. Null when nothing changed that the model can be asked about.
 */
export function detectChange(prev: LookState, cur: LookState, sig: { before: ArrayLike<number>; after: ArrayLike<number> }, screen: { width: number; height: number }): MeasuredChange | null {
  const prevFront = prev.windows.find((w) => w.hwnd === prev.hwnd), nowPrev = cur.windows.find((w) => w.hwnd === prev.hwnd);
  // Minimize / restore: the window in front before is minimized now, or a window minimized before is in front now.
  if (prevFront && nowPrev && !prevFront.minimized && nowPrev.minimized) return { type: 'minimize_restore', detail: `window "${short(prev.title, 50)}" was minimized`, target: prev.title, before: { found: true }, after: { found: false }, elements: [] };
  // (Windows can keep a minimized window as the active one: then the same window going from minimized to shown is a restore.)
  const curFront = cur.windows.find((w) => w.hwnd === cur.hwnd);
  if (cur.hwnd != null && cur.hwnd === prev.hwnd && prevFront?.minimized && curFront && !curFront.minimized) return { type: 'minimize_restore', detail: `window "${short(cur.title, 50)}" was restored`, target: cur.title, before: { found: false }, after: { found: true }, elements: [] };
  const wasMin = prev.windows.find((w) => w.hwnd === cur.hwnd);
  if (cur.hwnd != null && wasMin?.minimized && cur.hwnd !== prev.hwnd) return { type: 'minimize_restore', detail: `window "${short(cur.title, 50)}" was restored`, target: cur.title, before: { found: false }, after: { found: true }, elements: [] };
  // Dialog: a dialog window in front now (or before) that was not there before (or is gone now), or a dialog inside the app.
  const dlg = (s: LookState) => (s.className === '#32770' ? [s.title, ...s.dialogs] : s.dialogs);
  const d0 = dlg(prev), d1 = dlg(cur), opened = d1.filter((t) => !d0.includes(t)), closed = d0.filter((t) => !d1.includes(t));
  const newOwned = cur.hwnd !== prev.hwnd && cur.pid != null && cur.pid === prev.pid && !prev.windows.some((w) => w.hwnd === cur.hwnd) && !!cur.rect && !!prev.rect && cur.rect[2] * cur.rect[3] < prev.rect[2] * prev.rect[3] * 0.8;
  if (opened.length || newOwned) { const t = opened[0] ?? cur.title; return { type: 'dialog', detail: `dialog "${short(t, 50)}" appeared`, target: t, before: { open: false }, after: { open: true, title: t }, elements: [t] }; }
  if (closed.length) return { type: 'dialog', detail: `dialog "${short(closed[0], 50)}" closed`, target: closed[0], before: { open: true, title: closed[0] }, after: { open: false }, elements: [closed[0]] };
  if (cur.menuOpen !== prev.menuOpen) return { type: 'menu', detail: cur.menuOpen ? `a menu opened${cur.menuItems.length ? ` (${cur.menuItems.slice(0, 3).join(', ')})` : ''}` : 'the open menu closed', target: cur.title, before: { open: prev.menuOpen }, after: { open: cur.menuOpen }, elements: cur.menuOpen ? cur.menuItems : prev.menuItems };
  if (cur.hwnd != null && prev.hwnd != null && cur.hwnd !== prev.hwnd) {
    const app = cur.pid !== prev.pid;
    return { type: app ? 'app_switch' : 'foreground', detail: `${app ? 'app' : 'window'} in front changed from "${short(prev.title, 40)}" to "${short(cur.title, 40)}"`, target: cur.title, before: { title: prev.title }, after: { title: cur.title }, elements: [] };
  }
  if (cur.tab && prev.tab && cur.tab !== prev.tab) return { type: 'tab_switch', detail: `selected tab changed from "${short(prev.tab, 40)}" to "${short(cur.tab, 40)}"`, target: cur.title, before: { text: prev.tab }, after: { text: cur.tab }, elements: [prev.tab, cur.tab] };
  if (cur.address && prev.address && bareAddress(cur.address) !== bareAddress(prev.address)) return { type: 'navigation', detail: `the page address changed from "${short(bareAddress(prev.address), 50)}" to "${short(bareAddress(cur.address), 50)}"`, target: cur.title, before: { text: bareAddress(prev.address) }, after: { text: bareAddress(cur.address) }, elements: [] };
  if (cur.title !== prev.title && cur.hwnd === prev.hwnd) return { type: 'title_change', detail: `the title changed from "${short(prev.title, 40)}" to "${short(cur.title, 40)}"`, target: cur.title, before: { title: prev.title }, after: { title: cur.title }, elements: [] };
  if (prev.rect && cur.rect && cur.hwnd === prev.hwnd) {
    const [x0, y0, w0, h0] = prev.rect, [x1, y1, w1, h1] = cur.rect;
    if (Math.abs(w1 - w0) > 8 || Math.abs(h1 - h0) > 8) return { type: 'resize', detail: `window "${short(cur.title, 40)}" resized from ${w0}x${h0} to ${w1}x${h1} px`, target: cur.title, before: { size: [w0, h0] }, after: { size: [w1, h1] }, elements: [] };
    if (Math.abs(x1 - x0) > 8 || Math.abs(y1 - y0) > 8) return { type: 'move', detail: `window "${short(cur.title, 40)}" moved`, target: cur.title, before: {}, after: {}, elements: [] };
  }
  if (cur.hwnd === prev.hwnd) {
    // Scroll: a text control seen in both looks moved vertically (accessibility rects), or the signatures show a shift.
    const same = cur.anchors.map((a) => ({ a, b: prev.anchors.find((p) => p.text === a.text) })).filter((x) => x.b && Math.abs(x.a.rect[1] - x.b.rect[1]) > 12);
    const SW = 96, SH = 54, r = cur.rect, region = r ? { x0: Math.max(0, Math.floor((r[0] / screen.width) * SW)), y0: Math.max(0, Math.floor((r[1] / screen.height) * SH)), x1: Math.min(SW, Math.ceil(((r[0] + r[2]) / screen.width) * SW)), y1: Math.min(SH, Math.ceil(((r[1] + r[3]) / screen.height) * SH)) } : undefined;
    const v = sig.before.length && sig.after.length ? verticalShift(sig.before, sig.after, region && region.x1 - region.x0 > 4 && region.y1 - region.y0 > 8 ? region : undefined) : null;
    const viaAnchor = same.length ? same.sort((p, q) => Math.abs(p.a.rect[1] + p.a.rect[3] / 2 - (cur.rect ? cur.rect[1] + cur.rect[3] / 2 : 0)) - Math.abs(q.a.rect[1] + q.a.rect[3] / 2 - (cur.rect ? cur.rect[1] + cur.rect[3] / 2 : 0)))[0] : null;
    const dir: 'up' | 'down' | null = viaAnchor ? (viaAnchor.a.rect[1] < viaAnchor.b!.rect[1] ? 'down' : 'up') : v ? (v.rows > 0 ? 'down' : 'up') : null;
    if (dir) {
      // The anchor the model is asked to find in both frames: one seen in both looks, else a text visible now near the middle.
      const anchor = viaAnchor ? { text: viaAnchor.a.text, dy: viaAnchor.a.rect[1] - viaAnchor.b!.rect[1] } : cur.anchors.length ? { text: cur.anchors[Math.floor(cur.anchors.length / 2)].text, dy: null } : undefined;
      return { type: 'scroll', detail: `content in "${short(cur.title, 40)}" scrolled ${dir}`, target: cur.title, before: {}, after: {}, scroll: dir, anchor, elements: anchor ? [anchor.text] : [] };
    }
    const typed = prev.content != null && cur.content != null && prev.content !== cur.content;
    if (typed || (sig.before.length && sig.after.length && difference(sig.before, sig.after) > 0.004)) return { type: 'content_update', detail: `content in "${short(cur.title, 40)}" changed`, target: cur.title, before: {}, after: {}, elements: [] };
  }
  return null;
}

// ------------------------------------------------------------------------------------------------------------ the questions
const STR = { type: 'string' } as const;
const PROBE: Record<string, { schema: object; prompt: (m: MeasuredChange) => string }> = {
  front: { schema: { type: 'object', properties: { title: STR }, required: ['title'], additionalProperties: false }, prompt: () => 'Which window is in front in this screenshot (the active window, drawn on top of the others)? Give the title written in its title bar, exactly as shown (for a browser, the title of its selected tab).' },
  title: { schema: { type: 'object', properties: { title: STR }, required: ['title'], additionalProperties: false }, prompt: () => 'Read the title written in the title bar of the window in front in this screenshot (for a browser, the title of its selected tab). Give it exactly as shown.' },
  tab: { schema: { type: 'object', properties: { selected_tab: STR }, required: ['selected_tab'], additionalProperties: false }, prompt: () => 'In the browser window in this screenshot, which tab is selected (the tab in front, highlighted)? Give the title written on that tab.' },
  address: { schema: { type: 'object', properties: { address: STR }, required: ['address'], additionalProperties: false }, prompt: () => 'What address (URL) is written in the address bar of the browser window in this screenshot? Give it exactly as shown.' },
  dialog: { schema: { type: 'object', properties: { dialog_open: { type: 'boolean' }, dialog_title: STR }, required: ['dialog_open', 'dialog_title'], additionalProperties: false }, prompt: () => 'Is a dialog box open in this screenshot: a separate small window on top that asks something or shows a message (for example Save As, Open, Print, a confirmation or an error)? dialog_open: true or false. dialog_title: the title written on the dialog, or "" when none.' },
  menu: { schema: { type: 'object', properties: { menu_open: { type: 'boolean' }, items: { type: 'array', items: STR, maxItems: 3 } }, required: ['menu_open', 'items'], additionalProperties: false }, prompt: () => 'Is a menu open in this screenshot: a drop-down or right-click list of commands shown on top of a window (not the menu bar itself)? menu_open: true or false. items: up to three of its commands, or [] when none.' },
  describe: { schema: { type: 'object', properties: { summary: STR }, required: ['summary'], additionalProperties: false }, prompt: () => 'In at most 12 words, say what the window in front shows in this screenshot (its main content).' },
  locate: { schema: LOCATE_ONE_SCHEMA, prompt: (m) => `Find the window titled "${m.target}" in this screenshot.\nCoordinates are on a 0-1000 grid over the image: 0 0 is the top-left corner, 1000 1000 the bottom-right. A box is [x1, y1, x2, y2]: left, top, right, bottom edges of the whole window, title bar included.\nfound: true only if you see that window on the screen (a minimized window is not on the screen); box: its box (use [0, 0, 1, 1] when not found).` },
  text: { schema: LOCATE_ONE_SCHEMA, prompt: (m) => `Find the text "${m.anchor?.text ?? ''}" in this screenshot.\nCoordinates are on a 0-1000 grid over the image: 0 0 is the top-left corner, 1000 1000 the bottom-right. A box is [x1, y1, x2, y2] around that text.\nfound: true only if you see that exact text; box: its box (use [0, 0, 1, 1] when not found).` },
};
export const PROBE_FOR: Record<Exclude<ChangeType, 'move'>, keyof typeof PROBE> = { resize: 'locate', minimize_restore: 'locate', scroll: 'text', app_switch: 'front', foreground: 'front', tab_switch: 'tab', navigation: 'address', title_change: 'title', dialog: 'dialog', menu: 'menu', content_update: 'describe' };
export const CHANGE_SYSTEM = 'You look at one screenshot of a Windows desktop and answer one question about it. Answer with the JSON object only.';

const words = (s: string) => new Set(s.toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2));
/** Share of the shorter text's words found in the other (0..1). */
export function similarity(a: string, b: string): number { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.min(A.size, B.size); }
/** `answer` reads as `mine` rather than `other` (both measured values). */
const readsAs = (answer: string, mine: string, other: string) => { const s = similarity(answer, mine), t = similarity(answer, other); return s >= 0.5 && s > t; };

export interface FrameAnswer { raw: string; value: any; ok: boolean }
export interface ChangeInterpretation {
  type: ChangeType; answers: [FrameAnswer, FrameAnswer]; interpretation: string; verdict: 'agrees' | 'disagrees' | 'unreadable';
  why: string; first: 'agrees' | 'disagrees' | 'unreadable'; corrected: boolean; requests: number; ms: number; padded: boolean;
}

/** Qwen's interpretation of a measured change from its answers about the earlier and the current frame; checked, not replaced. */
export function judge(m: MeasuredChange, a: [FrameAnswer, FrameAnswer], screen?: { width: number; height: number }): { interpretation: string; verdict: 'agrees' | 'disagrees' | 'unreadable'; why: string } {
  if (!a[0].ok || !a[1].ok) return { interpretation: '', verdict: 'unreadable', why: 'an answer was not valid JSON' };
  const [e, c] = [a[0].value, a[1].value], q = (s: string) => `"${short(String(s), 60)}"`;
  switch (m.type) {
    case 'app_switch': case 'foreground': case 'title_change': case 'tab_switch': case 'navigation': {
      const k = m.type === 'tab_switch' ? 'selected_tab' : m.type === 'navigation' ? 'address' : 'title', ea = String(e[k] ?? ''), ca = String(c[k] ?? '');
      const mb = m.before.title ?? m.before.text ?? '', ma = m.after.title ?? m.after.text ?? '';
      const what = m.type === 'tab_switch' ? 'the selected browser tab' : m.type === 'navigation' ? 'the page address' : m.type === 'title_change' ? 'the title of the window in front' : 'the window in front';
      const interpretation = `${what} changed from ${q(ea)} to ${q(ca)}`;
      const ok = readsAs(ea, mb, ma) && readsAs(ca, ma, mb);
      return { interpretation, verdict: ok ? 'agrees' : 'disagrees', why: ok ? '' : `read ${q(ea)} then ${q(ca)}; measured ${q(mb)} then ${q(ma)}` };
    }
    case 'dialog': case 'menu': {
      const k = m.type === 'dialog' ? 'dialog_open' : 'menu_open';
      if (typeof e[k] !== 'boolean' || typeof c[k] !== 'boolean') return { interpretation: '', verdict: 'unreadable', why: `${k} missing` };
      const name = m.type === 'dialog' ? (c.dialog_title || e.dialog_title || '') : (Array.isArray(c.items) ? c.items.slice(0, 3).join(', ') : '');
      const interpretation = e[k] === c[k] ? `no ${m.type} opened or closed` : c[k] ? `a ${m.type} opened${name ? ` (${short(name, 60)})` : ''}` : `the ${m.type} closed`;
      let ok = e[k] === m.before.open && c[k] === m.after.open;
      // A dialog said to be open in both frames still counts as the measured one appearing (or closing) when Qwen reads the
      // measured dialog's title only in the frame where it is open: then it saw that dialog come (or go), not another window.
      if (!ok && m.type === 'dialog' && e[k] === true && c[k] === true && m.target) {
        const t0 = String(e.dialog_title ?? ''), t1 = String(c.dialog_title ?? ''), is = (s: string) => similarity(s, m.target!) >= 0.5;
        if (m.after.open ? is(t1) && !is(t0) : is(t0) && !is(t1)) return { interpretation: m.after.open ? `a dialog opened (${short(t1, 60)})` : `the dialog (${short(t0, 60)}) closed`, verdict: 'agrees', why: '' };
      }
      return { interpretation, verdict: ok ? 'agrees' : 'disagrees', why: ok ? '' : `answered ${e[k]} then ${c[k]}; measured ${m.before.open} then ${m.after.open}` };
    }
    case 'minimize_restore': {
      const f0 = e.found === true, f1 = c.found === true, interpretation = f0 && !f1 ? `window "${short(m.target, 50)}" is no longer on the screen (minimized)` : !f0 && f1 ? `window "${short(m.target, 50)}" is on the screen again (restored)` : `window "${short(m.target, 50)}" ${f1 ? 'is on the screen in both frames' : 'is in neither frame'}`;
      const ok = f0 === m.before.found && f1 === m.after.found;
      return { interpretation, verdict: ok ? 'agrees' : 'disagrees', why: ok ? '' : `found ${f0} then ${f1}; measured ${m.before.found} then ${m.after.found}` };
    }
    case 'resize': {
      const b0 = e.box as Box | null, b1 = c.box as Box | null;
      if (!e.found || !c.found || !b0 || !b1) return { interpretation: `window "${short(m.target, 50)}" was not found in both frames`, verdict: 'disagrees', why: 'not found in both frames' };
      const [w0, h0] = [b0[2] - b0[0], b0[3] - b0[1]], [w1, h1] = [b1[2] - b1[0], b1[3] - b1[1]], tol = 12;
      const way = (d: number, more: string, less: string) => (Math.abs(d) <= tol ? null : d > 0 ? more : less);
      const qw = way(w1 - w0, 'wider', 'narrower'), qh = way(h1 - h0, 'taller', 'shorter');
      const [mw0, mh0] = m.before.size!, [mw1, mh1] = m.after.size!, gx = (w: number) => (screen ? (w / screen.width) * 1000 : w), gy = (h: number) => (screen ? (h / screen.height) * 1000 : h);
      const ew = way(gx(mw1) - gx(mw0), 'wider', 'narrower'), eh = way(gy(mh1) - gy(mh0), 'taller', 'shorter');
      const interpretation = qw || qh ? `window "${short(m.target, 50)}" got ${[qw, qh].filter(Boolean).join(' and ')} (located at [${b0.join(', ')}] then [${b1.join(', ')}] on the 0-1000 grid)` : `window "${short(m.target, 50)}" kept its size`;
      const ok = qw === ew && qh === eh && (qw !== null || qh !== null);
      return { interpretation, verdict: ok ? 'agrees' : 'disagrees', why: ok ? '' : `got ${qw ?? 'same width'}/${qh ?? 'same height'}; measured ${ew ?? 'same width'}/${eh ?? 'same height'}` };
    }
    case 'scroll': {
      const b0 = e.box as Box | null, b1 = c.box as Box | null, t = m.anchor?.text ?? '';
      if (!e.found || !c.found || !b0 || !b1) return { interpretation: `the text "${short(t, 40)}" was not found in both frames`, verdict: 'disagrees', why: 'anchor text not found in both frames' };
      const dy = b1[1] - b0[1], dir = Math.abs(dy) <= 12 ? null : dy < 0 ? 'down' : 'up';
      const interpretation = dir ? `the content scrolled ${dir}: the text "${short(t, 40)}" moved ${dy < 0 ? 'up' : 'down'} (from y=${b0[1]} to y=${b1[1]} on the 0-1000 grid)` : `the text "${short(t, 40)}" did not move`;
      const ok = dir === m.scroll;
      return { interpretation, verdict: ok ? 'agrees' : 'disagrees', why: ok ? '' : `derived ${dir ?? 'no scroll'}; measured ${m.scroll}` };
    }
    case 'content_update': {
      const ea = String(e.summary ?? ''), ca = String(c.summary ?? ''), changed = similarity(ea, ca) < 0.7;
      // Weak check: the measurement says only THAT the content changed; the two summaries must differ.
      return { interpretation: changed ? `the content changed: earlier ${q(ea)}, now ${q(ca)}` : `the content looks the same (${q(ca)})`, verdict: changed ? 'agrees' : 'disagrees', why: changed ? '' : 'the two summaries are the same, but the content changed' };
    }
    default: return { interpretation: '', verdict: 'unreadable', why: `no question for ${m.type}` };
  }
}

export const CHANGE_SETTINGS = { temperature: 0.2, samples: 3, pad: 0.04 };
/**
 * Asks the event's question about the earlier frame and about the current frame (separately), judges the interpretation
 * against the measurement, and asks ONCE more on a rejection (without saying what was measured). Locate questions take
 * `samples` answers per frame and keep the median box (as compare.ts does for moves). Abortable.
 */
export async function interpretChange(planner: Adapter, m: MeasuredChange, earlier: ImagePart, current: ImagePart, o: { signal?: AbortSignal; temperature?: number; samples?: number; pad?: number; screen?: { width: number; height: number } } = {}): Promise<ChangeInterpretation> {
  if (m.type === 'move') throw new Error('moves are compared by compare.ts');
  if (sameImage(earlier, current)) throw new Error('The earlier and current frames are the same picture; nothing to compare.');
  const probe = PROBE[PROBE_FOR[m.type]], started = Date.now(), boxy = probe.schema === LOCATE_ONE_SCHEMA;
  let pads: [Padded, Padded] | null = null;
  if ((o.pad ?? CHANGE_SETTINGS.pad) > 0) try { pads = [padFrame(earlier, o.pad ?? CHANGE_SETTINGS.pad), padFrame(current, o.pad ?? CHANGE_SETTINGS.pad)]; earlier = pads[0].image; current = pads[1].image; } catch { pads = null; }
  let requests = 0;
  const ask = async (img: ImagePart, k: 0 | 1, extra: string): Promise<FrameAnswer> => {
    const n = boxy ? Math.max(1, o.samples ?? CHANGE_SETTINGS.samples) : 1, got: FrameAnswer[] = [];
    for (let s = 0; s < n; s++) {
      let raw = ''; requests++;
      for await (const c of planner.stream({ system: boxy ? LOCATE_SYSTEM : CHANGE_SYSTEM, messages: [{ role: 'user', text: probe.prompt(m) + extra, images: [img] }], schema: probe.schema as Record<string, unknown>, temperature: o.temperature ?? CHANGE_SETTINGS.temperature, signal: o.signal, maxTokens: 120 }) as AsyncGenerator<ChatChunk>) if (c.type === 'text') raw += c.text;
      let value: any = null; try { value = JSON.parse(raw.trim()); } catch { /* unreadable */ }
      if (boxy && value) { const b = value.box; value = { found: value.found === true && Array.isArray(b) && b.length === 4 && b[0] < b[2] && b[1] < b[3], box: Array.isArray(b) && b.length === 4 ? (pads ? unpadBox(b as Box, pads[k]) : b) : null }; if (!value.found) value.box = null; }
      got.push({ raw, value, ok: value !== null && typeof value === 'object' });
    }
    if (!boxy || n === 1) return got[0];
    // Median of the found boxes; found when most answers found it.
    const found = got.filter((g) => g.ok && g.value.found).map((g) => g.value.box as Box), med = (i: number) => { const v = found.map((b) => b[i]).sort((p, q) => p - q); return v[Math.floor(v.length / 2)]; };
    const ok = got.some((g) => g.ok), isFound = found.length * 2 > n;
    return { raw: got.map((g) => g.raw).join(' / '), value: { found: isFound, box: isFound ? [med(0), med(1), med(2), med(3)] : null }, ok };
  };
  const pair = async (extra: string): Promise<[FrameAnswer, FrameAnswer]> => [await ask(earlier, 0, extra), await ask(current, 1, extra)];
  let answers = await pair(''), j = judge(m, answers, o.screen);
  const first = j.verdict;
  let corrected = false;
  if (j.verdict !== 'agrees' && !o.signal?.aborted) {
    corrected = true;
    answers = await pair(`\n\nYour previous answer about this screenshot was rejected because ${j.verdict === 'unreadable' ? 'it was not valid JSON' : 'it does not agree with what was measured on this computer'}. Look again carefully.`);
    j = judge(m, answers, o.screen);
  }
  return { type: m.type, answers, interpretation: j.interpretation, verdict: j.verdict, why: j.why, first, corrected, requests, ms: Date.now() - started, padded: !!pads };
}
