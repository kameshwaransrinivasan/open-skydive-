import { expect, test } from 'vitest';
import { neighbourLines, neighbours, VisualObserver, type ObserverSource } from '../../src/main/agent/observer';
import type { Rect, UiElement, WindowInfo } from '../../src/shared/types';

const N = 96 * 54;
const screen = (v: number) => new Array<number>(N).fill(v);
const win = (hwnd: number, title: string): WindowInfo => ({ hwnd, title, process: 'chrome', pid: 1, rect: [0, 0, 1920, 1080], foreground: true, minimized: false } as WindowInfo);

/** A fake screen: `sig` is what the stream shows, `title` the window in front. Counts the reads made. */
function fake(o: { uia?: boolean; mask?: boolean } = {}) {
  const s = {
    sig: screen(10), title: 'New Tab - Google Chrome', secure: [] as Rect[], peeks: 0, stills: 0, snaps: 0, lastSecure: undefined as Rect[] | null | undefined,
    src: null as unknown as ObserverSource,
  };
  s.src = {
    peek: async () => { s.peeks++; return s.sig; },
    windows: async () => [win(7, s.title)],
    ...(o.uia ? { snapshot: async () => { s.snaps++; return { elements: [{ id: '1.0', role: 'Hyperlink', name: s.title, rect: [0, 0, 10, 10], enabled: true } as UiElement], secure: s.secure }; } } : {}),
    ...(o.mask ? { knownMask: () => ({ hwnd: 7, secure: [[1, 2, 3, 4]] as Rect[], signature: screen(10) }) } : {}),
    still: async (secure) => { s.stills++; s.lastSecure = secure; return { jpeg: secure ? 'JPEG' : null, width: 1024, height: 576, at: 0, signature: s.sig }; },
  };
  return s;
}

test('keeps a frame only after the screen changes and then stops changing', async () => {
  let now = 1000; const f = fake({ uia: true }), o = new VisualObserver(f.src, { manual: true, now: () => now });
  await o.tick(); expect(f.peeks).toBe(0); // idle: off
  o.setMode('acting');
  for (let i = 0; i < 3; i++) { now += 250; await o.tick(); }
  expect(o.list()).toHaveLength(1); // the first view, once calm
  f.sig = screen(200); f.title = 'YouTube - Google Chrome'; now += 250; await o.tick(); // changing
  expect(o.list()).toHaveLength(1);
  for (let i = 0; i < 2; i++) { now += 250; await o.tick(); } // calm for two checks
  const l = o.list(); expect(l).toHaveLength(2);
  expect(l[1]).toMatchObject({ phase: 'change', title: 'YouTube - Google Chrome', jpeg: 'JPEG', width: 1024 });
  expect(l[1].diff).toBeGreaterThan(0.9); expect(l[1].seq).toBeGreaterThan(l[0].seq); expect(l[1].uia?.added).toEqual(['Hyperlink "YouTube - Google Chrome"']);
  for (let i = 0; i < 5; i++) { now += 250; await o.tick(); }
  expect(o.list()).toHaveLength(2); // a still screen adds nothing
});

test('before and after frames per action, and the timeline reads in order with timestamps', async () => {
  let now = 50_000; const f = fake({ mask: true }), o = new VisualObserver(f.src, { manual: true, now: () => now });
  await o.beginAction('a1', 'Open chrome'); expect(o.state).toBe('acting');
  expect(f.lastSecure).toEqual([[1, 2, 3, 4]]); // the orchestrator's last mask fits this unchanged screen
  f.sig = screen(120); f.title = 'YouTube - Google Chrome'; now += 1200;
  await o.endAction('a1'); expect(o.state).toBe('waiting');
  expect(f.lastSecure).toBeNull(); // the screen changed and no fresh read exists: no picture
  const { before, after } = o.around('a1');
  expect(before).toMatchObject({ phase: 'before', actionId: 'a1', jpeg: 'JPEG', title: 'New Tab - Google Chrome' });
  expect(after).toMatchObject({ phase: 'after', actionId: 'a1', jpeg: null, title: 'YouTube - Google Chrome' });
  expect(o.latestStill()?.seq).toBe(before!.seq);
  now += 800; const t = o.timeline(5);
  expect(t[0]).toMatch(/^\[-2\.0s\] before "Open chrome": "New Tab - Google Chrome"$/);
  expect(t.some((x) => /^\[-0\.8s\] title changed to "YouTube - Google Chrome"$/.test(x))).toBe(true);
  expect(t.at(-1)).toMatch(/^\[-0\.8s\] after "Open chrome": "YouTube - Google Chrome", 100% of the screen differs$/);
  expect(o.changedSince(before!.seq)).toMatchObject({ changed: true }); expect(o.changedSince(after!.seq).changed).toBe(false);
  expect(o.changedSince(9999).diff).toBe(1);
});

