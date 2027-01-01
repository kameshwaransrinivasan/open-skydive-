import type { BrowserWindow } from 'electron';
import { desktopCapturer, ipcMain, screen } from 'electron';
import { randomUUID } from 'node:crypto';
import type { Drawing, OverlayUpdate, Rect, UiElement, WindowInfo } from '../../shared/types';
import type { Helper, MonitorInfo } from '../helper';
import { webAddress } from './commands';
import { difference, shiftDrawing, type Desktop, type Frame, type Observation } from './desktop';
import type { ObserverSource } from './observer';
import { BROWSER_PROCESS, checkWindow, chooseWindow, frontWindow, otherWindows, windowOfApp, WindowHandle, type WindowQuery } from '../windows/locate';
import { isBlankSignature } from '../windows/frames';
import { monitorOfRect } from '../windows/monitors';
import { observePopup, type DialogInfo } from '../windows/dialogs';
import { LifecycleMonitor } from '../windows/lifecycle';

const OWN_TITLE = /^(?:SPIDY COMPUTER|Slipstream) (?:panel|overlay|capture)$/;
const BROWSERS = BROWSER_PROCESS;
/** The host and path of an address as a browser's address bar shows it: no scheme, no `www.`, no trailing slash. */
const bare = (u: string) => u.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');

/**
 * Screen frames come from a live Chromium capture stream (Windows Graphics Capture / Desktop Duplication underneath)
 * held open by a hidden window. The stream runs continuously; frames are sampled from it, never from a file.
 */
/** How long the other windows' password rectangles are reused (the window in front is read fresh for every picture). */
export const OTHERS_MS = 1500;
/** How often the recording's password mask is read again. */
export const REC_MASK_MS = 700;
export class LiveDesktop implements Desktop {
  private streamFor = ''; private apps: { name: string; id: string }[] | null = null; private streamLock: Promise<unknown> = Promise.resolve();
  onCapture: (active: boolean) => void = () => {}; maxEdge = 1366;
  /**
   * Whether the observer may read UI Automation on the helper's background lane. Safe since helper protocol 2: the helper
   * keeps the element ids of the last 8 snapshots of each lane, so a background read no longer voids the ids the running
   * plan clicks by.
   */
  backgroundUia = true;
  /**
   * The drawings on screen now (main.ts's list, which the panel's clear buttons also change). When set, drawings that
   * follow an element are moved from this list, so a drawing removed from the panel is never brought back. Unset: the last
   * list passed to `overlay()` is used.
   */
  drawingsNow: (() => Drawing[]) | null = null;
  /** How often a followed element's rectangle is read while drawings are on it. */
  followMs = 250;
  private drawn: Drawing[] = []; private followTimer: ReturnType<typeof setInterval> | null = null; private following = false;
  /** Per followed element id: its rectangle when last seen, when following began, and whether it has gone. */
  private anchors = new Map<string, { rect: Rect | null; since: number; gone: boolean }>();
  /** The last UI Automation read of a window, reused while that window and the screen have not changed (see observe). */
  /** App lifecycle across looks (launch, close, crash, popups); fed with every window list observe() reads. */
  readonly life = new LifecycleMonitor();
  private snapCache: { hwnd: number; title: string; rect: Rect; stream: string; signature: number[]; at: number; snap: Snap } | null = null;
  /** How long a cached read may be reused when nothing on screen changed. Every action clears it. */
  snapCacheMs = 3000;
  /** Last observation timings (ms), for reports: UI Automation read, picture grab, and whether the read came from the cache. */
  lastTimings: { windowsMs?: number; streamWaitMs?: number; retried?: boolean; uiaMs: number; grabMs: number; cached: boolean; elements: number; truncated: boolean; timedOut: boolean } | null = null;
  /** The captured region and password rects of the last full observation, for the observer's pictures. */
  private region: Rect | null = null; private mask: { hwnd: number; secure: Rect[]; signature: number[] } | null = null;
  constructor(private helper: Helper, private capture: () => BrowserWindow | null, private paint: (u: OverlayUpdate) => void, private ownPids: () => number[]) {}
  get epoch() { return this.helper.epoch; }
  overlay(u: OverlayUpdate) { if (u.drawings) this.drawn = u.drawings; this.paint(u); this.syncFollow(); }
  cancel(reason: string) { this.snapCache = null; return this.helper.cancel(reason); }
  act<T>(kind: string, epoch: number, params: Record<string, unknown> = {}): Promise<T> { if (kind === 'rect') return this.helper.call<T>('elementRect', params); this.snapCache = null; return this.helper.act<T>(kind, epoch, params); }

