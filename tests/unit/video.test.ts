import { describe, expect, test } from 'vitest';
import { actionChange, AdaptiveSampler, buildSegment, caption, changeFact, fitEdge, imageTokens, pickFrames, PRIOR_INTRO, segmentMessages, turnVideo, verticalShift, type LookMeta, type VideoSourceFrame } from '../../src/main/agent/video';

// A 96×54 signature where the first `share` of the pixels have value v (the rest 0): two frames differ by |share1 - share2|.
const sig = (share: number, v = 200) => Array.from({ length: 96 * 54 }, (_, i) => (i < share * 96 * 54 ? v : 0));
const fr = (seq: number, at: number, share: number, extra: Partial<VideoSourceFrame> = {}): VideoSourceFrame => ({ seq, at, jpeg: `J${seq}`, width: 1024, height: 576, signature: sig(share), title: `W${seq}`, ...extra });
const NOW = 100_000;

describe('pickFrames', () => {
  test('skips unchanged frames, keeping the newest of a still run', () => {
    const f = [fr(1, NOW - 5000, 0), fr(2, NOW - 4000, 0.005), fr(3, NOW - 3000, 0.3), fr(4, NOW - 2000, 0.301)];
    const p = pickFrames(f, { now: NOW, maxFrames: 6 });
    expect(p.frames.map((x) => x.seq)).toEqual([2, 4]); expect(p.skipped.unchanged).toBe(2);
  });
  test('drops old frames and frames without a picture; keeps time order even when given out of order', () => {
    const f = [fr(3, NOW - 1000, 0.6), fr(1, NOW - 60_000, 0), fr(2, NOW - 3000, 0.2, { jpeg: null }), fr(4, NOW - 2000, 0.3)];
    const p = pickFrames(f, { now: NOW });
    expect(p.frames.map((x) => x.seq)).toEqual([4, 3]); expect(p.skipped).toMatchObject({ old: 1, noPicture: 1 });
  });
  test('over maxFrames: newest and oldest stay, the middle frame that changed least goes', () => {
    const f = [fr(1, NOW - 5000, 0), fr(2, NOW - 4000, 0.5), fr(3, NOW - 3000, 0.55), fr(4, NOW - 2000, 0.9)];
    const p = pickFrames(f, { now: NOW, maxFrames: 3 });
    expect(p.frames.map((x) => x.seq)).toEqual([1, 2, 4]); expect(p.skipped.overLimit).toBe(1);
    expect(pickFrames(f, { now: NOW, maxFrames: 1 }).frames.map((x) => x.seq)).toEqual([4]);
  });
});

describe('buildSegment', () => {
  const scale = async (_j: string, edge: number) => ({ jpeg: `S${edge}`, ...fitEdge(1024, 576, edge) });
  test('downsizes, captions in order with t-Xs, counts tokens', async () => {
    const s = (await buildSegment([fr(1, NOW - 2400, 0, { phase: 'before', action: 'Open notepad' }), fr(2, NOW - 1200, 0.4, { phase: 'after', action: 'Open notepad' }), fr(3, NOW - 100, 0.8)], { now: NOW, longEdge: 768, facts: false }, scale))!;
    expect(s.frames.map((f) => f.caption)).toEqual([
      '[t-2.4s] frame 1/3 · window "W1" · before "Open notepad"',
      '[t-1.2s] frame 2/3 · window "W2" · after "Open notepad" · 40% of the screen changed since frame 1',
      '[t-0.1s] frame 3/3 · window "W3" · 40% of the screen changed since frame 2',
    ]);
    expect(s.frames.every((f) => f.width === 768 && f.height === 432 && f.image.base64 === 'S768' && f.image.width === 768)).toBe(true);
    expect(s.tokens).toBe(3 * imageTokens(768, 432)); expect(s.spanMs).toBe(2300);
  });
  test('token budget drops from the old side and always keeps the newest frame', async () => {
    const f = [fr(1, NOW - 3000, 0), fr(2, NOW - 2000, 0.3), fr(3, NOW - 1000, 0.6), fr(4, NOW - 10, 0.9)];
    const s = (await buildSegment(f, { now: NOW, maxFrames: 4, longEdge: 768, tokenBudget: 2 * imageTokens(768, 432) }, scale))!;
    expect(s.frames.map((x) => x.seq)).toEqual([1, 4]); expect(s.skipped.overBudget).toBe(2);
    const one = (await buildSegment(f, { now: NOW, maxFrames: 4, longEdge: 768, tokenBudget: 10 }, scale))!;
    expect(one.frames.map((x) => x.seq)).toEqual([4]);
  });
  test('no scaler: frames go as they are; nothing with a picture gives null', async () => {
    const s = (await buildSegment([fr(1, NOW - 10, 0)], { now: NOW }))!; expect(s.frames[0]).toMatchObject({ width: 1024, height: 576, caption: '[t-0.0s] frame 1/1 · window "W1"' });
    expect(await buildSegment([fr(1, NOW, 0, { jpeg: null })], { now: NOW })).toBeNull();
  });
});

