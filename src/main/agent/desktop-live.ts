import type { BrowserWindow } from 'electron';
import { desktopCapturer, ipcMain, screen } from 'electron';
import { randomUUID } from 'node:crypto';
import type { OverlayUpdate, Rect, UiElement, WindowInfo } from '../../shared/types';
import type { Helper } from '../helper';
import { webAddress } from './commands';
import { difference, type Desktop, type Frame, type Observation } from './desktop';
import type { ObserverSource } from './observer';
import { isWindowOf } from './orchestrator';

const OWN_TITLE = /^(?:SPIDY COMPUTER|Slipstream) (?:panel|overlay|capture)$/;
const BROWSERS = /^(?:chrome|msedge|firefox|brave|opera|vivaldi)$/i;
/** The host and path of an address as a browser's address bar shows it: no scheme, no `www.`, no trailing slash. */
const bare = (u: string) => u.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');

/**
 * Screen frames come from a live Chromium capture stream (Windows Graphics Capture / Desktop Duplication underneath)
 * held open by a hidden window. The stream runs continuously; frames are sampled from it, never from a file.
 */
export class LiveDesktop implements Desktop {
  private streamFor = ''; private apps: { name: string; id: string }[] | null = null; private streamLock: Promise<unknown> = Promise.resolve();
  onCapture: (active: boolean) => void = () => {}; maxEdge = 1366;
  /**
   * Whether the helper's background read lane keeps the element ids of the foreground lane valid. Until it does, the
   * observer must not read UI Automation itself: a snapshot replaces the ids the running plan clicks by.
   */
  backgroundUia = false;
  /** The captured region and password rects of the last full observation, for the observer's pictures. */
  private region: Rect | null = null; private mask: { hwnd: number; secure: Rect[]; signature: number[] } | null = null;
  constructor(private helper: Helper, private capture: () => BrowserWindow | null, private paint: (u: OverlayUpdate) => void, private ownPids: () => number[]) {}
  get epoch() { return this.helper.epoch; }
  overlay(u: OverlayUpdate) { this.paint(u); }
  cancel(reason: string) { return this.helper.cancel(reason); }
  act<T>(kind: string, epoch: number, params: Record<string, unknown> = {}): Promise<T> { return kind === 'rect' ? this.helper.call<T>('elementRect', params) : this.helper.act<T>(kind, epoch, params); }
  focused() { return this.helper.call('focused'); }
  async windows(): Promise<WindowInfo[]> { const own = new Set(this.ownPids()); return (await this.helper.call<WindowInfo[]>('windows')).filter((w) => !(own.has(w.pid) && OWN_TITLE.test(w.title))); }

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
  async endCapture() { this.streamFor = ''; await this.ask('capture:stop', null).catch(() => {}); this.onCapture(false); }
  captureLost() { this.streamFor = ''; this.onCapture(false); }

