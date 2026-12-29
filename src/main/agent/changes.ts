import type { Adapter, ChatChunk, ImagePart } from '../providers/types';
import type { Rect, UiElement, WindowInfo } from '../../shared/types';
import { difference } from './desktop';
import { verticalShift } from './video';
import { cropFrame, padFrame, unpadBox, type Padded } from './frame-pad';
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
  /** Names of the controls UI Automation reports inside the window in front (password fields left out): what is really
   *  readable there, used to check Qwen's reading of the new screen. */
  names?: string[];
  /** Browser: position of the selected tab among the tabs (a tab switch changes it; a page retitling its own tab does not). */
  tabIndex?: number | null;
  /** Where an open menu is drawn (its Menu element or popup window), and all its item names. */
  menuRect?: Rect; menuAll?: string[];
  /** Browser: where the page itself is drawn (below the tab strip and toolbar); `names` then holds only the page's text. */
  page?: Rect;
  /** The box around the controls `names` come from (inside the window): what is read, without the title bar. */
  namesBox?: Rect;
}
/** Window furniture every window has (caption buttons, system menu, scroll bar parts): naming it proves no reading. */
const FURNITURE = /^(?:minimize|maximize|restore|close|system|menu|application|drop down button|back by (?:small|large) amount|forward by (?:small|large) amount|line (?:up|down)|page (?:up|down|left|right)|vertical|horizontal|position|scroll ?bar)$/i;
/** Chrome adds its hover card's text to a tab's name ("Page - Memory usage - 18.3 MB"); the tab is called what it shows. */
/** The box around the named controls, a little larger, kept inside the window. */
function namesBox(rs: Rect[], w?: Rect): Rect | undefined {
  if (!rs.length || !w) return undefined;
  const m = 12, x0 = Math.max(w[0], Math.min(...rs.map((r) => r[0])) - m), y0 = Math.max(w[1], Math.min(...rs.map((r) => r[1])) - m);
  const x1 = Math.min(w[0] + w[2], Math.max(...rs.map((r) => r[0] + r[2])) + m), y1 = Math.min(w[1] + w[3], Math.max(...rs.map((r) => r[1] + r[3])) + m);
  return x1 - x0 >= 16 && y1 - y0 >= 16 ? [x0, y0, x1 - x0, y1 - y0] : undefined;
}
const tabName = (s: string) => s.replace(/\s+-\s+(?:high\s+)?memory usage\b.*$/i, '').trim();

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
  const tabs = browser ? els.filter((e) => e.role === 'TabItem') : [], sel = tabs.findIndex((e) => e.state === 'Selected');
  const tab = sel >= 0 ? tabName(tabs[sel].name) : null;
  // Browser: the page is what is drawn below the address bar (the Document element when reported, else everything lower).
  const bar = browser ? els.find((e) => (e.role === 'Edit' || e.role === 'ComboBox') && ADDRESS.test(e.name)) : undefined;
  const docEl = browser && a ? els.filter((e) => e.role === 'Document' && inside(e.rect) && e.rect[2] * e.rect[3] >= 0.2 * a.rect[2] * a.rect[3]).sort((x, y) => y.rect[2] * y.rect[3] - x.rect[2] * x.rect[3])[0] : undefined;
  const page: Rect | undefined = !browser || !a ? undefined : docEl ? docEl.rect : bar ? [a.rect[0], bar.rect[1] + bar.rect[3] + 4, a.rect[2], a.rect[1] + a.rect[3] - (bar.rect[1] + bar.rect[3] + 4)] : undefined;
  const inPage = (r: Rect) => !page || (r[1] + r[3] / 2 >= page[1] && r[1] + r[3] / 2 <= page[1] + page[3] && r[0] + r[2] / 2 >= page[0] && r[0] + r[2] / 2 <= page[0] + page[2]);
  const named = browser && !page ? [] : els.filter((e) => !e.password && inside(e.rect) && inPage(e.rect) && e.rect[2] > 0 && e.rect[3] > 0 && e !== docEl && e.role !== 'TabItem' && e.name.trim().length >= 2 && e.name.trim().length <= 200 && !FURNITURE.test(e.name.trim())).slice(0, 150);
  const names = [...new Set(named.map((e) => e.name.trim()))];
  const allItems = els.filter((e) => e.role === 'MenuItem' && e.rect[2] > 0 && e.rect[3] > 0 && (menus.length === 0 || menus.some((m) => e.rect[1] >= m.rect[1] - 2 && e.rect[1] < m.rect[1] + m.rect[3] && e.rect[0] >= m.rect[0] - 2 && e.rect[0] < m.rect[0] + m.rect[2])));
  const popupWins = (o.windows ?? []).filter((w) => (w.menu || w.className === '#32768') && !w.minimized && (!a || w.pid === a.pid || w.className === '#32768')), popupWin = popupWins[0];
  const box = (rs: Rect[]): Rect | undefined => { if (!rs.length) return undefined; const x0 = Math.min(...rs.map((r) => r[0])), y0 = Math.min(...rs.map((r) => r[1])), x1 = Math.max(...rs.map((r) => r[0] + r[2])), y1 = Math.max(...rs.map((r) => r[1] + r[3])); return [x0, y0, x1 - x0, y1 - y0]; };
  const menuRect = menus.length ? box(menus.map((m) => m.rect)) : popupWin ? popupWin.rect : allItems.length && els.some((e) => e.popup) ? box(allItems.map((e) => e.rect)) : undefined;
  const anchors = els.filter((e) => (e.role === 'Text' || e.role === 'Hyperlink' || e.role === 'ListItem' || e.role === 'DataItem') && !e.password && e.name.trim().length >= 6 && e.name.trim().length <= 60 && e.rect[3] > 0 && e.rect[3] < 80 && inside(e.rect))
    .slice(0, 60).map((e) => ({ text: e.name.trim(), rect: e.rect }));
  // Content: only a digest of the editable text is kept (FNV-1a), so a typed or loaded text change is measured without storing it.
  let fnv = 0x811c9dc5; for (const e of els) if ((e.role === 'Edit' || e.role === 'Document') && !e.password && !(browser && ADDRESS.test(e.name)) && inside(e.rect)) for (const ch of `${e.name}\u0001${e.value ?? ''}\u0002`) { fnv ^= ch.charCodeAt(0); fnv = Math.imul(fnv, 0x01000193) >>> 0; }
  const content = fnv.toString(16);
  // A Win32 popup menu is its own top-level window (#32768); listed only when the helper reports untitled popup menus.
  const popup = popupWins.length > 0;
  return { hwnd: a?.hwnd ?? null, pid: a?.pid ?? null, title: a?.title ?? '', className: a?.className ?? '', rect: a?.rect, windows: windows.filter((w) => w.className !== '#32768' && !(o.windows ?? []).some((x) => x.hwnd === w.hwnd && x.menu)), dialogs: [...new Set([...dialogWins, ...dialogEls])], content, menuOpen: menus.length > 0 || popup, menuItems: [...new Set(menuItems)].slice(0, 6), address, tab, anchors, names, tabIndex: sel >= 0 ? sel : null, menuRect, menuAll: [...new Set(allItems.map((e) => e.name.trim()).filter(Boolean))].slice(0, 30), page, namesBox: namesBox(named.map((e) => e.rect), a?.rect) };
}

