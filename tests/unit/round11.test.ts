import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Drawing, Session, TaskEvent } from '../../src/shared/types';
import { INTERRUPTED, QUIT_REASON, isInterrupted, markInterrupted, progressNotes, resumeNote, wasCutOff } from '../../src/main/agent/progress';
import { parseLine, describe as describeCmd } from '../../src/main/agent/commands';
import { eraseMark, underline } from '../../src/shared/marks';
import { recordingIntent, recordingName, ScreenRecorder, type RecordingSource } from '../../src/main/recorder';
import { dayOf, searchSessions } from '../../src/shared/session-search';
import { encodeSize } from '../../src/main/webm-duration';

const ev = (kind: TaskEvent['kind'], text: string, ok?: boolean, at = 1): TaskEvent => ({ at, kind, text, ...(ok === undefined ? {} : { ok }) });
const sess = (events: TaskEvent[], state: Session['state'] = 'acting', extra: Partial<Session> = {}): Session => ({ id: 'a', title: 't', createdAt: 0, updatedAt: 0, state, events, usage: { input: 0, output: 0, costUsd: 0 }, ...extra });

describe('round 11: progress notes and resume after a crash or quit', () => {
  it('builds notes from the latest task only', () => {
    const s = sess([ev('user', 'old task'), ev('action', 'Open Paint', true), ev('answer', 'Done'), ev('user', 'open notepad and type hello'), ev('action', 'Open Notepad', true), ev('result', 'could not read the field', false), ev('user', 'also save it')]);
    const n = progressNotes(s)!;
    expect(n.goal).toBe('open notepad and type hello');
    expect(n.added).toEqual(['also save it']);
    expect(n.done).toEqual(['Open Notepad']);
    expect(n.problem).toBe('could not read the field');
  });
  it('a later success clears the problem, and repeats are merged', () => {
    const n = progressNotes(sess([ev('user', 'x'), ev('result', 'bad', false), ev('action', 'Click “OK”', true), ev('action', 'Click “OK”', true)]))!;
    expect(n.problem).toBeNull(); expect(n.done).toEqual(['Click “OK”']);
  });
  it('a stop or a final failure ends a task; the next words start a new one', () => {
    expect(progressNotes(sess([ev('user', 'a'), ev('state', 'Stopped'), ev('user', 'b')]))!.goal).toBe('b');
    expect(progressNotes(sess([ev('user', 'a'), ev('error', 'gave up', false), ev('user', 'b')]))!.goal).toBe('b');
  });
  it('no words, no notes', () => { expect(progressNotes(sess([ev('state', 'x')]))).toBeNull(); });
  it('the resume note lists what was done and asks to look first', () => {
    const t = resumeNote({ goal: 'g', added: [], done: ['Open Notepad', 'Type “hi”'], problem: null });
    expect(t).toContain('Already done before the interruption: Open Notepad; Type “hi”.');
    expect(t).toMatch(/Look at the screen first/);
    expect(resumeNote({ goal: 'g', added: [], done: [], problem: 'x' })).toContain('Nothing was done yet. The last problem: x.');
  });
  it('the resume note never contains the word close, so the close gate still needs the person', () => {
    expect(resumeNote({ goal: 'g', added: [], done: ['Open Paint'], problem: null })).not.toMatch(/\bclose/i);
  });
  it('finds sessions cut off by a crash, by a quit, or while paused, and only once', () => {
    expect(wasCutOff(sess([ev('user', 'a')], 'acting'))).toBe(true);
    expect(wasCutOff(sess([ev('user', 'a')], 'confirming'))).toBe(true);
    expect(wasCutOff(sess([ev('user', 'a'), ev('state', 'Paused: you took over')], 'paused'))).toBe(true);
    expect(wasCutOff(sess([ev('user', 'a'), ev('state', QUIT_REASON)], 'stopped'))).toBe(true);
    expect(wasCutOff(sess([ev('user', 'a'), ev('state', 'Stopped')], 'stopped'))).toBe(false);
    expect(wasCutOff(sess([ev('user', 'a'), ev('answer', 'ok')], 'done'))).toBe(false);
    const m = markInterrupted(sess([ev('user', 'a')], 'thinking'), 5);
    expect(m.state).toBe('paused'); expect(m.events.at(-1)).toEqual({ at: 5, kind: 'state', text: INTERRUPTED });
    expect(isInterrupted(m)).toBe(true); expect(wasCutOff(m)).toBe(false);
    expect(isInterrupted({ ...m, events: [...m.events, ev('user', 'new words')] })).toBe(false);
  });
  it('the interrupted marker is not counted as the person\'s words', () => {
    expect(progressNotes(markInterrupted(sess([ev('user', 'a')]), 1))!.added).toEqual([]);
  });
});

