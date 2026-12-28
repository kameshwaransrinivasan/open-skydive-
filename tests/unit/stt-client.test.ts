import { EventEmitter } from 'node:events';
import { describe, expect, test } from 'vitest';
import { SpidyStt, type JsonlLike, type SttEvent } from '../../src/main/spidy/voice';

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

  test('default engine root is the Google Drive workspace', () => {
    const stt = new SpidyStt({ sidecars: 'x', proc: new FakeProc(), threads: 12 });
    expect(stt.root).toBe('G:\\My Drive\\SPIDY-STT');
  });
});
