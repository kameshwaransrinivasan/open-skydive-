import { EventEmitter } from 'node:events';
import { describe, expect, test } from 'vitest';
import { canonicalShortcut, DEFAULT_STT_ROOT, DEFAULT_VOICE_SHORTCUT, SpidyStt, STT_ROOTS, sttPython, voiceShortcutProblem, voiceToggleAction, type JsonlLike, type SttEvent } from '../../src/main/spidy/voice';

/** A fake sidecar: records commands, answers like spidy_stt_service.py would, and can crash on demand. */
class FakeProc extends EventEmitter implements JsonlLike {
  alive = false; lastLog = ''; sent: Record<string, unknown>[] = []; starts = 0;
  constructor(private script: (cmd: Record<string, unknown>, p: FakeProc) => void = () => {}) { super(); }
  start() { if (this.alive) return; this.alive = true; this.starts++; queueMicrotask(() => this.ev({ type: 'ready', loadMs: 4000, threads: 4, model: 'm', rssMb: 980, mode: 'chunked-rolling-window', config: {} })); }
  send(cmd: Record<string, unknown>) { if (!this.alive) throw new Error('not running'); this.sent.push(cmd); queueMicrotask(() => this.script(cmd, this)); }
  async stop() { this.alive = false; }
  crash(code = 1) { this.alive = false; this.emit('exit', code); }
  ev(e: Record<string, unknown>) { this.emit('event', { t: 1, ...e }); }
  wait<T = any>(test: (e: any) => boolean, ms: number): Promise<T> {
    return new Promise((ok, no) => { const f = (e: any) => { if (test(e)) { clearTimeout(t); this.off('event', f); ok(e); } }; const t = setTimeout(() => { this.off('event', f); no(new Error('timeout')); }, ms); this.on('event', f); });
  }
}
const mic = (cmd: Record<string, unknown>, p: FakeProc) => {
  if (cmd.op === 'start') p.ev({ type: 'listening', device: 'Microphone Array (Realtek(R) Audio)', index: 29, rate: 48000 });
  if (cmd.op === 'stop') p.ev({ type: 'stopped' });
  if (cmd.op === 'devices') p.ev({ type: 'devices', list: [{ index: 29, name: 'Microphone Array (Realtek(R) Audio)', api: 'Windows WASAPI' }] });
};

/** Answers the newer ops like spidy_stt_service.py: mode, pause/resume, health, cancel of a file/decode in flight. */
const full = (cmd: Record<string, unknown>, p: FakeProc & { busy?: { op: string; path: unknown } | null }) => {
  if (cmd.op === 'start') p.ev({ type: 'listening', device: 'Microphone Array (Realtek(R) Audio)', index: 29, rate: 48000, ...(cmd.mode ? { listen: cmd.mode } : { listen: 'command' }) });
  if (cmd.op === 'stop') p.ev({ type: 'stopped' });
  if (cmd.op === 'mode') { if (cmd.mode === 'wake' || cmd.mode === 'command') p.ev({ type: 'mode', listen: cmd.mode }); else p.ev({ type: 'error', message: `mode must be one of ('command', 'wake'), not '${cmd.mode}'`, stage: 'command', op: 'mode' }); }
  if (cmd.op === 'pause') p.ev({ type: 'paused', on: true, discard: !!cmd.discard });
  if (cmd.op === 'resume') p.ev({ type: 'paused', on: false, discard: false });
  if (cmd.op === 'health') p.ev({ type: 'health', loaded: true, listening: true, listen: 'command', paused: false, muted: false, device: 'Microphone Array (Realtek(R) Audio)', index: 29, rssMb: 1010, lastError: null, queueDepth: 1, queueMax: 200, droppedBlocks: 0, droppedTotal: 0, busy: null, utterance: null, uptimeMs: 5000, listeningMs: 2000 });
  if (cmd.op === 'file' || cmd.op === 'decode') p.busy = { op: cmd.op, path: cmd.path };
  if (cmd.op === 'cancel') {
    const b = p.busy; p.busy = null;
    if (!b) p.ev({ type: 'cancelled', op: null, path: null });
    else { p.ev({ type: 'cancelled', op: b.op, path: b.path }); if (b.op === 'file') p.ev({ type: 'file_done', path: b.path, cancelled: true }); }
  }
};