/** What was measured, as the event the model is asked about. `before`/`after` are the measured values the answer is checked against. */
export interface MeasuredChange {
  type: ChangeType; detail: string; target: string;
  before: { title?: string; open?: boolean; text?: string; found?: boolean; size?: [number, number] };
  after: { title?: string; open?: boolean; text?: string; found?: boolean; size?: [number, number] };
  /** scroll: the anchor text and the way the content scrolled ('down' = content moved up). */
  anchor?: { text: string; dy: number | null }; scroll?: 'up' | 'down';
  elements: string[];
  /** Where on the screen the change is to be read (the window now in front, the dialog, the open menu), screen-relative px. */
  region?: Rect;
  /** What UI Automation reports as readable there now: Qwen's reading of the new screen is checked against these names. */
  reals?: string[];
  /** Names Qwen is told in the question (titles, addresses, tab names): a reading that only repeats them proves nothing. */
  exclude?: string[];
}
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Addresses keep their end (the page), not their start (the folder or site). */
const tail = (s: string, n = 60) => (s.length > n ? `…${s.slice(-(n - 1))}` : s);
const bareAddress = (s: string) => s.replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');

/**
 * The one change from the previous look to this one, measured (window list, accessibility tree, signatures), most specific
 * first. Null when nothing changed that the model can be asked about.
 */
