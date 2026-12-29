// "Dey Spidy" must never wake SPIDY (owner's spec, Phase 4.1). Replays the two recordings in which the owner said "Dey Spidy"
// (C:\SPIDY-STT\dataset\audio\live_tests, read only) through the real Parakeet engine in wake mode and the real voice session,
// and checks that no session opens and nothing reaches the task. Every transcript event that the wake check looked at is printed.
// Needs about 1 GB of free memory for the engine: run it on its own.   npx vitest run tests/integration/wake-dey.test.ts
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { DEFAULT_STT_ROOT, SpidyStt, sttPython } from '../../src/main/spidy/voice';
import { startsWithWake, wakeNeedsFinal } from '../../src/main/spidy/language';
import { VoiceSession } from '../../src/main/voice/session';

const root = process.env.SPIDY_STT_ROOT ?? DEFAULT_STT_ROOT;
const LIVE = join(root, 'dataset', 'audio', 'live_tests');
const DEY = ['SPIDY_LIVE_20261210_201719', 'SPIDY_LIVE_20261211_163837'];
const ready = existsSync(sttPython(root)) && DEY.every((n) => existsSync(join(LIVE, `${n}.wav`)));
const stt = new SpidyStt({ root, sidecars: resolve('sidecars') });
afterAll(() => stt.stop());

for (const name of DEY) {
  test.runIf(ready)(`"Dey Spidy" recording ${name}: no voice session opens and nothing is dispatched`, async () => {
    const ev = await stt.file(join(LIVE, `${name}.wav`), { realtime: false, mode: 'wake', timeoutMs: 600_000 });
    const texts = ev.filter((e) => e.type === 'partial' || e.type === 'commit' || e.type === 'final')
      .map((e) => { const x = e as { type: string; utt: number; at?: number; normalized: string; raw?: string; committed?: string; tentative?: string };
        const t = x.type === 'partial' ? `${x.committed ?? ''} ${x.tentative ?? ''}`.trim() : x.raw ?? x.normalized;
        return { type: x.type, utt: x.utt, text: t, normalized: x.normalized, wakes: startsWithWake(x.normalized) || startsWithWake(t) }; });
    for (const t of texts.slice(0, 12)) console.log(name, t.type, t.utt, t.wakes ? 'WAKES' : '-', JSON.stringify(t.text.slice(0, 70)), JSON.stringify(t.normalized.slice(0, 70)));
    const calls: string[] = []; let opened = false;
    const agent = { active: false, context: null, ticket: () => 0, ledger: new (await import('../../src/main/agent/execution')).Ledger(),
      instruct: async (t: string) => { calls.push(t); }, update: async (s: { normalized: string }) => { calls.push(s.normalized); },
      early: async () => ({ ok: true, detail: '' }), stop: async () => {} };
    const v = new VoiceSession(agent as never, { heard: () => {}, status: () => {}, stopAll: async () => {}, options: () => ({ earlyStart: true, private: false }), session: (x) => { if (x.open) opened = true; } }, { mode: 'wake', quietMs: 15_000 });
    for (const e of ev) await v.handle(e as never);
    expect({ opened, calls }).toEqual({ opened: false, calls: [] });
    // A partial may still LOOK like "ஏய் Spidy" (the engine drops the ட of டேய் early on); it is held, and no final looks like a wake.
    const looked = texts.filter((t) => t.wakes);
    expect(looked.filter((t) => t.type === 'final' || !(wakeNeedsFinal(t.normalized) || wakeNeedsFinal(t.text)))).toEqual([]);
  }, 600_000);
}