describe('segmentMessages', () => {
  test('interleaved: one message per frame with its caption, question last; single: one message, all images in order', async () => {
    const s = (await buildSegment([fr(1, NOW - 2000, 0), fr(2, NOW - 1000, 0.5)], { now: NOW, facts: false }))!;
    const m = segmentMessages(s, 'What changed?');
    expect(m).toHaveLength(3); expect(m[0].text).toMatch(/oldest first[\s\S]*\[t-2\.0s\] frame 1\/2/); expect(m[1].text).toMatch(/^\[t-1\.0s\] frame 2\/2/);
    expect(m.slice(0, 2).map((x) => (x.role === 'user' ? x.images?.[0].base64 : ''))).toEqual(['J1', 'J2']); expect(m[2].text).toBe('What changed?');
    const one = segmentMessages(s, 'Q', 'single', [{ mediaType: 'image/jpeg', base64: 'NOW' }]);
    expect(one).toHaveLength(1); expect(one[0].role === 'user' && one[0].images!.map((i) => i.base64)).toEqual(['J1', 'J2', 'NOW']); expect(one[0].text).toMatch(/Picture 1: \[t-2\.0s\][\s\S]*Picture 2: \[t-1\.0s\][\s\S]*Q$/);
  });
  test('caption is stable for a single change frame', () => { expect(caption(fr(5, NOW - 999, 0), 1, 1, NOW, 0)).toBe('[t-1.0s] frame 1/1 · window "W5"'); });
});

describe('AdaptiveSampler', () => {
  test('never faster than 2 per second, follows measured latency with headroom, reports Hz', () => {
    const a = new AdaptiveSampler(); expect(a.intervalMs).toBe(500); expect(a.hz()).toBe(2);
    a.record(1000); expect(a.intervalMs).toBe(1150); expect(a.hz(1)).toBe(0.87);
    a.record(2000); expect(a.latencyMs).toBeCloseTo(1300); expect(a.intervalMs).toBe(1495);
    a.record(-1); a.record(NaN); expect(a.samples).toBe(2);
    const capped = new AdaptiveSampler({ maxIntervalMs: 3000 }); capped.record(60_000); expect(capped.intervalMs).toBe(3000);
  });
});

describe('change facts measured locally', () => {
  // A page of horizontal stripes (row y has value 40 + (y * 37) % 200); `off` shifts the page up by that many rows.
  const page = (off: number) => Array.from({ length: 96 * 54 }, (_, i) => { const y = Math.floor(i / 96) + off; return 40 + ((y * 37) % 200); });
  test('verticalShift finds a scroll and its direction; none on identical or unrelated content', () => {
    expect(verticalShift(page(0), page(12))).toMatchObject({ rows: 12 });
    expect(verticalShift(page(12), page(0))).toMatchObject({ rows: -12 });
    expect(verticalShift(page(5), page(5))).toBeNull();
    expect(verticalShift(page(0), Array(96 * 54).fill(0))).toBeNull();
    expect(verticalShift([1, 2], [1, 2])).toBeNull();
  });
  test('app switched, window moved, resized, scrolled, changed', () => {
    const a = fr(1, NOW - 2000, 0, { hwnd: 1, title: 'Notepad', rect: [60, 50, 420, 270] });
    expect(changeFact(a, { ...a, seq: 2, hwnd: 2, title: 'Chrome' })).toBe('app in front changed from "Notepad" to "Chrome"');
    expect(changeFact(a, { ...a, seq: 2, title: 'notes.txt - Notepad' })).toBe('title of the window in front changed to "notes.txt - Notepad"');
    expect(changeFact(a, { ...a, seq: 2, rect: [520, 230, 420, 270] })).toBe('window "Notepad" moved 460 px right and 180 px down, by (+460, +180) px');
    expect(changeFact(a, { ...a, seq: 2, rect: [60, 50, 800, 500] })).toBe('window "Notepad" resized from 420x270 to 800x500 px');
    const p0 = { ...a, rect: undefined, signature: page(0) }, p1 = { ...p0, seq: 2, signature: page(10) };
    expect(changeFact(p0, p1)).toBe('content in "Notepad" scrolled down about 19% of the screen');
    expect(changeFact(p0, { ...p0, seq: 2, signature: Array(96 * 54).fill(0) })).toBe('content in "Notepad" changed');
    expect(changeFact(p0, { ...p0, seq: 2 })).toBeNull();
    // titles only (no hwnd): a different title means a different app in front
    expect(changeFact(fr(1, 0, 0, { title: 'A' }), fr(2, 0, 0, { title: 'B' }))).toMatch(/app in front changed/);
  });
  test('captions carry the measured fact', async () => {
    const s = (await buildSegment([fr(1, NOW - 2000, 0, { hwnd: 1, title: 'Notepad', rect: [60, 50, 420, 270] }), fr(2, NOW - 1000, 0.5, { hwnd: 1, title: 'Notepad', rect: [520, 230, 420, 270] })], { now: NOW }))!;
    expect(s.frames[1].caption).toMatch(/measured: window "Notepad" moved 460 px right and 180 px down, by \(\+460, \+180\) px$/);
    const q = segmentMessages(s, 'What changed?').at(-1)!;
    expect(q.text).toBe('Changes measured on this computer between the frames, oldest first:\n- frame 1 -> 2 (t-1.0s): window "Notepad" moved 460 px right and 180 px down, by (+460, +180) px\n\nWhat changed?');
  });
});