describe('round 11: ink and erase annotations', () => {
  it('parses ink on one or more controls, with points and a colour', () => {
    expect(parseLine('underline #4')).toEqual({ op: 'ink', at: [{ el: 4 }] });
    expect(parseLine('ink #4@10,50 #9 red')).toEqual({ op: 'ink', at: [{ el: 4, rel: [10, 50] }, { el: 9 }], color: '#ff3b30' });
    expect(parseLine('ink 10 20 30 40')).toBeNull(); // positions only from Windows, never guessed
  });
  it('parses erase by label, by control, or the last mark', () => {
    expect(parseLine('erase "Save"')).toEqual({ op: 'erase', label: 'Save' });
    expect(parseLine('erase #3')).toEqual({ op: 'erase', el: 3 });
    expect(parseLine('erase last')).toEqual({ op: 'erase', last: true });
    expect(parseLine('erase')).toEqual({ op: 'erase', last: true });
    expect(parseLine('erase everything now')).toBeNull();
  });
  it('describes them for the event log', () => {
    expect(describeCmd({ op: 'erase', label: 'Save' })).toBe('Erase “Save”');
    expect(describeCmd({ op: 'ink', at: [{ el: 2 }] }, () => 'File')).toBe('Draw on “File”');
  });
  const d: Drawing[] = [
    { id: '1', kind: 'box', rect: [0, 0, 1, 1], label: 'Save', el: 'u1' },
    { id: '2', kind: 'circle', rect: [0, 0, 1, 1], label: 'Open', el: 'u2' },
    { id: '3', kind: 'label', at: [0, 0], label: 'save ', el: 'u1' },
  ];
  it('erases the newest mark with that label, case and spaces ignored', () => { expect(eraseMark(d, { label: 'SAVE' }, () => undefined).map((x) => x.id)).toEqual(['1', '2']); });
  it('erases the newest mark on a control', () => { expect(eraseMark(d, { el: 7 }, (n) => (n === 7 ? 'u2' : undefined)).map((x) => x.id)).toEqual(['1', '3']); });
  it('erases the last mark, and leaves all when nothing matches', () => {
    expect(eraseMark(d, { last: true }, () => undefined).map((x) => x.id)).toEqual(['1', '2']);
    expect(eraseMark(d, { label: 'nope' }, () => undefined)).toBe(d);
  });
  it('an underline runs across the control just below it', () => {
    const u = underline([100, 50, 240, 30], [220, 65]);
    expect(u[0][0]).toBe(100); expect(u.at(-1)![0]).toBe(340);
    for (const [, y] of u) expect(y).toBeGreaterThanOrEqual(83); for (const [, y] of u) expect(y).toBeLessThanOrEqual(86);
  });
});