  private current(): Drawing[] { return this.drawingsNow?.() ?? this.drawn; }
  /** Starts or stops following, by whether any drawing on screen is tied to an element. */
  private syncFollow() {
    const els = new Set(this.current().map((d) => d.el).filter((e): e is string => !!e));
    for (const k of [...this.anchors.keys()]) if (!els.has(k)) this.anchors.delete(k);
    const live = [...els].some((e) => !this.anchors.get(e)?.gone);
    if (live && !this.followTimer) { this.followTimer = setInterval(() => void this.followTick(), this.followMs); this.followTimer.unref?.(); }
    else if (!live && this.followTimer) { clearInterval(this.followTimer); this.followTimer = null; }
  }
  /**
   * Drawings follow their element: its rectangle is read again (background lane, so the executor's reads never wait) and
   * when it moved or changed size the drawings on it move with it. An element that is gone, or a drawing past its time,
   * stops being followed and stays where it was last seen.
   */
  async followTick(): Promise<boolean> {
    if (this.following) return false; this.following = true;
    try {
      const list = this.current(), now = Date.now(); let moved = false; const delta = new Map<string, { dx: number; dy: number; rect: Rect }>();
      for (const d of list) {
        if (!d.el) continue; let a = this.anchors.get(d.el);
        if (!a) { a = { rect: d.kind === 'box' || d.kind === 'circle' ? d.rect : null, since: now, gone: false }; this.anchors.set(d.el, a); }
        if (a.gone || delta.has(d.el) || (d.ttl && now - a.since > d.ttl)) continue;
        const r = await this.helper.call<Rect>('elementRect', { element: d.el }, 1500, { lane: 'background' }).catch((e: { code?: string }) => (e?.code === 'stale_target' ? 'gone' as const : null));
        if (r === 'gone') { a.gone = true; continue; } if (!r) continue;
        if (!a.rect) { a.rect = r; continue; }
        const dx = r[0] - a.rect[0], dy = r[1] - a.rect[1];
        if (dx || dy || r[2] !== a.rect[2] || r[3] !== a.rect[3]) { delta.set(d.el, { dx, dy, rect: r }); a.rect = r; moved = true; }
      }
      if (moved) {
        // The list may have changed while the rectangles were read: move the drawings on screen now, not the old copies.
        const next = this.current().map((d) => (d.el && delta.has(d.el) ? shiftDrawing(d, delta.get(d.el)!) : d));
        this.drawn = next; this.paint({ drawings: next });
      }
      this.syncFollow(); return moved;
    } finally { this.following = false; }
  }
  focused() { return this.helper.call('focused'); }
  async cursor() { const r = await this.helper.call<number[]>('cursor').catch(() => null); return Array.isArray(r) && r.length === 2 ? { x: r[0], y: r[1] } : null; }
  /** One window by handle, listed or not (windows/locate.ts checkWindow): null when the handle no longer names a window. */
  window(hwnd: number): Promise<WindowInfo | null> { return this.helper.call<WindowInfo | null>('window', { hwnd }).catch(() => null); }
  async windows(): Promise<WindowInfo[]> { const own = new Set(this.ownPids()); return (await this.helper.call<WindowInfo[]>('windows')).filter((w) => !(own.has(w.pid) && OWN_TITLE.test(w.title))); }