describe('SpidyStt client protocol', () => {
  test('load, start, typed events, mute and stop', async () => {
    const p = new FakeProc(mic), stt = new SpidyStt({ sidecars: 'x', proc: p }); const got: SttEvent[] = [];
    for (const k of ['speaking', 'partial', 'commit', 'revision', 'final', 'timing']) stt.on(k, (e: SttEvent) => got.push(e));
    stt.mute(true); await stt.start({ device: 'Realtek' });
    expect(stt.listening).toBe(true); expect(stt.info).toMatchObject({ loadMs: 4000, device: 'Microphone Array (Realtek(R) Audio)' });
    expect(p.sent).toEqual([{ op: 'start', device: 'Realtek' }, { op: 'mute', on: true }]);
    p.ev({ type: 'speaking', utt: 1 });
    p.ev({ type: 'partial', utt: 1, seq: 1, committed: '', tentative: 'Chrome open', normalized: 'Chrome open', at: 1000 });
    p.ev({ type: 'commit', utt: 1, seq: 3, words: [{ w: 'Chrome', start: 0.4, end: 0.9 }], raw: 'Chrome', normalized: 'Chrome' });
    p.ev({ type: 'timing', utt: 1, seq: 3, stepMs: 280, encodeMs: 240, audioMs: 3000, lagMs: 300 });
    p.ev({ type: 'revision', utt: 1, before: 'Chrome', after: 'Crome' });
    p.ev({ type: 'final', utt: 1, raw: 'Chrome open pannu', normalized: 'Chrome open pannu', corrections: [], requiresConfirmation: false, words: [], audioMs: 2100, decodeMs: 400, at: 2100, mode: 'full' });
    expect(got.map((e) => e.type)).toEqual(['speaking', 'partial', 'commit', 'timing', 'revision', 'final']);
    expect((got[1] as any).tentative).toBe('Chrome open'); expect((got[2] as any).words[0].w).toBe('Chrome');
    expect(await stt.devices()).toHaveLength(1);
    await stt.stop(); expect(stt.listening).toBe(false); expect(p.sent.at(-1)).toEqual({ op: 'stop' });
  });

  test('end of speech from Settings › Voice is sent with start', async () => {
    const p = new FakeProc(mic), stt = new SpidyStt({ sidecars: 'x', proc: p });
    await stt.start({ device: 'USB', endMs: 800 }); expect(p.sent).toEqual([{ op: 'start', device: 'USB', endMs: 800 }]);
  });
  test('ignores malformed events and never throws on a sidecar error without an error listener', async () => {
    const p = new FakeProc(mic), stt = new SpidyStt({ sidecars: 'x', proc: p }); const all: unknown[] = []; stt.on('event', (e) => all.push(e));
    await stt.load();
    p.emit('event', null); p.emit('event', { no: 'type' }); expect(() => p.ev({ type: 'error', message: 'boom', stage: 'command' })).not.toThrow();
    expect(all.map((e: any) => e.type)).toEqual(['ready', 'error']);
  });

  test('file() collects every event of that recording, in order, and stops at file_done', async () => {
    const p = new FakeProc((cmd, q) => {
      if (cmd.op !== 'file') return;
      q.ev({ type: 'speaking', utt: 7, source: 'file' }); q.ev({ type: 'level', value: 0.2 });
      q.ev({ type: 'partial', utt: 7, seq: 1, committed: '', tentative: 'hey', normalized: 'hey', at: 1000, source: 'file' });
      q.ev({ type: 'final', utt: 7, raw: 'hey spidy', normalized: 'hey SPIDY', corrections: [], requiresConfirmation: false, words: [], audioMs: 1500, decodeMs: 300, at: 1500, mode: 'full', source: 'file' });
      q.ev({ type: 'file_done', path: cmd.path }); q.ev({ type: 'partial', utt: 8, seq: 1, committed: '', tentative: 'late', normalized: 'late', at: 1 });
    });
    const stt = new SpidyStt({ sidecars: 'x', proc: p });
    const ev = await stt.file('C:\\a.wav', { realtime: true });
    expect(p.sent).toEqual([{ op: 'file', path: 'C:\\a.wav', realtime: true }]);
    expect(ev.map((e) => e.type)).toEqual(['speaking', 'partial', 'final', 'file_done']); // level dropped, later events not included
  });

  test('a crash while listening restarts the sidecar and reopens the microphone, at most 3 times', async () => {
    const p = new FakeProc(mic), stt = new SpidyStt({ sidecars: 'x', proc: p }); const errors: string[] = []; stt.on('error', (e: any) => errors.push(e.message));
    await stt.start({ device: 'Realtek' });
    for (let i = 1; i <= 3; i++) {
      const again = new Promise<void>((ok) => { const f = (e: any) => { if (e.type === 'listening') { p.off('event', f); ok(); } }; p.on('event', f); });
      p.crash(); await again; expect(p.starts).toBe(i + 1); expect(stt.listening).toBe(true);
    }
    expect(errors.filter((m) => /restarting/.test(m))).toHaveLength(3);
  }, 15_000);

  test('gives up with a fatal error after 3 restarts that never come back', async () => {
    let n = 0; const p = new FakeProc(mic); p.start = function (this: FakeProc) { this.alive = true; this.starts++; n++; if (n === 1) queueMicrotask(() => this.ev({ type: 'ready', loadMs: 1, threads: 4, model: 'm', rssMb: 1, mode: 'chunked-rolling-window', config: {} })); else queueMicrotask(() => this.crash()); };
    const stt = new SpidyStt({ sidecars: 'x', proc: p }); const errs: any[] = []; stt.on('error', (e) => errs.push(e));
    await stt.start({});
    const fatal = new Promise<any>((ok) => stt.on('error', (e: any) => { if (e.fatal) ok(e); }));
    p.crash(); const e = await fatal;
    expect(e.message).toMatch(/restarted 3 times/); expect(p.starts).toBe(4);
  }, 15_000);

  test('close() is not treated as a crash', async () => {
    const p = new FakeProc(mic), stt = new SpidyStt({ sidecars: 'x', proc: p }); const errs: unknown[] = []; stt.on('error', (e) => errs.push(e));
    await stt.start({}); const closing = stt.close(); p.emit('exit', 0); await closing;
    expect(errs).toEqual([]); expect(p.starts).toBe(1);
  });

  test('default engine root is the C:\\SPIDY-STT clone; the Google Drive copy is the alternative', () => {
    const stt = new SpidyStt({ sidecars: 'x', proc: new FakeProc(), threads: 12 });
    expect(stt.root).toBe('C:\\SPIDY-STT'); expect(DEFAULT_STT_ROOT).toBe('C:\\SPIDY-STT');
    expect(STT_ROOTS).toEqual(['C:\\SPIDY-STT', 'G:\\My Drive\\SPIDY-STT']);
    expect(sttPython('C:\\SPIDY-STT')).toMatch(/third_party[\\/]parakeet-tamil-kili[\\/]\.venv[\\/]Scripts[\\/]python\.exe$/);
  });
});