export function detectChange(prev: LookState, cur: LookState, sig: { before: ArrayLike<number>; after: ArrayLike<number> }, screen: { width: number; height: number }): MeasuredChange | null {
  const m = classify(prev, cur, sig, screen);
  return m ? withReading(m, prev, cur) : null;
}

/** Types whose meaning Qwen reads from the new screen (Windows already measured WHAT changed; see READ_PROBE). */
export const READ_TYPES = new Set<ChangeType>(['resize', 'app_switch', 'foreground', 'scroll', 'tab_switch', 'navigation', 'title_change', 'dialog', 'menu']);
/** Where to read the change and what is really readable there (UI Automation names), for the reading types. */
function withReading(m: MeasuredChange, prev: LookState, cur: LookState): MeasuredChange {
  if (!READ_TYPES.has(m.type)) return m;
  const told = [prev.title, cur.title, prev.tab ?? '', cur.tab ?? '', prev.address ?? '', cur.address ?? '', m.target, ...(m.type === 'dialog' ? m.elements : [])].filter((s) => s && s.trim());
  const menuOpened = m.type === 'menu' && cur.menuOpen;
  return { ...m, region: menuOpened ? cur.menuRect ?? cur.rect : m.type === 'dialog' ? cur.rect : cur.page ?? cur.namesBox ?? cur.rect, reals: menuOpened ? (cur.menuAll?.length ? cur.menuAll : cur.menuItems) : cur.names ?? cur.anchors.map((a) => a.text), exclude: [...new Set(told)] };
}

function classify(prev: LookState, cur: LookState, sig: { before: ArrayLike<number>; after: ArrayLike<number> }, screen: { width: number; height: number }): MeasuredChange | null {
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
  const tabMoved = cur.tabIndex != null && prev.tabIndex != null ? cur.tabIndex !== prev.tabIndex : cur.tab !== prev.tab;
  if (cur.tab && prev.tab && cur.tab !== prev.tab && tabMoved) return { type: 'tab_switch', detail: `selected tab changed from "${short(prev.tab, 40)}" to "${short(cur.tab, 40)}"`, target: cur.title, before: { text: prev.tab }, after: { text: cur.tab }, elements: [prev.tab, cur.tab] };
  if (cur.address && prev.address && bareAddress(cur.address) !== bareAddress(prev.address)) return { type: 'navigation', detail: `the page address changed from "${tail(bareAddress(prev.address), 50)}" to "${tail(bareAddress(cur.address), 50)}"`, target: cur.title, before: { text: bareAddress(prev.address) }, after: { text: bareAddress(cur.address) }, elements: [] };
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
  /** Comparison types: Qwen's answer about the earlier and about the current frame. Reading types: its one answer about the current frame. */
  type: ChangeType; answers: FrameAnswer[]; interpretation: string; verdict: 'agrees' | 'disagrees' | 'unreadable';
  why: string; first: 'agrees' | 'disagrees' | 'unreadable'; corrected: boolean; requests: number; ms: number; padded: boolean;
  /** Reading types: what Qwen was asked (the facts Windows measured, told as facts) and the enlarged region it read. */
  mode: 'compare' | 'read'; asked?: string; read?: { box: [number, number, number, number]; width: number; height: number } | null;
}

// --------------------------------------------------------------------------------------------- reading the new screen
/**
 * Role split (owner's spec, Phase 3): Windows events and UI Automation establish WHAT changed (which app is in front, that
 * the page scrolled and which way, which tab is selected, the new address, the new title, that a dialog or a menu opened).
 * Qwen is not asked to re-derive those facts from pixels; it is TOLD them, as facts measured on this computer, and asked
 * what the new screen means: what it can read there. Its reading is checked against the names UI Automation reports in
 * that region (it must name text that is really there, and not merely repeat what the question told it).
 */