  inputDesktop(): Promise<string | null> { return this.helper.call<string | null>('desktop', {}, 1500, { lane: 'background' }).catch(() => 'Default'); }
  async peekArea(rect: [number, number, number, number]): Promise<number[] | null> {
    const [rx, ry, rw, rh] = this.region ?? [0, 0, 0, 0]; if (!rw || !rh) return null;
    const u = Math.max(0, (rect[0] - rx) / rw), v = Math.max(0, (rect[1] - ry) / rh), w = Math.min(1 - u, rect[2] / rw), h = Math.min(1 - v, rect[3] / rh);
    if (w <= 0 || h <= 0) return null;
    return this.ask<{ signature: number[] }>('capture:peek', { area: [u, v, w, h] }).then((r) => r.signature, () => null);
  }
  private ask<T>(channel: string, payload: unknown, ms = 6000): Promise<T> {
    const w = this.capture(); if (!w) return Promise.reject(new Error('Screen capture is not running.')); const id = randomUUID();
    return new Promise((ok, no) => { const t = setTimeout(() => { ipcMain.removeAllListeners(`capture:${id}`); no(new Error('Screen capture did not answer.')); }, ms);
      ipcMain.once(`capture:${id}`, (_e, r: { ok: boolean; value: T; error?: string }) => { clearTimeout(t); r.ok ? ok(r.value) : no(new Error(r.error)); }); w.webContents.send(channel, id, payload); });
  }
  /** Points the live stream at a display or a single window. */
  private ensure(target: { display: Electron.Display } | { hwnd: number }) {
    return (this.streamLock = this.streamLock.catch(() => {}).then(async () => {
      const key = 'display' in target ? `d${target.display.id}` : `w${target.hwnd}`; if (this.streamFor === key) return;
      const sources = await desktopCapturer.getSources({ types: ['display' in target ? 'screen' : 'window'], thumbnailSize: { width: 0, height: 0 } });
      const src = 'display' in target ? sources.find((s) => s.display_id === String(target.display.id)) ?? (screen.getAllDisplays().length === 1 ? sources[0] : undefined) : sources.find((s) => s.id.split(':')[1] === String(target.hwnd));
      if (!src) throw new Error('hwnd' in target ? 'That window cannot be captured. Open it and try again.' : 'That display cannot be captured.');
      await this.ask('capture:start', { sourceId: src.id }, 12_000); this.streamFor = key; this.onCapture(true);
    }));
  }
  /** Round 11 screen recording (src/main/recorder.ts): the display under the pointer, on a stream of its own. */
  async recStart() {
    const at = screen.getCursorScreenPoint(), d = screen.getDisplayNearestPoint(at);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    const src = sources.find((s) => s.display_id === String(d.id)) ?? (screen.getAllDisplays().length === 1 ? sources[0] : undefined);
    if (!src) throw new Error('That display cannot be recorded.');
    // Password fields are blacked out in the recording too (Deep Audit #8): the capture window encodes a canvas on which
    // each frame is drawn and the current mask painted over it. The mask is read before the first frame is encoded and
    // refreshed every REC_MASK_MS; while it cannot be read, the whole frame is black.
    const region = this.physical(d); this.recRegion = region;
    await this.recMaskNow();
    const r = await this.ask<{ width: number; height: number; mime: string }>('capture:recStart', { sourceId: src.id }, 12_000);
    this.recTimer = setInterval(() => { void this.recMaskNow(); }, REC_MASK_MS);
    return r;
  }
  private recRegion: Rect | null = null; private recTimer: NodeJS.Timeout | null = null; private recMasking = false;
  /** Reads where password fields are on the recorded display and sends the mask to the recorder (null mask: all black). */
  private async recMaskNow() {
    const region = this.recRegion; if (!region || this.recMasking) return; this.recMasking = true;
    try {
      this.othersCache = null; // fresh for the recording: every visible window, the one in front included
      const rects = await this.otherSecrets(region, 'background'), [rx, ry, rw, rh] = region;
      const mask = rects === null ? null : rects.map(([x, y, w, h]) => [(x - rx) / rw, (y - ry) / rh, w / rw, h / rh]);
      await this.ask('capture:recMask', { mask }, 5_000).catch(() => {});
    } finally { this.recMasking = false; }
  }
  private recEnd() { if (this.recTimer) clearInterval(this.recTimer); this.recTimer = null; this.recRegion = null; }
  recDrain() { return this.ask<string>('capture:recDrain', null, 10_000); }
  recStop() { this.recEnd(); return this.ask<string>('capture:recStop', null, 15_000); }
  async endCapture() { this.streamFor = ''; await this.ask('capture:stop', null).catch(() => {}); this.onCapture(false); }
  captureLost() { this.streamFor = ''; this.onCapture(false); }