describe('SpidyStt wake mode, pause, health and cancel', () => {
  test('start in wake mode, then switch to command in place (no second start, microphone not reopened)', async () => {
    const p = new FakeProc(full), stt = new SpidyStt({ sidecars: 'x', proc: p });
    await stt.start({ device: 'Realtek', mode: 'wake' });
    expect(p.sent).toEqual([{ op: 'start', device: 'Realtek', mode: 'wake' }]); expect(stt.listenMode).toBe('wake');
    await stt.setListenMode('command');
    expect(p.sent.at(-1)).toEqual({ op: 'mode', mode: 'command' }); expect(stt.listenMode).toBe('command');
    expect(p.sent.filter((c) => c.op === 'start')).toHaveLength(1);
  });
  test('a bad mode is reported as an error', async () => {
    const p = new FakeProc(full), stt = new SpidyStt({ sidecars: 'x', proc: p }); await stt.load();
    await expect(stt.setListenMode('loud' as never)).rejects.toThrow(/mode must be/);
  });
  test('the listen tag and the final\'s confidence and script estimate reach listeners unchanged', async () => {
    const p = new FakeProc(full), stt = new SpidyStt({ sidecars: 'x', proc: p }); const got: any[] = []; stt.on('final', (e) => got.push(e));
    await stt.start({ mode: 'wake' });
    const conf = { mean: 0.93, min: 0.41, tokens: 12, kind: 'greedy-token-softmax' }, script = { tamil: 2, latin: 3, other: 0, tamilShare: 0.4, label: 'mixed', basis: 'word-script-estimate' };
    p.ev({ type: 'final', utt: 2, raw: 'hey spidey chrome open பண்ணு', normalized: 'hey SPIDY Chrome open பண்ணு', corrections: [], requiresConfirmation: false, words: [], audioMs: 2000, decodeMs: 300, at: 2000, mode: 'full', listen: 'wake', confidence: conf, script });
    expect(got[0]).toMatchObject({ mode: 'full', listen: 'wake', confidence: conf, script });
  });
  test('ready features are recorded', async () => {
    const p = new FakeProc(full); p.start = function (this: FakeProc) { this.alive = true; this.starts++; queueMicrotask(() => this.ev({ type: 'ready', loadMs: 1, threads: 4, model: 'm', rssMb: 1, mode: 'chunked-rolling-window', config: {}, features: { pause: true, health: true, cancel: true, modes: ['command', 'wake'] } })); };
    const stt = new SpidyStt({ sidecars: 'x', proc: p }); await stt.load();
    expect(stt.info.features).toMatchObject({ pause: true, modes: ['command', 'wake'] });
  });
  test('pause and resume are explicit ops, and a pause survives a sidecar restart', async () => {
    const p = new FakeProc(full), stt = new SpidyStt({ sidecars: 'x', proc: p });
    await stt.start({ mode: 'wake' }); await stt.pause({ discard: true });
    expect(p.sent.at(-1)).toEqual({ op: 'pause', discard: true }); expect(stt.paused).toEqual({ discard: true });
    const again = new Promise<void>((ok) => { const f = (e: any) => { if (e.type === 'listening') { p.off('event', f); ok(); } }; p.on('event', f); });
    p.crash(); await again; await new Promise((r) => setTimeout(r, 0));
    expect(p.sent.slice(-2)).toEqual([{ op: 'start', device: '', mode: 'wake' }, { op: 'pause', discard: true }]);
    await stt.resume(); expect(p.sent.at(-1)).toEqual({ op: 'resume' }); expect(stt.paused).toBe(false);
  });
  test('pause before the sidecar runs is remembered and sent with the next start', async () => {
    const p = new FakeProc(full), stt = new SpidyStt({ sidecars: 'x', proc: p });
    await stt.pause(); await stt.start({});
    expect(p.sent).toEqual([{ op: 'start', device: '' }, { op: 'pause', discard: false }]);
  });
  test('health() returns the sidecar\'s runtime health; null when the sidecar is not running', async () => {
    const p = new FakeProc(full), stt = new SpidyStt({ sidecars: 'x', proc: p });
    expect(await stt.health()).toBeNull(); expect(p.starts).toBe(0);
    await stt.start({});
    const h = await stt.health();
    expect(h).toMatchObject({ loaded: true, listening: true, listen: 'command', device: 'Microphone Array (Realtek(R) Audio)', rssMb: 1010, queueDepth: 1, droppedBlocks: 0, lastError: null });
    expect(h).not.toHaveProperty('type'); expect(stt.info.rssMb).toBe(1010);
  });
  test('cancel() stops a file in flight: file() rejects with cancelled', async () => {
    const p = new FakeProc(full), stt = new SpidyStt({ sidecars: 'x', proc: p });
    const run = stt.file('C:\\long.wav'); await new Promise((r) => setTimeout(r, 0));
    const c = await stt.cancel(); expect(c).toBe('file'); await expect(run).rejects.toThrow('cancelled');
    expect(p.sent.map((x) => x.op)).toEqual(['file', 'cancel']);
  });
  test('cancel() stops a decode in flight: decode() rejects with cancelled; idle cancel resolves null', async () => {
    const p = new FakeProc(full), stt = new SpidyStt({ sidecars: 'x', proc: p });
    const run = stt.decode('C:\\long.wav'); await new Promise((r) => setTimeout(r, 0));
    expect(await stt.cancel()).toBe('decode'); await expect(run).rejects.toThrow('cancelled');
    expect(await stt.cancel()).toBeNull();
  });
  test('decode() passes confidence and script through and ignores answers for another path', async () => {
    const p = new FakeProc((cmd, q) => { if (cmd.op === 'decode') { q.ev({ type: 'decoded', path: 'other.wav', raw: 'x', decodeMs: 1 }); q.ev({ type: 'decoded', path: cmd.path, raw: 'hey spidey', decodeMs: 900, confidence: { mean: 0.9, min: 0.5, tokens: 4, kind: 'greedy-token-softmax' }, script: { tamil: 0, latin: 2, other: 0, tamilShare: 0, label: 'latin', basis: 'word-script-estimate' } }); } });
    const stt = new SpidyStt({ sidecars: 'x', proc: p }); const r = await stt.decode('a.wav');
    expect(r).toMatchObject({ raw: 'hey spidey', confidence: { tokens: 4 }, script: { label: 'latin' } });
  });
  test('file() can replay a recording in wake mode', async () => {
    const p = new FakeProc((cmd, q) => { if (cmd.op === 'file') q.ev({ type: 'file_done', path: cmd.path }); });
    const stt = new SpidyStt({ sidecars: 'x', proc: p }); await stt.file('a.wav', { mode: 'wake' });
    expect(p.sent).toEqual([{ op: 'file', path: 'a.wav', realtime: false, mode: 'wake' }]);
  });
});