const READ_SYSTEM = 'You read part of a Windows screen for a computer assistant. The facts given were measured by Windows on this computer; do not question them. Answer only from what you can see in the picture, as the JSON object only.';
const READ_PROBE = {
  window: { schema: { type: 'object', properties: { visible_text: STR, summary: STR }, required: ['visible_text', 'summary'], additionalProperties: false },
    ask: (fact: string, what: string) => `Measured by Windows on this computer: ${fact}.\nThe picture shows ${what}, enlarged.\nvisible_text: one short text you can read in the picture (a label, button, heading, list line or link), copied exactly as written. Not the window title, tab title or web address.\nsummary: in at most 15 words, what the screen shows now.` },
  dialog: { schema: { type: 'object', properties: { message: STR, buttons: { type: 'array', items: STR, maxItems: 4 } }, required: ['message', 'buttons'], additionalProperties: false },
    ask: (fact: string) => `Measured by Windows on this computer: ${fact}.\nThe picture shows that dialog box, enlarged.\nmessage: the message the dialog shows, copied exactly as written (not its title bar).\nbuttons: the labels written on its buttons.` },
  menu: { schema: { type: 'object', properties: { items: { type: 'array', items: STR, maxItems: 4 } }, required: ['items'], additionalProperties: false },
    ask: (fact: string) => `Measured by Windows on this computer: ${fact}.\nThe picture shows that open menu, enlarged.\nitems: up to four of the commands written in the menu, each copied exactly as written.` },
};
const N = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** `answer` names one of `reals` (text UI Automation reports there) and is not just a repeat of what the question told. */
export function namesReal(answer: string, reals: string[], exclude: string[] = []): string | null {
  const a = N(answer); if (a.length < 2) return null;
  const ex = exclude.map(N).filter(Boolean), cands = reals.filter((r) => { const n = N(r); return n && !ex.includes(n); });
  const hit = (n: string) => n === a || (a.length >= 4 && n.includes(a) && a.length >= 0.6 * n.length) || (n.length >= 4 && a.includes(n) && n.length >= 0.6 * a.length);
  if (ex.some((x) => hit(x))) return null; // it repeats a title, address or tab name the question gave
  for (const r of cands) if (hit(N(r)) || (words(answer).size >= 2 && similarity(answer, r) >= 0.75)) return r;
  return null;
}
/** The fact told to Qwen: the measured change, without the names its reading is checked against (menu items). */
function fact(m: MeasuredChange): string { return m.type === 'menu' && m.after.open ? `a menu opened in window "${short(m.target, 60)}"` : m.detail; }
export function judgeReading(m: MeasuredChange, a: FrameAnswer): { interpretation: string; verdict: 'agrees' | 'disagrees' | 'unreadable'; why: string } {
  if (!a.ok) return { interpretation: '', verdict: 'unreadable', why: 'the answer was not valid JSON' };
  const v = a.value, reals = m.reals ?? [], ex = m.exclude ?? [], q = (s: string) => `"${short(String(s), 70)}"`;
  if (m.type === 'menu' && m.after.open) {
    const items: string[] = Array.isArray(v.items) ? v.items.map(String).filter((s: string) => s.trim()) : [];
    if (!items.length) return { interpretation: '', verdict: 'unreadable', why: 'no menu items read' };
    const real = items.map((i) => namesReal(i, reals, ex)).filter(Boolean) as string[];
    const ok = real.length >= 1 && real.length * 2 >= items.length;
    return { interpretation: `the open menu offers ${items.map(q).join(', ')}`, verdict: ok ? 'agrees' : 'disagrees', why: ok ? '' : `read ${items.map(q).join(', ')}; ${real.length} of ${items.length} are menu items UI Automation reports` };
  }
  if (m.type === 'dialog' && m.after.open) {
    const msg = String(v.message ?? ''), buttons: string[] = Array.isArray(v.buttons) ? v.buttons.map(String) : [];
    if (!msg.trim()) return { interpretation: '', verdict: 'unreadable', why: 'no message read' };
    const ok = !!namesReal(msg, reals, ex);
    return { interpretation: `the dialog says ${q(msg)}${buttons.length ? ` (buttons: ${buttons.map(q).join(', ')})` : ''}`, verdict: ok ? 'agrees' : 'disagrees', why: ok ? '' : `read ${q(msg)}, which UI Automation does not report in the dialog` };
  }
  const t = String(v.visible_text ?? ''), s = String(v.summary ?? '');
  if (!t.trim()) return { interpretation: '', verdict: 'unreadable', why: 'no text read' };
  const ok = !!namesReal(t, reals, ex);
  return { interpretation: `the screen now shows ${s ? q(s) : 'its content'}; readable there: ${q(t)}`, verdict: ok ? 'agrees' : 'disagrees', why: ok ? '' : `read ${q(t)}, which UI Automation does not report there (or only repeats what the question said)` };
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
  if (isReading(m) && o.screen) return readChange(planner, m, current, { ...o, screen: o.screen });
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
  return { type: m.type, answers, interpretation: j.interpretation, verdict: j.verdict, why: j.why, first, corrected, requests, ms: Date.now() - started, padded: !!pads, mode: 'compare' };
}