describe('turnVideo: the pictures of one planning turn (SCR-02 in the running agent)', () => {
  const scale = async (_j: string, edge: number) => ({ jpeg: `S${edge}`, ...fitEdge(1024, 576, edge) });
  const look = (seq: number, at: number, share: number, extra: Partial<LookMeta> = {}): LookMeta => ({ seq, at, signature: sig(share), title: 'W', hwnd: 1, ...extra });
  const cur = (share: number, extra: Partial<VideoSourceFrame> = {}) => fr(100, NOW - 50, share, { jpeg: 'NOW', title: 'W', hwnd: 1, ...extra });
  const imgs = (m: { images?: { base64: string }[] }[]) => m.flatMap((x) => (x.images ?? []).map((i) => i.base64));
  test('first turn: nothing to compare with, the current frame alone', async () => {
    expect(await turnVideo({ ring: [fr(1, NOW - 900, 0.5)], current: cur(0.5), previous: null, now: NOW }, scale)).toMatchObject({ changed: false, prior: [], lead: '', frames: 1 });
  });
  test('no change since the previous turn (screen, window and every kept frame alike): the current frame alone, no duplicates', async () => {
    const ring = [fr(1, NOW - 3000, 0.3, { title: 'W', hwnd: 1 }), fr(2, NOW - 1000, 0.305, { title: 'W', hwnd: 1 })];
    const v = (await turnVideo({ ring, current: cur(0.3), previous: look(1, NOW - 3000, 0.3), now: NOW }, scale))!;
    expect(v).toMatchObject({ changed: false, prior: [], lead: '', frames: 1, segment: null });
  });
  test('a change → an ordered segment: the previous turn\'s frame, the changes since, the current frame last and unscaled', async () => {
    const ring = [fr(1, NOW - 4000, 0, { title: 'W', hwnd: 1 }), fr(2, NOW - 3000, 0.1, { title: 'W', hwnd: 1 }), fr(3, NOW - 1500, 0.6, { title: 'Chrome', hwnd: 2 })];
    const v = (await turnVideo({ ring, current: cur(0.9, { title: 'Chrome', hwnd: 2 }), previous: look(2, NOW - 3000, 0.1), now: NOW }, scale))!;
    expect(v.changed).toBe(true); expect(v.frames).toBe(3);
    expect(v.segment!.frames.map((f) => f.seq)).toEqual([2, 3, 100]); // frame 1 is from before the previous turn: left out
    expect(v.prior).toHaveLength(2); expect(imgs(v.prior as never)).toEqual(['S768', 'S768']);
    expect(v.segment!.frames.at(-1)!.image.base64).toBe('NOW'); // the frame planned on goes as captured, with its marks
    expect((v.prior[0] as { text: string }).text.startsWith(PRIOR_INTRO)).toBe(true);
    expect((v.prior[0] as { text: string }).text).toMatch(/\[t-3\.0s\] frame 1\/3/); expect((v.prior[1] as { text: string }).text).toMatch(/^\[t-1\.5s\] frame 2\/3/);
    expect(v.lead).toMatch(/^The picture in this message is frame 3\/3: the screen now, after the 2 earlier frames above\. Act only on this one\./);
    expect(v.lead).toMatch(/- frame 1 -> 2 \(t-1\.5s\): app in front changed from "W" to "Chrome"\n- frame 2 -> 3 \(t-0\.1s\): content in "Chrome" changed$/);
    expect(v.overall).toBe('app in front changed from "W" to "Chrome"');
  });
  test('order is kept even when the ring is handed over out of order; frames newer than the current one are left out', async () => {
    const ring = [fr(3, NOW - 1000, 0.6), fr(9, NOW + 500, 0.95), fr(2, NOW - 2000, 0.1), fr(1, NOW - 3000, 0)];
    const v = (await turnVideo({ ring, current: cur(0.9, { title: 'W3', hwnd: undefined }), previous: look(1, NOW - 3000, 0, { title: 'W1', hwnd: undefined }), now: NOW }, scale))!;
    expect(v.segment!.frames.map((f) => f.seq)).toEqual([1, 3, 100]); // newest and oldest stay; 9 came after the current frame
    expect(v.segment!.frames.map((f) => f.at)).toEqual([...v.segment!.frames.map((f) => f.at)].sort((a, b) => a - b));
  });
  test('a transient change (a menu opened and closed again) still counts, so the turn sees it', async () => {
    const ring = [fr(1, NOW - 3000, 0.3, { title: 'W', hwnd: 1 }), fr(2, NOW - 2000, 0.7, { title: 'W', hwnd: 1 }), fr(3, NOW - 1000, 0.3, { title: 'W', hwnd: 1 })];
    const v = (await turnVideo({ ring, current: cur(0.3), previous: look(1, NOW - 3000, 0.3), now: NOW }, scale))!;
    expect(v.changed).toBe(true); expect(v.segment!.frames.map((f) => f.seq)).toEqual([1, 2, 100]);
  });
  test('changed, but no earlier picture is left (none had one): the current frame alone, with the measured change as text', async () => {
    const v = (await turnVideo({ ring: [fr(1, NOW - 3000, 0, { jpeg: null })], current: cur(0.8, { title: 'Chrome', hwnd: 2 }), previous: look(1, NOW - 2000, 0), now: NOW }))!;
    expect(v).toMatchObject({ changed: true, prior: [], frames: 1 }); expect(v.lead).toBe('Since your previous look (t-2.0s): app in front changed from "W" to "Chrome".');
  });
  test('Fastest: at most 2 frames, earlier ones at 512 px', async () => {
    const ring = [fr(1, NOW - 4000, 0), fr(2, NOW - 3000, 0.4), fr(3, NOW - 1500, 0.6)];
    const v = (await turnVideo({ ring, current: cur(0.9), previous: look(1, NOW - 4000, 0), now: NOW, speed: 'fastest' }, scale))!;
    expect(v.frames).toBe(2); expect(v.segment!.frames.map((f) => f.seq)).toEqual([1, 100]); expect(imgs(v.prior as never)).toEqual(['S512']);
  });
  test('abort: before building, and while a frame is being downsized → null, nothing to send', async () => {
    const ring = [fr(1, NOW - 4000, 0), fr(2, NOW - 3000, 0.4)], c = new AbortController(); c.abort();
    expect(await turnVideo({ ring, current: cur(0.9), previous: look(1, NOW - 4000, 0), now: NOW, signal: c.signal }, scale)).toBeNull();
    const d = new AbortController(); let calls = 0;
    const slow = async (j: string, e: number) => { calls++; d.abort(); return scale(j, e); };
    expect(await turnVideo({ ring, current: cur(0.9), previous: look(1, NOW - 4000, 0), now: NOW, signal: d.signal }, slow)).toBeNull(); expect(calls).toBe(1);
  });
  test('no scaler: earlier frames go at their captured size, so the token budget sends fewer of them', async () => {
    const ring = [fr(1, NOW - 3000, 0), fr(2, NOW - 2000, 0.4), fr(3, NOW - 1000, 0.7)];
    const v = (await turnVideo({ ring, current: cur(0.95), previous: look(1, NOW - 3000, 0), now: NOW }))!;
    expect(v.frames).toBe(2); expect(v.segment!.tokens).toBeLessThanOrEqual(1600); expect(v.segment!.frames.map((f) => f.seq)).toEqual([1, 100]);
  });
  test('actionChange: the measured change between an action\'s before and after frames', () => {
    const b = fr(1, NOW - 1000, 0, { hwnd: 1, title: 'Notepad', rect: [60, 50, 420, 270] });
    expect(actionChange(b, { ...b, seq: 2, rect: [520, 230, 420, 270] })).toBe('window "Notepad" moved 460 px right and 180 px down, by (+460, +180) px');
    expect(actionChange(b, { ...b, seq: 2 })).toBe('nothing on the screen changed');
    expect(actionChange(b, null)).toBeNull(); expect(actionChange(null, b)).toBeNull();
  });
});
