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

test('memoryBytes counts what the frame ring really holds, and drops with the frames', async () => {
  let now = 1_000_000; const f = fake({ uia: true }); const big = 'J'.repeat(150_000);
  f.src.still = async () => ({ jpeg: big, width: 1024, height: 576, at: now, signature: f.sig });
  const o = new VisualObserver(f.src, { manual: true, now: () => now });
  for (let i = 0; i < 30; i++) { now += 500; await o.beginAction(`a${i}`); }
  const m = o.memoryBytes(); expect(m.frames).toBe(24);
  expect(m.bytes).toBeGreaterThanOrEqual(24 * (150_000 + N)); expect(m.bytes).toBeLessThan(24 * (150_000 + N + 1024));
  now += 61_000; o.list(); expect(o.memoryBytes()).toEqual({ frames: 0, bytes: 0 });
});

test('every kept frame carries the time it was seen, and the timeline says how long ago', async () => {
  let now = 5_000_000; const f = fake(); f.src.still = async () => ({ jpeg: 'JPEG', width: 1024, height: 576, at: now, signature: f.sig });
  const o = new VisualObserver(f.src, { manual: true, now: () => now }); f.src.knownMask = () => ({ hwnd: 7, secure: [], signature: f.sig });
  await o.beginAction('a', 'Open chrome'); now += 1200; await o.endAction('a');
  const { before, after } = o.around('a'); expect(before!.at).toBe(5_000_000); expect(after!.at).toBe(5_001_200);
  now += 800; expect(o.timeline()).toEqual(['[-2.0s] before "Open chrome": "New Tab - Google Chrome"', '[-0.8s] after "Open chrome": "New Tab - Google Chrome", 0% of the screen differs']);
});

test('shiftDrawing: boxes take the element\'s new rectangle; every other kind moves by the same offset', async () => {
  const { shiftDrawing } = await import('../../src/main/agent/desktop');
  const m = { dx: 30, dy: -10, rect: [130, 90, 50, 20] as Rect };
  expect(shiftDrawing({ id: 'b', kind: 'box', rect: [100, 100, 40, 20], el: 'x' }, m)).toMatchObject({ rect: [130, 90, 50, 20] });
  expect(shiftDrawing({ id: 'a', kind: 'arrow', from: [0, 0], to: [100, 100] }, m)).toMatchObject({ from: [30, -10], to: [130, 90] });
  expect(shiftDrawing({ id: 'p', kind: 'pointer', at: [5, 5] }, m)).toMatchObject({ at: [35, -5] });
  expect(shiftDrawing({ id: 'l', kind: 'line', points: [[0, 0], [1, 1]] }, m)).toMatchObject({ points: [[30, -10], [31, -9]] });
});

test('recentChanged: the newest frames, oldest first, with strictly increasing seq and time, and their age', async () => {
  let now = 10_000; const f = fake({ uia: true }), o = new VisualObserver(f.src, { manual: true, now: () => now });
  o.setMode('acting');
  for (const v of [10, 90, 170, 250]) { f.sig = screen(v); f.title = `Page ${v}`; for (let i = 0; i < 3; i++) { now += 250; await o.tick(); } }
  const r = o.recentChanged(3); expect(r.map((x) => x.title)).toEqual(['Page 90', 'Page 170', 'Page 250']);
  for (let i = 1; i < r.length; i++) { expect(r[i].seq).toBeGreaterThan(r[i - 1].seq); expect(r[i].at).toBeGreaterThanOrEqual(r[i - 1].at); }
  expect(r.at(-1)!.ageMs).toBe(now - r.at(-1)!.at);
  expect(o.recentChanged(10, { sinceSeq: r[1].seq }).map((x) => x.title)).toEqual(['Page 250']);
  expect(o.list().length).toBe(4);
});

test('frames kept by a timer tick and by an action at the same moment are kept one at a time, in order', async () => {
  let now = 1000; const f = fake(), o = new VisualObserver(f.src, { manual: true, now: () => now });
  let release!: () => void; const gate = new Promise<void>((r) => (release = r)); let first = true;
  const still = f.src.still; f.src.still = async (s) => { if (first) { first = false; await gate; } now += 5; return { ...(await still(s)), at: now }; };
  const a = o.beginAction('a', 'Click'), b = o.endAction('a'); release(); await Promise.all([a, b]);
  const l = o.list(); expect(l.map((x) => x.phase)).toEqual(['before', 'after']); expect(l[1].at).toBeGreaterThanOrEqual(l[0].at);
});

test('stats: measured checks, peeks and kept frames since sampling started', async () => {
  let now = 0; const f = fake(), o = new VisualObserver(f.src, { manual: true, now: () => now });
  o.setMode('acting'); for (let i = 0; i < 8; i++) { now += 250; await o.tick(); }
  const s = o.stats(); expect(s).toMatchObject({ mode: 'acting', ticks: 8, peeks: 8, peekHz: 4, kept: 1, frames: 1 }); expect(s.bytes).toBeGreaterThan(0);
});

test('SCR-02: frames carry the window rectangle and the seq counter; a reset drops a frame still being kept and leaves the observer idle', async () => {
  let now = 1000; const f = fake({ mask: true }), o = new VisualObserver(f.src, { manual: true, now: () => now });
  expect(o.lastSeq()).toBe(0);
  await o.beginAction('a1', 'Click'); expect(o.lastSeq()).toBe(1); expect(o.list()[0].rect).toEqual([0, 0, 1920, 1080]);
  // The still is slow; Stop resets the ring while the after-frame is being taken: it must not appear afterwards.
  let release: () => void = () => {}; const slow = f.src.still; f.src.still = (s) => new Promise((ok) => { release = () => ok(slow(s)); });
  const ending = o.endAction('a1'); await new Promise((r) => setTimeout(r, 5)); o.setMode('idle'); o.reset(); release(); await ending;
  expect(o.list()).toHaveLength(0); expect(o.around('a1')).toEqual({ before: null, after: null }); expect(o.state).toBe('idle');
  f.src.still = slow; now += 100; await o.beginAction('a2'); expect(o.list()).toHaveLength(1); expect(o.lastSeq()).toBe(2);
});