/** A reading event with somewhere to read and something real to check against. */
export const isReading = (m: MeasuredChange) => READ_TYPES.has(m.type) && !!m.region && (m.reals?.length ?? 0) > 0;
/**
 * Reading types: Qwen is told the measured change and reads the region of the CURRENT frame where it happened (cut out and
 * enlarged), one picture, JSON schema, temperature 0.2. A reading that names nothing UI Automation reports there gets ONE
 * corrective request that does not reveal the names; a second miss is reported as unreliable. Abortable.
 */
async function readChange(planner: Adapter, m: MeasuredChange, current: ImagePart, o: { signal?: AbortSignal; temperature?: number; screen: { width: number; height: number } }): Promise<ChangeInterpretation> {
  const started = Date.now(), r = m.region!, sw = o.screen.width, sh = o.screen.height;
  const box: [number, number, number, number] = [Math.max(0, r[0] / sw), Math.max(0, r[1] / sh), Math.min(1, (r[0] + r[2]) / sw) - Math.max(0, r[0] / sw), Math.min(1, (r[1] + r[3]) / sh) - Math.max(0, r[1] / sh)];
  let img = current, read: ChangeInterpretation['read'] = null;
  try { img = cropFrame(current, box); read = { box, width: img.width ?? 0, height: img.height ?? 0 }; } catch { img = current; }
  const kind = m.type === 'menu' && m.after.open ? 'menu' : m.type === 'dialog' && m.after.open ? 'dialog' : 'window';
  const what = m.type === 'scroll' ? 'the window whose content scrolled' : m.type === 'resize' ? 'the window that was resized' : m.type === 'dialog' || m.type === 'menu' ? 'the window in front now' : `the window in front now${m.type === 'tab_switch' || m.type === 'navigation' ? ' (a browser)' : ''}`;
  const probe = READ_PROBE[kind], asked = kind === 'window' ? READ_PROBE.window.ask(fact(m), read ? `${what}, cut out of the screen` : `the whole screen; look at ${what}`) : probe.ask(fact(m), '');
  let requests = 0;
  const ask = async (extra: string): Promise<FrameAnswer> => {
    let raw = ''; requests++;
    for await (const c of planner.stream({ system: READ_SYSTEM, messages: [{ role: 'user', text: asked + extra, images: [img] }], schema: probe.schema as Record<string, unknown>, temperature: o.temperature ?? CHANGE_SETTINGS.temperature, signal: o.signal, maxTokens: 160 }) as AsyncGenerator<ChatChunk>) if (c.type === 'text') raw += c.text;
    let value: any = null; try { value = JSON.parse(raw.trim()); } catch { /* unreadable */ }
    return { raw, value, ok: value !== null && typeof value === 'object' };
  };
  let answer = await ask(''), j = judgeReading(m, answer);
  const first = j.verdict; let corrected = false;
  if (j.verdict !== 'agrees' && !o.signal?.aborted) {
    corrected = true;
    answer = await ask(`\n\nYour previous answer was rejected: ${j.verdict === 'unreadable' ? 'it was not valid JSON or was empty' : 'what you wrote is not written in this picture (or only repeats a title or address given above)'}. Look again and copy text exactly as it is written in the picture.`);
    j = judgeReading(m, answer);
  }
  return { type: m.type, answers: [answer], interpretation: j.interpretation, verdict: j.verdict, why: j.why, first, corrected, requests, ms: Date.now() - started, padded: false, mode: 'read', asked, read };
}