describe('replay (live-path harness) and the voice shortcut', () => {
  test('replay() sends the paths, collects events except level, and resolves on its own replay_done', async () => {
    const p = new FakeProc((cmd, q) => { if (cmd.op === 'replay') { q.ev({ type: 'speaking', utt: 1, source: 'replay', listen: 'wake' }); q.ev({ type: 'level', value: 0.2 }); q.ev({ type: 'replay_done', path: 'someone-else', paths: 1, blocks: 1, dropped: 0, queueMax: 200, cancelled: false }); q.ev({ type: 'final', utt: 1, raw: 'hey spidey', normalized: 'hey spidey', corrections: [], requiresConfirmation: false, words: [], audioMs: 900, decodeMs: 90, at: 900, mode: 'full', source: 'replay' }); q.ev({ type: 'replay_done', path: cmd.label, paths: 2, blocks: 640, dropped: 0, queueMax: 200, cancelled: false }); } });
    const stt = new SpidyStt({ sidecars: 'x', proc: p });
    const r = await stt.replay(['a.wav', 'b.wav'], { mode: 'wake', speed: 2, gapMs: 500 });
    expect(p.sent[0]).toMatchObject({ op: 'replay', paths: ['a.wav', 'b.wav'], speed: 2, gapMs: 500, mode: 'wake' });
    expect(r.levels).toBe(1); expect(r.done).toMatchObject({ blocks: 640, dropped: 0 });
    expect(r.events.map((e) => e.type)).toEqual(['speaking', 'replay_done', 'final', 'replay_done']);
  });
  test('replay() rejects with cancelled after cancel(), and with the error when the sidecar refuses', async () => {
    const p = new FakeProc((cmd, q) => { if (cmd.op === 'cancel') { q.ev({ type: 'cancelled', op: 'replay', path: 'x' }); q.ev({ type: 'replay_done', path: (p.sent[0] as { label: string }).label, paths: 1, blocks: 10, dropped: 0, queueMax: 200, cancelled: true }); } });
    const stt = new SpidyStt({ sidecars: 'x', proc: p }); const run = stt.replay(['a.wav']); await new Promise((r) => setTimeout(r, 0));
    expect(await stt.cancel()).toBe('replay'); await expect(run).rejects.toThrow('cancelled');
    const q = new FakeProc((cmd, x) => { if (cmd.op === 'replay') x.ev({ type: 'error', message: 'busy: stop listening or wait for the current file', stage: 'command', op: 'replay' }); });
    await expect(new SpidyStt({ sidecars: 'x', proc: q }).replay(['a.wav'])).rejects.toThrow('busy');
  });
  test('voice shortcut: canonical form, clashes refused, default allowed', () => {
    expect(canonicalShortcut('ctrl+alt+space')).toBe('Control+Alt+Space'); expect(canonicalShortcut('Shift+CmdOrCtrl+v')).toBe('Control+Shift+V');
    expect(voiceShortcutProblem(DEFAULT_VOICE_SHORTCUT, ['Control+Shift+Space', 'Control+Alt+Backspace'])).toBeNull();
    expect(voiceShortcutProblem('Ctrl+Shift+V')).toMatch(/already uses/);
    expect(voiceShortcutProblem('Win+H')).toMatch(/already uses/);
    expect(voiceShortcutProblem('Control+Shift+Space', ['Control+Shift+Space'])).toMatch(/SPIDY already/);
    expect(voiceShortcutProblem('Shift+A')).toMatch(/types a character/); expect(voiceShortcutProblem('Space')).toMatch(/needs/); expect(voiceShortcutProblem('Control+Alt')).toMatch(/needs/);
  });
  test('voice shortcut action: start / stop / end the wake session / muted', () => {
    expect(voiceToggleAction({ listening: false, mode: 'push', sessionOpen: false, muted: false })).toBe('start');
    expect(voiceToggleAction({ listening: true, mode: 'push', sessionOpen: true, muted: false })).toBe('stop');
    expect(voiceToggleAction({ listening: true, mode: 'wake', sessionOpen: false, muted: false })).toBe('start');
    expect(voiceToggleAction({ listening: true, mode: 'wake', sessionOpen: true, muted: false })).toBe('end-session');
    expect(voiceToggleAction({ listening: true, mode: 'push', sessionOpen: true, muted: true })).toBe('muted');
  });
});
