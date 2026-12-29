// Application lifecycle monitoring (Phase 5.1) from successive window lists: launch, startup complete, switch, background,
// not responding, close (checked against the process, not assumed from a click), crash, restart, new window, popup
// opened/closed. Every event carries the window handle, process id and executable, never just a title.
import type { WindowInfo } from '../../shared/types';
import { isDialogWindow } from './dialogs';

/** A process that ends within this long of not responding is reported as crashed. */
export const HUNG_CRASH_MS = 30_000;
export type LifeKind = 'launched' | 'ready' | 'switched' | 'background' | 'not-responding' | 'responding' | 'closed' | 'window-closed' | 'crashed' | 'restarted' | 'new-window' | 'popup-opened' | 'popup-closed';
export interface LifeEvent { kind: LifeKind; at: number; hwnd: number; pid: number; process: string; title: string; detail?: string }

/** Whether a process is still running (signal 0 tests existence on Windows too). */
export const processAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };

export class LifecycleMonitor {
  private prev = new Map<number, WindowInfo>();
  private pending = new Map<number, { title: string; seen: number }>(); // launched, not yet ready
  private exited = new Map<string, number>(); // exe or process → when its last process went away
  /** Windows seen not responding, and when last (a process that exits within HUNG_CRASH_MS of hanging has crashed). */
  private hungSeen = new Map<number, number>();
  private started = false;
  readonly recent: LifeEvent[] = [];
  constructor(private alive: (pid: number) => boolean = processAlive, private keep = 40) {}

  /** Feed the current window list; returns what happened since the previous one. The first call only records. */
  update(list: WindowInfo[], at = Date.now()): LifeEvent[] {
    // The "ghost" Windows shows over a hung app (class Ghost, owned by dwm) is not a new app: leave it out.
    // While it is shown, the app it covers is still hung, even when Windows stops reporting it so.
    const ghost = (w: WindowInfo) => w.className === 'Ghost' && /^dwm$/i.test(w.process), ghosts = new Set(list.filter(ghost).map((w) => w.title.replace(/ \((?:Not Responding|[^)]*)\)$/, "")));
    list = list.filter((w) => !ghost(w)).map((w) => (!w.hung && w.title && ghosts.has(w.title) ? { ...w, hung: true } : w));
    const now = new Map(list.map((w) => [w.hwnd, w])), out: LifeEvent[] = [];
    const ev = (kind: LifeKind, w: WindowInfo, detail?: string) => out.push({ kind, at, hwnd: w.hwnd, pid: w.pid, process: w.process, title: w.title, ...(detail ? { detail } : {}) });
    if (!this.started) { this.started = true; this.prev = now; return []; }
    const prevPids = new Set([...this.prev.values()].map((w) => w.pid)), nowPids = new Set(list.map((w) => w.pid));
    const appKey = (w: WindowInfo) => (w.exe || w.process).toLowerCase();
    const wer = list.filter((w) => /^werfault$/i.test(w.process) && !this.prev.has(w.hwnd));
    for (const w of list) {
      if (this.prev.has(w.hwnd)) continue;
      if (w.menu) continue;
      if (isDialogWindow(w, list)) { ev('popup-opened', w, w.owner ? `owned by ${w.owner}` : undefined); continue; }
      if (!prevPids.has(w.pid)) {
        const gone = this.exited.get(appKey(w));
        if (gone !== undefined && at - gone < 120_000) ev('restarted', w, `${Math.round((at - gone) / 1000)} s after it closed`); else ev('launched', w);
        this.pending.set(w.hwnd, { title: w.title, seen: at });
      } else ev('new-window', w);
    }
    for (const [h, w] of this.prev) {
      if (now.has(h) || w.menu) continue;
      if (isDialogWindow(w, [...this.prev.values()])) { ev('popup-closed', w); continue; }
      if (list.some((x) => x.pid === w.pid)) { ev('window-closed', w, 'other windows of the app are still open'); continue; }
      const running = this.alive(w.pid);
      const hungAt = this.hungSeen.get(h), crashed = (hungAt !== undefined && at - hungAt < HUNG_CRASH_MS) || wer.some((x) => x.title.toLowerCase().includes(w.process.toLowerCase()) || x.title.toLowerCase().includes(w.title.split(' - ').pop()!.toLowerCase()));
      if (crashed) ev('crashed', w, hungAt !== undefined ? 'it stopped responding, then its process ended' : 'Windows Error Reporting appeared');
      else ev(running ? 'window-closed' : 'closed', w, running ? 'its window closed but the process is still running' : 'the process has exited');
      if (!running) this.exited.set(appKey(w), at);
      this.pending.delete(h); this.hungSeen.delete(h);
    }
    for (const w of list) {
      const p = this.prev.get(w.hwnd); if (!p) continue;
      if (w.hung) this.hungSeen.set(w.hwnd, at);
      if (w.hung && !p.hung) ev('not-responding', w);
      if (!w.hung && p.hung) ev('responding', w);
      const pend = this.pending.get(w.hwnd);
      if (pend && !w.hung && w.title === pend.title && w.title && !w.minimized) { ev('ready', w); this.pending.delete(w.hwnd); }
      else if (pend) pend.title = w.title;
    }
    const fNow = list.find((w) => w.foreground), fPrev = [...this.prev.values()].find((w) => w.foreground);
    if (fNow && fNow.hwnd !== fPrev?.hwnd && this.prev.has(fNow.hwnd) && !fNow.menu) ev('switched', fNow, fPrev ? `from "${fPrev.title}"` : undefined);
    if (fPrev && fNow?.hwnd !== fPrev.hwnd && now.has(fPrev.hwnd) && !fPrev.menu) ev('background', now.get(fPrev.hwnd)!);
    void nowPids;
    this.prev = now;
    this.recent.push(...out); if (this.recent.length > this.keep) this.recent.splice(0, this.recent.length - this.keep);
    return out;
  }
  reset() { this.prev.clear(); this.pending.clear(); this.hungSeen.clear(); this.started = false; this.recent.length = 0; }
}

const VERB: Record<LifeKind, string> = { launched: 'opened', ready: 'finished starting', switched: 'came to the front', background: 'went to the background', 'not-responding': 'is not responding', responding: 'is responding again', closed: 'closed (process exited)', 'window-closed': 'closed a window (the app is still running)', crashed: 'crashed', restarted: 'restarted', 'new-window': 'opened a new window', 'popup-opened': 'showed a popup', 'popup-closed': 'closed its popup' };
export const lifeLine = (e: LifeEvent) => `${e.process} ${VERB[e.kind]}${e.title ? `: "${e.title.slice(0, 70)}"` : ''}${e.detail ? ` (${e.detail})` : ''}`;