describe('round 11: screen recording', () => {
  it('knows start and stop requests, and leaves other words to the agent', () => {
    for (const t of ['record the screen', 'Record my screen please', 'start recording', 'start screen recording', 'screen recording start']) expect(recordingIntent(t), t).toBe('start');
    for (const t of ['stop recording', 'Stop the recording.', 'stop screen recording', 'end recording']) expect(recordingIntent(t), t).toBe('stop');
    for (const t of ['stop', 'open the recording app', 'record a voice note in the recorder app', 'play the recording']) expect(recordingIntent(t), t).toBeNull();
  });
  it('names files by local time with no characters Windows refuses', () => {
    const n = recordingName(new Date(2026, 11, 31, 9, 5, 3)); expect(n).toBe('SPIDY recording 2026-12-31 09-05-03.webm'); expect(n).not.toMatch(/[:\\/*?"<>|]/);
  });
  it('writes drained chunks and the last bytes to one file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rec-')); const parts = ['AAEC', 'AwQ=']; let stopped = false;
    const src: RecordingSource = { recStart: async () => ({ width: 10, height: 10, mime: 'video/webm;codecs=vp9' }), recDrain: async () => parts.shift() ?? '', recStop: async () => { stopped = true; return 'BQY='; } };
    const r = new ScreenRecorder(src, () => dir);
    const f = await r.start(new Date(2026, 0, 1, 1, 2, 3)); expect(r.active).toBe(true);
    await expect(r.start()).rejects.toThrow(/already running/);
    await (r as unknown as { drain(): Promise<void> }).drain(); await (r as unknown as { drain(): Promise<void> }).drain();
    expect(await r.stop()).toBe(f); expect(stopped).toBe(true); expect(r.active).toBe(false);
    expect([...readFileSync(f)]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(await r.stop()).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
  it('refuses when there is no WebM encoder', async () => {
    const r = new ScreenRecorder({ recStart: async () => ({ width: 0, height: 0, mime: '' }), recDrain: async () => '', recStop: async () => '' }, () => tmpdir());
    await expect(r.start()).rejects.toThrow(/not available/); expect(r.active).toBe(false);
  });
});

describe('round 11: searching past tasks', () => {
  const now = new Date(2026, 11, 31, 12);
  const at = (d: number, m = 11) => new Date(2026, m, d, 10).getTime();
  const list: Session[] = [
    sess([ev('user', 'open Notepad and type hello'), ev('answer', 'Done')], 'done', { id: '1', title: 'open Notepad and type hello', updatedAt: at(31) }),
    sess([ev('user', 'draw a house in Paint')], 'failed', { id: '2', title: 'draw a house in Paint', updatedAt: at(30) }),
    markInterrupted(sess([ev('user', 'search YouTube for Café songs')], 'acting', { id: '3', title: 'search YouTube for Café songs', updatedAt: at(29) }), at(29)),
  ];
  const ids = (q: string) => searchSessions(list, q, now).map((s) => s.id);
  it('empty query keeps all', () => { expect(ids('  ')).toEqual(['1', '2', '3']); });
  it('every word must match title or events, accents ignored', () => { expect(ids('notepad hello')).toEqual(['1']); expect(ids('cafe')).toEqual(['3']); expect(ids('notepad paint')).toEqual([]); });
  it('dates: iso, d/m/y, "30 dec", "dec 29", today, yesterday', () => {
    expect(ids('2026-12-31')).toEqual(['1']); expect(ids('30/12/2026')).toEqual(['2']); expect(ids('30 dec')).toEqual(['2']); expect(ids('dec 29')).toEqual(['3']);
    expect(ids('today')).toEqual(['1']); expect(ids('yesterday')).toEqual(['2']);
  });
  it('states, including interrupted', () => { expect(ids('failed')).toEqual(['2']); expect(ids('interrupted')).toEqual(['3']); expect(ids('done notepad')).toEqual(['1']); });
  it('dayOf rejects other words', () => { expect(dayOf('house', now)).toBeNull(); });
});

describe('round 11: display check before resuming (Skydive REA offset 11459424)', () => {
  const one = [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1.25 }];
  const two = [...one, { id: 2, bounds: { x: 1920, y: 0, width: 1280, height: 1024 }, scaleFactor: 1 }];
  it('signature is order-independent and covers geometry and scale', async () => {
    const { displayLayout } = await import('../../src/main/agent/progress');
    expect(displayLayout(two)).toBe(displayLayout([...two].reverse()));
    expect(displayLayout(one)).not.toBe(displayLayout([{ ...one[0], scaleFactor: 1.5 }]));
  });
  it('blocks resume only when the layout changed', async () => {
    const { displayLayout, resumeBlocked } = await import('../../src/main/agent/progress');
    expect(resumeBlocked({ screens: displayLayout(one) }, displayLayout(one))).toBeNull();
    expect(resumeBlocked({ screens: displayLayout(one) }, displayLayout(two))).toMatch(/screens changed/);
    expect(resumeBlocked({}, displayLayout(two))).toBeNull();
  });
});

describe('GB-40: the recording length is written into the WebM file', () => {
  const el = (id: number[], data: Buffer, sizeLen = 1) => Buffer.concat([Buffer.from(id), encodeSize(data.length, sizeLen), data]);
  // A Chromium-like head: EBML header, Segment of unknown size, Info (TimecodeScale 1 ms, MuxingApp), Tracks, one Cluster.
  const make = (withDur = false) => {
    const scale = el([0x2a, 0xd7, 0xb1], Buffer.from([0x0f, 0x42, 0x40])), app = el([0x4d, 0x80], Buffer.from('Chrome'));
    const dur = withDur ? el([0x44, 0x89], Buffer.alloc(8)) : Buffer.alloc(0);
    const info = el([0x15, 0x49, 0xa9, 0x66], Buffer.concat([scale, app, dur]), 8);
    const tracks = el([0x16, 0x54, 0xae, 0x6b], Buffer.from([1, 2, 3])), cluster = el([0x1f, 0x43, 0xb6, 0x75], Buffer.from('frames'));
    return Buffer.concat([el([0x1a, 0x45, 0xdf, 0xa3], Buffer.from([0x42, 0x86, 0x81, 0x01])), Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), info, tracks, cluster]);
  };
  const durationOf = (b: Buffer) => { const i = b.indexOf(Buffer.from([0x44, 0x89, 0x88])); return i < 0 ? null : b.readDoubleBE(i + 3); };
  it('adds a Duration in TimecodeScale units and keeps the rest byte for byte', async () => {
    const { withDuration } = await import('../../src/main/webm-duration');
    const src = make(), r = withDuration(src, 10_250)!;
    const out = Buffer.concat([r.head, src.subarray(r.replaced)]);
    expect(durationOf(out)).toBe(10_250);
    expect(out.length).toBe(src.length + 11);
    expect(out.subarray(out.length - 19).equals(src.subarray(src.length - 19))).toBe(true); // tracks (8 bytes) and cluster (11) unchanged
  });
  it('replaces an existing Duration instead of adding a second', async () => {
    const { withDuration } = await import('../../src/main/webm-duration');
    const src = make(true), r = withDuration(src, 5000)!, out = Buffer.concat([r.head, src.subarray(r.replaced)]);
    expect(durationOf(out)).toBe(5000); expect(out.length).toBe(src.length);
  });
  it('leaves files it cannot read alone', async () => {
    const { withDuration } = await import('../../src/main/webm-duration');
    expect(withDuration(Buffer.from('not a webm file at all'), 1000)).toBeNull();
  });
  it('rewrites a real file on disk', async () => {
    const { setWebmDuration } = await import('../../src/main/webm-duration');
    const { writeFileSync: w, readFileSync: r, mkdtempSync: m } = await import('node:fs');
    const f = join(m(join(tmpdir(), 'webm-')), 'a.webm'); w(f, make());
    expect(await setWebmDuration(f, 1234)).toBe(true); expect(durationOf(r(f))).toBe(1234);
  });
});

describe('screen recording limit (Deep Audit Phase 3)', () => {
  it('stops by itself at 30 minutes, drains every 2 s, and says why', async () => {
    const { vi } = await import('vitest'); const { MAX_RECORDING_MS, DRAIN_MS } = await import('../../src/main/recorder');
    expect(MAX_RECORDING_MS).toBe(30 * 60_000); expect(DRAIN_MS).toBe(2_000);
    vi.useFakeTimers();
    try {
      const dir = mkdtempSync(join(tmpdir(), 'rec-cap-')); let drains = 0, stopped = 0; const why: string[] = [];
      const src: RecordingSource = { recStart: async () => ({ width: 1920, height: 1080, mime: 'video/webm;codecs=vp9' }), recDrain: async () => { drains++; return ''; }, recStop: async () => { stopped++; return ''; } };
      const r = new ScreenRecorder(src, () => dir, (_f, w) => why.push(w)); await r.start(new Date(2027, 0, 1, 12, 0, 0));
      await vi.advanceTimersByTimeAsync(MAX_RECORDING_MS - 1); expect(r.active).toBe(true); expect(drains).toBeGreaterThanOrEqual(899);
      await vi.advanceTimersByTimeAsync(2); await vi.runOnlyPendingTimersAsync();
      expect(r.active).toBe(false); expect(stopped).toBe(1); expect(why).toEqual(['it reached 30 minutes']);
      rmSync(dir, { recursive: true, force: true });
    } finally { vi.useRealTimers(); }
  });
});