  /**
   * A display's bounds in physical desktop pixels (the helper is Per-Monitor-V2 aware, so UIA rects and input use these too).
   * Monitors left of / above the primary have negative x / y; the mapping below is a plain offset + scale, so that is fine.
   * Rotation: Electron reports `bounds` as shown, i.e. already swapped for 90°/270°, and the capture stream delivers the
   * picture as shown too, so picture (u, v) maps linearly onto this rect with no extra rotation.
   */
  private physical(d: Electron.Display): Rect { const r = screen.dipToScreenRect(null, d.bounds); return [r.x, r.y, r.width, r.height]; }
  private displayOf(rect: Rect | null): Electron.Display {
    if (!rect) return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const cx = rect[0] + rect[2] / 2, cy = rect[1] + rect[3] / 2; return screen.getAllDisplays().find((d) => { const [x, y, w, h] = this.physical(d); return cx >= x && cy >= y && cx < x + w && cy < y + h; }) ?? screen.getPrimaryDisplay();
  }
  /** The displays that can be chosen for capture, in physical pixels. */
  async displays(): Promise<{ id: number; label: string; rect: Rect; scale: number; rotation: number; primary: boolean }[]> {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({ id: d.id, label: d.label || `Display ${i + 1}`, rect: this.physical(d), scale: d.scaleFactor, rotation: d.rotation, primary: d.id === primary }));
  }
  async observe(o: { image: boolean; appHwnd: number | null; displayId?: number | null; mark?: (elements: UiElement[]) => number[] }): Promise<Observation> {
    const windows = await this.windows(), own = new Set(this.ownPids());
    // When our own panel has the focus, the window the person means is the topmost one that is not ours.
    const active = o.appHwnd ? windows.find((w) => w.hwnd === o.appHwnd) ?? null : windows.find((w) => w.foreground && !own.has(w.pid)) ?? windows.find((w) => !w.minimized && !own.has(w.pid)) ?? null;
    if (o.appHwnd && !active) throw new Error('The app you limited me to is closed. Open it, or change this in Settings.');
    const read = () => this.helper.call<{ elements: UiElement[]; secure: Rect[]; truncated: boolean }>('elements', { hwnd: active!.hwnd }).catch(() => null);
    let snap = active && !active.minimized ? await read() : null;
    // Chromium-based apps build their accessibility tree only once somebody asks, so the first answer can be empty.
    for (let i = 0; i < 2 && snap && snap.elements.length < 3; i++) { await new Promise((r) => setTimeout(r, 300)); snap = await read(); }
    const chosen = o.appHwnd || o.displayId == null ? undefined : screen.getAllDisplays().find((d) => d.id === o.displayId);
    if (!o.appHwnd && o.displayId != null && !chosen) throw new Error('The display chosen for SPIDY is not connected. Choose another in Settings.');
    const display = chosen ?? this.displayOf(active?.minimized ? null : active?.rect ?? null), region = o.appHwnd ? active!.rect : this.physical(display);
    // If the controls could not be read we cannot tell where password fields are, so no picture of that window is sent.
    const blind = !!active && !active.minimized && !snap, image = o.image && !blind;
    await this.ensure(o.appHwnd ? { hwnd: o.appHwnd } : { display });
    const elements = snap?.elements ?? [], [rx, ry, rw, rh] = region;
    const norm = ([x, y, w, h]: Rect) => [(x - rx) / rw, (y - ry) / rh, w / rw, h / rh];
    const mask = (snap?.secure ?? []).map(norm);
    // Set-of-marks: numbered outlines drawn only on the picture for the model. Rects are clipped to the region.
    const marks: { n: number; r: number[] }[] = [];
    if (image && o.mark) for (const n of new Set(o.mark(elements))) {
      const e = elements[n]; if (!e || e.password || e.rect[2] < 2 || e.rect[3] < 2) continue;
      const x1 = Math.max(e.rect[0], rx), y1 = Math.max(e.rect[1], ry), x2 = Math.min(e.rect[0] + e.rect[2], rx + rw), y2 = Math.min(e.rect[1] + e.rect[3], ry + rh);
      if (x2 - x1 < 2 || y2 - y1 < 2) continue; marks.push({ n, r: norm([x1, y1, x2 - x1, y2 - y1]) });
    }
    const g = await this.ask<{ jpeg: string | null; width: number; height: number; at: number; signature: number[] }>('capture:grab', { image, maxEdge: this.maxEdge, mask, marks });
    const frame: Frame = { ...g, region, marked: g.jpeg ? marks.map((m) => m.n) : [] };
    this.region = region; this.mask = active && snap ? { hwnd: active.hwnd, secure: snap.secure, signature: g.signature } : null;
    return { frame, windows: windows.filter((w) => !own.has(w.pid)), active, elements, truncated: snap?.truncated ?? false };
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
      knownMask: () => this.mask,
      still: async (secure) => {
        if (!this.streamFor) throw new Error('Screen capture is not running.');
        const region = this.region, image = secure !== null && region !== null; // no known mask or region: signature only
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
    const url = webAddress(address); if (!url) return { ok: false, detail: 'only web addresses (http, https or a site name such as youtube.com) can be opened this way' };
    const own = new Set(this.ownPids()), usable = (w: WindowInfo) => BROWSERS.test(w.process) && !own.has(w.pid) && w.rect[2] > 200 && w.rect[3] > 150 && w.title.trim() !== '';
    let all = await this.windows(); if (signal.aborted) return { ok: false, detail: 'stopped' };
    let w = all.find((x) => x.foreground && usable(x)) ?? all.find((x) => usable(x) && /^chrome$/i.test(x.process) && !x.minimized) ?? all.find((x) => usable(x) && /^chrome$/i.test(x.process)) ?? all.find((x) => usable(x) && !x.minimized) ?? all.find(usable);
    // A minimized window reports a tiny rect; such a browser still counts.
    w ??= all.find((x) => BROWSERS.test(x.process) && !own.has(x.pid) && x.minimized && x.title.trim() !== '');
    let started = '';
    if (!w) {
      const r = await this.open('chrome', epoch, signal); if (signal.aborted) return { ok: false, detail: 'stopped' };
      if (!r.ok) return { ok: false, detail: `no browser was open and Chrome did not start: ${r.detail}` };
      all = await this.windows(); w = all.find((x) => x.foreground && usable(x)) ?? all.find((x) => usable(x) && /^chrome$/i.test(x.process));
      if (!w) return { ok: false, detail: 'Chrome started, but its window could not be found' }; started = 'Chrome was started; ';
    }
    const hwnd = w.hwnd, before = w.title, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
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
      await wait(300); title = (await this.windows()).find((x) => x.hwnd === hwnd)?.title ?? title;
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
  async open(name: string, epoch: number, signal: AbortSignal, exact = false) {
    const url = /^(?:https?:\/\/|mailto:|ms-settings:)/i.test(name) ? name : /^(?:www\.)?[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|gov|edu|co|in|uk|app|ai)(?:\/\S*)?$/i.test(name) ? `https://${name}` : null;
    const before = await this.windows(), fg = before.find((w) => w.foreground)?.hwnd;
    let app: { name: string; id: string } | undefined;
    if (url) await this.helper.act('launch', epoch, { url });
    else {
      // The app itself, not any window that merely mentions its name (a browser tab, a file in an editor).
      const open = before.find((w) => isWindowOf(w, name)); if (open && !new Set(this.ownPids()).has(open.pid)) { if (await this.helper.act<boolean>('focusWindow', epoch, { hwnd: open.hwnd })) return { ok: true, detail: `it was already open ("${open.title}") and is in front now` }; }
      app = await this.findApp(name, exact); if (!app) { this.apps = null; return { ok: false, detail: 'no installed app has that name' }; }
      await this.helper.act('launch', epoch, { appId: app.id });
    }
    const known = new Set(before.map((w) => w.hwnd)), own = new Set(this.ownPids()), end = Date.now() + 12_000;
    while (Date.now() < end && !signal.aborted) {
      await new Promise((r) => setTimeout(r, 200)); const now = (await this.windows()).filter((w) => !own.has(w.pid)), fresh = now.find((w) => !known.has(w.hwnd) && w.rect[2] > 80), front = now.find((w) => w.foreground);
      if (fresh) { await new Promise((r) => setTimeout(r, 350)); if (!fresh.foreground) await this.helper.act('focusWindow', epoch, { hwnd: fresh.hwnd }); return { ok: true, detail: `"${fresh.title}" opened` }; }
      if (front && front.hwnd !== fg) return { ok: true, detail: `"${front.title}" is in front` };
      if (url && front && front.title !== before.find((w) => w.hwnd === front.hwnd)?.title) return { ok: true, detail: `the browser shows "${front.title}"` };
      // The address opened as a new tab in a browser window that stayed behind: its title changes, but nothing new appears.
      const retitled = url ? now.find((w) => { const b = before.find((x) => x.hwnd === w.hwnd); return b && b.title !== w.title && !w.minimized && /^(?:chrome|msedge|firefox|brave|opera|vivaldi)$/i.test(w.process); }) : undefined;
      if (retitled) { await this.helper.act('focusWindow', epoch, { hwnd: retitled.hwnd }).catch(() => {}); return { ok: true, detail: `the browser shows "${retitled.title}"` }; }
    }
    return { ok: false, detail: `asked Windows to open ${app?.name ?? url}, but no window appeared within 12 seconds` };
  }
}