test('never asks for a picture without knowing where the password fields are', async () => {
  const f = fake(), o = new VisualObserver(f.src, { manual: true });
  await o.beginAction('x'); expect(f.lastSecure).toBeNull(); expect(o.latestStill()).toBeNull();
  const g = fake({ uia: true }); g.secure = [[5, 5, 100, 20]]; const p = new VisualObserver(g.src, { manual: true });
  await p.beginAction('y'); await p.endAction('y'); expect(g.lastSecure).toEqual([[5, 5, 100, 20]]);
});

test('ring buffer: at most 24 frames and 60 seconds', async () => {
  let now = 0; const f = fake(), o = new VisualObserver(f.src, { manual: true, now: () => now });
  for (let i = 0; i < 30; i++) { now += 1000; await o.beginAction(`a${i}`); }
  expect(o.list()).toHaveLength(24); expect(o.list()[0].actionId).toBe('a6');
  now += 61_000; expect(o.list()).toHaveLength(0); expect(o.timeline()).toEqual([]);
});

test('a stream that is not running is skipped quietly', async () => {
  const f = fake(); f.src.peek = async () => { throw new Error('Screen capture is not running.'); };
  f.src.still = async () => { throw new Error('Screen capture is not running.'); };
  const o = new VisualObserver(f.src, { manual: true }); o.setMode('acting');
  await o.tick(); await o.beginAction('z'); expect(o.list()).toEqual([]); o.dispose(); expect(o.state).toBe('idle');
});

const el = (name: string, rect: Rect, role = 'MenuItem'): UiElement => ({ id: `g.${name}`, role, name, rect, enabled: true });
test('neighbours: same row left and right, same column above and below, nearest first', () => {
  const els = [
    el('Window', [0, 0, 1000, 800], 'Group'), // container: never a neighbour
    el('File', [10, 5, 40, 20]), el('Edit', [55, 5, 40, 20]), el('View', [100, 5, 40, 20]), el('Help', [300, 5, 40, 20]),
    el('New', [10, 30, 80, 20]), el('Open', [10, 55, 80, 20]),
    el('File text', [12, 7, 30, 16], 'Text'), // inside File: not a neighbour
  ];
  const n = neighbours(els, 2)!; // Edit
  expect(n.left.map((x) => x.e.name)).toEqual(['File']); expect(n.right.map((x) => x.e.name)).toEqual(['View', 'Help']);
  expect(n.right[0].gap).toBe(5);
  const f = neighbours(els, 'g.File')!;
  expect(f.left).toEqual([]); expect(f.below.map((x) => x.e.name)).toEqual(['New', 'Open']); expect(f.above).toEqual([]);
  expect(neighbours(els, 5)!.above.map((x) => x.e.name)).toEqual(['File', 'Edit']); // both touch New's top edge; File is lined up best
  expect(neighbours(els, 99)).toBeNull(); expect(neighbours(els, 'nope')).toBeNull();
  expect(neighbourLines(els, n)[0]).toBe('left of #2 MenuItem "Edit": #1 MenuItem "File" (5 px)');
  expect(neighbourLines([el('Alone', [0, 0, 10, 10])], neighbours([el('Alone', [0, 0, 10, 10])], 0)!)[0]).toMatch(/^nothing is next to #0/);
});