  /**
   * A display's bounds in physical desktop pixels (the helper is Per-Monitor-V2 aware, so UIA rects and input use these too).
   * Monitors left of / above the primary have negative x / y; the mapping below is a plain offset + scale, so that is fine.
   * Rotation: Electron reports `bounds` as shown, i.e. already swapped for 90°/270°, and the capture stream delivers the
   * picture as shown too, so picture (u, v) maps linearly onto this rect with no extra rotation.
   */
  private physical(d: Electron.Display): Rect {
    const r = screen.dipToScreenRect(null, d.bounds);
    // DIP → physical rounds at fractional scales (Windows text size 107% gave 1921×1081 for a 1920×1080 panel). The helper
    // reads the monitor's own physical rectangle; when they agree within a few pixels, the helper's is the true one.
    const m = this.mons?.list.find((x) => Math.abs(x.rect[0] - r.x) <= 2 && Math.abs(x.rect[1] - r.y) <= 2 && Math.abs(x.rect[2] - r.width) <= 3 && Math.abs(x.rect[3] - r.height) <= 3);
    return m ? [...m.rect] as Rect : [r.x, r.y, r.width, r.height];
  }
  private mons: { at: number; list: MonitorInfo[] } | null = null;
  /** The helper's monitor list, read at most every 10 s (cheap: no UI Automation). */
  private async refreshMonitors() { if (this.mons && Date.now() - this.mons.at < 10_000) return; this.mons = { at: Date.now(), list: await this.helper.monitors().catch(() => this.mons?.list ?? []) }; }
  private displayOf(rect: Rect | null): Electron.Display {
    if (!rect) return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    // The monitor the window overlaps most (as Windows' MonitorFromWindow decides), matched to Electron's display by its
    // physical rectangle; a window straddling two monitors is captured on the one that shows most of it.
    const m = this.mons?.list.length ? monitorOfRect(this.mons.list, rect) : null;
    const byMon = m ? screen.getAllDisplays().find((d) => this.physical(d).every((v, i) => Math.abs(v - m.rect[i]) <= 3)) : undefined; if (byMon) return byMon;
    const cx = rect[0] + rect[2] / 2, cy = rect[1] + rect[3] / 2; return screen.getAllDisplays().find((d) => { const [x, y, w, h] = this.physical(d); return cx >= x && cy >= y && cx < x + w && cy < y + h; }) ?? screen.getPrimaryDisplay();
  }
  /** The displays that can be chosen for capture, in physical pixels. */
  async displays(): Promise<{ id: number; label: string; rect: Rect; scale: number; rotation: number; primary: boolean }[]> {
    await this.refreshMonitors(); const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({ id: d.id, label: d.label || `Display ${i + 1}`, rect: this.physical(d), scale: d.scaleFactor, rotation: d.rotation, primary: d.id === primary }));
  }
  private appWindow: WindowHandle | null = null;
  private othersCache: { key: string; at: number; rects: Rect[] } | null = null;
  /**
   * Where password fields are in every visible window on `region` (Deep Audit #8), plus the whole rectangle of any window
   * that could not be read in time (masked completely rather than shown). SPIDY's own windows are left out. Kept for
   * OTHERS_MS: background windows rarely change, and the window in front is always read fresh by the caller.
   * null when the helper could not answer at all.
   */
  async otherSecrets(region: Rect, lane: 'reads' | 'background' = 'reads'): Promise<Rect[] | null> {
    const key = region.join(','), c = this.othersCache;
    if (c && c.key === key && Date.now() - c.at < OTHERS_MS) return c.rects;
    const r = await this.helper.call<{ secure: Rect[]; blind: Rect[] }>('passwords.visible', { region, skipPids: this.ownPids(), timeoutMs: 2500, perWindowMs: 600 }, 4000, { lane }).catch(() => null);
    if (!r) return null;
    const rects = [...r.secure, ...r.blind]; this.othersCache = { key, at: Date.now(), rects }; return rects;
  }
  async observe(o: { image: boolean; appHwnd: number | null; displayId?: number | null; mark?: (elements: UiElement[]) => number[] }, retried = false): Promise<Observation> {
    const tw = performance.now(); const [windows] = await Promise.all([this.windows(), this.refreshMonitors()]), own = new Set(this.ownPids()); const windowsMs = performance.now() - tw;
    // When our own panel has the focus, the window the person means is the topmost one that is not ours.
    let active = o.appHwnd ? windows.find((w) => w.hwnd === o.appHwnd) ?? null : frontWindow(windows, own);
    if (o.appHwnd) {
      // The one app SPIDY is limited to is followed by handle AND identity: a handle Windows gave to another window since
      // (same number, other process or class) is never captured in its place.
      if (this.appWindow?.hwnd !== o.appHwnd) this.appWindow = new WindowHandle(o.appHwnd);
      const v = this.appWindow.follow(active); if (!v.ok) { this.appWindow = null; throw new Error(v.state === 'reused' ? 'The app you limited me to has closed (its window now belongs to another app). Open it, or change this in Settings.' : 'The app you limited me to is closed. Open it, or change this in Settings.'); }
      active = v.window;
    } else this.appWindow = null;
    const chosen = o.appHwnd || o.displayId == null ? undefined : screen.getAllDisplays().find((d) => d.id === o.displayId);
    if (!o.appHwnd && o.displayId != null && !chosen) throw new Error('The display chosen for SPIDY is not connected. Choose another in Settings.');
    const display = chosen ?? this.displayOf(active?.minimized ? null : active?.rect ?? null), region = o.appHwnd ? active!.rect : this.physical(display);
    // The live stream starts (or moves) while the controls are read: starting it took about 2 s of each task's first look
    // (head-to-head 31 Dec, GB-29). Awaited below, before the picture is grabbed; a failure surfaces there as before.
    const streaming = this.ensure(o.appHwnd ? { hwnd: o.appHwnd } : { display }); streaming.catch(() => {});
    const read = () => this.helper.call<Snap>('elements', { hwnd: active!.hwnd }).catch(() => null);
    const t0 = performance.now(); let cached = false;
    // A browser lists its own controls (tabs, address bar) before the page: Chromium exposes a tab's web content (its Document)
    // only once the page is painted and its accessibility tree has been sent, a second or more after a cold start or under
    // memory pressure. Such a read is taken again briefly rather than planned on without the page.
    const pagePending = (s: Snap | null) => !!s && !!active && BROWSER_PROCESS.test(active.process) && !s.elements.some((e) => e.role === 'Document');
    let snap = active && !active.minimized ? await this.cachedSnap(active) : null;
    if (pagePending(snap)) snap = null;
    if (snap) cached = true;
    else if (active && !active.minimized) {
      snap = await read();
      // Chromium-based apps build their accessibility tree only once somebody asks, so the first answer can be empty.
      for (let i = 0; i < 3 && snap && (snap.elements.length < 3 || pagePending(snap)); i++) { await new Promise((r) => setTimeout(r, 300)); snap = await read(); }
    }
    const uiaMs = performance.now() - t0;
    // If the controls could not be read we cannot tell where password fields are, so no picture of that window is sent.
    // Password fields of the OTHER visible windows on the display too (Deep Audit #8); a window stream (app mode) shows one
    // window only. null: they could not be read at all, so no picture is sent.
    const otherMask = o.image && !o.appHwnd ? await this.otherSecrets(region, 'reads') : [];
    const blind = !!active && !active.minimized && !snap, image = o.image && !blind && otherMask !== null;
    const te = performance.now(); await streaming; const streamWaitMs = performance.now() - te;
    const elements = snap?.elements ?? [], [rx, ry, rw, rh] = region;
    const norm = ([x, y, w, h]: Rect) => [(x - rx) / rw, (y - ry) / rh, w / rw, h / rh];
    const mask = [...(snap?.secure ?? []), ...(otherMask ?? [])].map(norm);
    // Set-of-marks: numbered outlines drawn only on the picture for the model. Rects are clipped to the region.
    const marks: { n: number; r: number[] }[] = [];
    if (image && o.mark) for (const n of new Set(o.mark(elements))) {
      const e = elements[n]; if (!e || e.password || e.rect[2] < 2 || e.rect[3] < 2) continue;
      const x1 = Math.max(e.rect[0], rx), y1 = Math.max(e.rect[1], ry), x2 = Math.min(e.rect[0] + e.rect[2], rx + rw), y2 = Math.min(e.rect[1] + e.rect[3], ry + rh);
      if (x2 - x1 < 2 || y2 - y1 < 2) continue; marks.push({ n, r: norm([x1, y1, x2 - x1, y2 - y1]) });
    }
    const t1 = performance.now();
    const grab = () => this.ask<{ jpeg: string | null; width: number; height: number; at: number; signature: number[] }>('capture:grab', { image, maxEdge: this.maxEdge, mask, marks });
    let g = await grab();
    // A flat picture (the stream's first frame not delivered yet, a protected surface drawn black) is grabbed once more, and
    // if still flat it is not given to the model as the screen (jpeg dropped; the controls are still read).
    if (g.jpeg && isBlankSignature(g.signature)) { await new Promise((r) => setTimeout(r, 200)); g = await grab(); if (isBlankSignature(g.signature)) g = { ...g, jpeg: null }; }
    // The window must still be the one whose controls were read, where it was read: if it moved, resized, closed or its
    // handle went to another window during the read, the look is taken again once (never a picture of one place with the
    // controls of another).
    if (active && !active.minimized && !retried) {
      const now = await this.window(active.hwnd), v = checkWindow(active, now, { allowMinimized: false });
      if (!v.ok || v.changed.some((c) => c === 'moved' || c === 'resized')) { this.snapCache = null; return this.observe(o, true); }
    }
    const frame: Frame = { ...g, region, marked: g.jpeg ? marks.map((m) => m.n) : [] };
    this.region = region; this.mask = active && snap ? { hwnd: active.hwnd, secure: [...snap.secure, ...(otherMask ?? [])], signature: g.signature } : null;
    this.lastTimings = { windowsMs: Math.round(windowsMs), streamWaitMs: Math.round(streamWaitMs), retried, uiaMs: Math.round(uiaMs), grabMs: Math.round(performance.now() - t1), cached, elements: snap?.elements.length ?? 0, truncated: !!snap?.truncated, timedOut: !!snap?.timedOut };
    // A complete read is kept for reuse while the window and the screen stay as they are.
    if (active && snap && !cached && !snap.timedOut && snap.elements.length >= 3) this.snapCache = { hwnd: active.hwnd, title: active.title, rect: active.rect, stream: this.streamFor, signature: g.signature, at: Date.now(), snap };
    const others = otherWindows(windows, own), life = this.life.update(others), popup = await this.popupOf(others, active, snap?.elements ?? null);
    return { frame, windows: others, active, elements, truncated: snap?.truncated ?? false, popup, life };
  }
  /** The popup the person faces, read from its own controls (windows/dialogs.ts observePopup). */
  private popupOf(all: WindowInfo[], active: WindowInfo | null, activeElements: UiElement[] | null): Promise<DialogInfo | null> {
    return observePopup(all, active, activeElements, async (hwnd) => (await this.helper.call<Snap>('elements', { hwnd }).catch(() => null))?.elements ?? null, (hwnd) => this.window(hwnd));
  }
  /**
   * The cached read of this window, if it may be reused: same window, title and place, read under 3 s ago from the same
   * stream, no action since, and the live picture has hardly changed (under 0.4% of the 96×54 signature).
   */
  private async cachedSnap(w: WindowInfo): Promise<Snap | null> {
    const c = this.snapCache; if (!c || !this.streamFor || c.stream !== this.streamFor) return null;
    if (c.hwnd !== w.hwnd || c.title !== w.title || c.rect.some((v, i) => v !== w.rect[i]) || Date.now() - c.at > this.snapCacheMs) return null;
    const sig = await this.ask<{ signature: number[] }>('capture:peek', null).then((r) => r.signature, () => null);
    return sig && difference(c.signature, sig) < 0.004 ? c.snap : null;
  }

  async settle(since: number[], maxMs: number, signal?: AbortSignal) {
    const start = Date.now(); let last: number[] = [], sig: number[] = since, calm = 0;
    await new Promise((r) => setTimeout(r, 90));
    while (!signal?.aborted) { sig = (await this.ask<{ signature: number[] }>('capture:peek', null)).signature; if (last.length && difference(last, sig) < 0.004) calm++; else calm = 0; last = sig; if (calm >= 2 || Date.now() - start > maxMs) break; await new Promise((r) => setTimeout(r, 80)); }
    return { changed: difference(since, sig), signature: sig };
  }

  /** The observer's view of this desktop: the same live stream, never a second one. */
  observerSource(): ObserverSource {
    return {
      peek: async () => { if (!this.streamFor) throw new Error('Screen capture is not running.'); return (await this.ask<{ signature: number[] }>('capture:peek', null)).signature; },
      windows: () => this.windows(),
      ...(this.backgroundUia ? { snapshot: (hwnd: number) => this.helper.call<{ elements: UiElement[]; secure: Rect[] }>('elements', { hwnd, lane: 'background' }).catch(() => null) } : {}),
      // Password fields only, on the read lane: the quick pre-capture mask for a window that just came to the front.
      ...(this.backgroundUia ? { foreground: () => this.helper.call<number>('foreground').catch(() => null), window: (hwnd: number) => this.helper.call<WindowInfo | null>('window', { hwnd }).then((w) => (w && !(new Set(this.ownPids()).has(w.pid) && OWN_TITLE.test(w.title)) ? w : null), () => null), passwords: (hwnd: number) => this.helper.call<{ secure: Rect[] }>('passwords', { hwnd }).then((r) => r.secure, () => null) } : {}),
      knownMask: () => this.mask,
      still: async (secure) => {
        if (!this.streamFor) throw new Error('Screen capture is not running.');
        const display = !!this.streamFor?.startsWith('d'), others = display && secure !== null && this.region ? await this.otherSecrets(this.region, 'background') : [];
        if (others && secure) secure = [...secure, ...others];
        const region = this.region, image = secure !== null && others !== null && region !== null; // no known mask or region: signature only
        const [rx, ry, rw, rh] = region ?? [0, 0, 1, 1], mask = (secure ?? []).map(([x, y, w, h]) => [(x - rx) / rw, (y - ry) / rh, w / rw, h / rh]);
        return this.ask<{ jpeg: string | null; width: number; height: number; at: number; signature: number[] }>('capture:grab', { image, maxEdge: this.maxEdge, mask, marks: [] });
      },
    };
  }

  /**
   * A web address in the current tab of the person's browser: the browser in front, else Chrome, else another open
   * browser; Chrome is started only when no browser is open. Focus → Ctrl+L → type → Delete (drops the address bar's
   * inline completion) → Enter, all under `epoch`, so Stop voids every step. Then verified from the title and address bar.
   */
  async navigate(address: string, epoch: number, signal: AbortSignal): Promise<{ ok: boolean; detail: string }> {
    this.snapCache = null;
    const url = webAddress(address); if (!url) return { ok: false, detail: 'only web addresses (http, https or a site name such as youtube.com) can be opened this way' };
    const own = new Set(this.ownPids());
    // The browser in front, else Chrome (not minimized, then minimized), else another browser (windows/locate.ts). A minimized
    // window reports a tiny rect; such a browser still counts.
    const browser: WindowQuery = { process: BROWSERS, excludePids: own, minimized: 'include', minSize: [201, 151], where: (x) => x.title.trim() !== '' };
    const prefer: WindowQuery[] = [{ where: (x) => x.foreground && x.title.trim() !== '' }, { process: /^chrome$/i, minimized: 'exclude' }, { process: /^chrome$/i }, { minimized: 'exclude' }, {}, { minimized: 'only' }];
    const choose = (ws: WindowInfo[], tiers = prefer) => { const r = chooseWindow(ws, browser, { prefer: tiers }); return r.ok ? r.window : undefined; };
    let all = await this.windows(); if (signal.aborted) return { ok: false, detail: 'stopped' };
    let w = choose(all);
    let started = '';
    if (!w) {
      // No browser open: the person's default browser (Windows' https choice), else Chrome.
      const def = await this.defaultBrowser(), name = def?.name ?? 'Google Chrome', proc = new RegExp(`^${(def?.exe ?? 'chrome.exe').replace(/\.exe$/i, '')}$`, 'i');
      const r = await this.open(name, epoch, signal); if (signal.aborted) return { ok: false, detail: 'stopped' };
      if (!r.ok) return { ok: false, detail: `no browser was open and ${name} did not start: ${r.detail}` };
      all = await this.windows(); w = choose(all, [{ where: (x) => x.foreground }, { process: proc }]);
      if (!w) return { ok: false, detail: `${name} started, but its window could not be found` }; started = `${name} was started; `;
    }
    const hwnd = w.hwnd, before = w.title, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // Same window still (handle not closed or reused by another process) before anything is typed into it.
    const valid = checkWindow(w, await this.window(hwnd), { allowMinimized: true }); if (!valid.ok) return { ok: false, detail: `${started}the browser window could not be used: ${valid.detail}` };
    if (!w.foreground || w.minimized) { if (!(await this.helper.act<boolean>('focusWindow', epoch, { hwnd }))) return { ok: false, detail: `${started}Windows would not bring the browser to the front` }; await wait(150); }
    if (signal.aborted) return { ok: false, detail: 'stopped' };
    await this.helper.act('press', epoch, { keys: 'ctrl+l', bound: hwnd }); await wait(80);
    const f = await this.helper.call<{ role: string; password: boolean }>('focused').catch(() => null);
    if (f?.password) return { ok: false, detail: 'the cursor is in a password field, not the address bar' };
    await this.helper.act('type', epoch, { text: url, bound: hwnd });
    await this.helper.act('press', epoch, { keys: 'delete', bound: hwnd });
    await this.helper.act('press', epoch, { keys: 'enter', bound: hwnd });
    // Verify: the title changes as the page loads, and the address bar holds the address (read only, after it settles).
    const want = bare(url), host = want.split(/[/?#]/)[0], end = Date.now() + 8000; let title = before, shown: string | null = null;
    while (Date.now() < end && !signal.aborted) {
      await wait(300); const v = checkWindow(w, await this.window(hwnd), { allowMinimized: true });
      if (!v.ok) return { ok: false, detail: `${started}the browser window ${v.detail.replace(/^the window /, '')}` }; title = v.window.title;
      if (title !== before && !/^(?:untitled|new tab|loading)/i.test(title)) break;
    }
    if (signal.aborted) return { ok: false, detail: 'stopped' };
    const snap = await this.helper.call<{ elements: UiElement[] }>('elements', { hwnd, max: 60, budgetMs: 800 }).catch(() => null);
    shown = snap?.elements.find((e) => e.role === 'Edit' && typeof e.value === 'string' && e.value.length > 0)?.value ?? null;
    const there = shown !== null && (bare(shown) === want || bare(shown).startsWith(host));
    if (there || (shown === null && title !== before)) return { ok: true, detail: `${started}the browser shows "${title}"${shown ? ` at ${bare(shown).slice(0, 120)}` : ''}` };
    return { ok: false, detail: `${started}typed ${want} into the address bar, but ${shown ? `the address bar reads ${bare(shown).slice(0, 120)}` : 'the page did not change'} (title "${title}")` };
  }

  private async findApp(name: string, exact = false) {
    this.apps ??= await this.helper.call('apps'); const q = name.toLowerCase().replace(/\.exe$/, '').trim(), words = q.split(/\s+/);
    const alias: Record<string, string[]> = { chrome: ['google chrome'], edge: ['microsoft edge'], explorer: ['file explorer'], word: ['word', 'microsoft word'], excel: ['excel', 'microsoft excel'], 'vs code': ['visual studio code'], vscode: ['visual studio code'], cmd: ['command prompt'], calc: ['calculator'] };
    const names = [q, ...(alias[q] ?? [])], bad = /uninstall|readme|help|website|documentation|release notes/i;
    return this.apps!.find((a) => names.includes(a.name.toLowerCase())) ?? (exact ? undefined : this.apps!.filter((a) => !bad.test(a.name)).sort((a, b) => a.name.length - b.name.length).find((a) => { const n = a.name.toLowerCase(); return n.startsWith(q) || (q.length > 2 && words.every((w) => n.includes(w))); }));
  }
  /** The browser Windows opens links with: { exe: 'chrome.exe', name: 'Google Chrome' }, or null when it is not a known one. */
  defaultBrowser(): Promise<{ exe: string; name: string } | null> { return this.helper.call<{ exe: string; name: string } | null>('defaultBrowser', {}, 1500).catch(() => null); }
  async open(name: string, epoch: number, signal: AbortSignal, exact = false) {
    this.snapCache = null;
    // "the browser", "my browser", "web browser": the person's default browser.
    if (/^(?:the\s+|my\s+|a\s+)?(?:web\s+|internet\s+)?browser$/i.test(name.trim())) { const def = await this.defaultBrowser(); name = def?.name ?? 'Google Chrome'; exact = true; }
    const url = /^(?:https?:\/\/|mailto:|ms-settings:)/i.test(name) ? name : /^(?:www\.)?[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|gov|edu|co|in|uk|app|ai)(?:\/\S*)?$/i.test(name) ? `https://${name}` : null;
    const before = await this.windows(), fg = before.find((w) => w.foreground)?.hwnd;
    let app: { name: string; id: string } | undefined;
    if (url) await this.helper.act('launch', epoch, { url });
    else {
      // The app itself, not any window that merely mentions its name (a browser tab, a file in an editor).
      const open = windowOfApp(before, name, this.ownPids()); if (open) { if (await this.helper.act<boolean>('focusWindow', epoch, { hwnd: open.hwnd })) return { ok: true, detail: `it was already open ("${open.title}") and is in front now` }; }
      app = await this.findApp(name, exact); if (!app) { this.apps = null; return { ok: false, detail: 'no installed app has that name' }; }
      await this.helper.act('launch', epoch, { appId: app.id });
    }
    const known = new Set(before.map((w) => w.hwnd)), own = new Set(this.ownPids()), end = Date.now() + 12_000;
    while (Date.now() < end && !signal.aborted) {
      await new Promise((r) => setTimeout(r, 200)); const now = (await this.windows()).filter((w) => !own.has(w.pid)), fresh = ((r) => (r.ok ? r.window : undefined))(chooseWindow(now, { newSince: known, minimized: 'include', minSize: [81, 0] })), front = now.find((w) => w.foreground);
      if (fresh) { await new Promise((r) => setTimeout(r, 350)); if (!fresh.foreground) await this.helper.act('focusWindow', epoch, { hwnd: fresh.hwnd }); return { ok: true, detail: `"${fresh.title}" opened` }; }
      if (front && front.hwnd !== fg) return { ok: true, detail: `"${front.title}" is in front` };
      if (url && front && front.title !== before.find((w) => w.hwnd === front.hwnd)?.title) return { ok: true, detail: `the browser shows "${front.title}"` };
      // The address opened as a new tab in a browser window that stayed behind: its title changes, but nothing new appears.
      const retitled = url ? now.find((w) => { const b = before.find((x) => x.hwnd === w.hwnd); return b && b.title !== w.title && !w.minimized && BROWSER_PROCESS.test(w.process); }) : undefined;
      if (retitled) { await this.helper.act('focusWindow', epoch, { hwnd: retitled.hwnd }).catch(() => {}); return { ok: true, detail: `the browser shows "${retitled.title}"` }; }
    }
    return { ok: false, detail: `asked Windows to open ${app?.name ?? url}, but no window appeared within 12 seconds` };
  }
}

type Snap = { elements: UiElement[]; secure: Rect[]; truncated: boolean; timedOut?: boolean };
