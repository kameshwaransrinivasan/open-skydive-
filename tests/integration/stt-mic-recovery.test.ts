/**
 * Voice round V1/V2 (Skydive: "Wait for the default microphone", "The microphone stopped sending audio", "Microphone access
 * is off"), on the native speech engine. The real spidy-asr.exe runs with a FAKE microphone (device "fake:<scenario>",
 * reachable only with SPIDY_ASR_TEST=1): no microphone is opened. The model is loaded for real.
 */
import { describe, expect, test } from 'vitest';
import { SpidyStt, type SttEvent } from '../../src/main/spidy/voice';
import { ASR, asrBuilt } from './helpers/asr';

const run = async (scenario: string, ms: number) => {
  const stt = new SpidyStt({ engine: ASR, env: { SPIDY_ASR_TEST: '1' } }); const ev: SttEvent[] = []; const errors: any[] = [];
  stt.on('event', (e: SttEvent) => ev.push(e)); stt.on('error', (e: any) => errors.push(e));
  try {
    await stt.start({ device: `fake:${scenario}`, mode: 'command' });
    await new Promise((r) => setTimeout(r, ms));
    return { ev, errors, listening: stt.listening };
  } finally { await stt.close(); }
};

describe.skipIf(!asrBuilt())('speech engine microphone watchdog (fake device)', () => {
  test('unplugged, then plugged back within the wait: same session carries on', async () => {
    const { ev, errors, listening } = await run('replug', 7000);
    expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/stopped sending audio .*looking for it for 10 s/)]);
    const back = ev.find((e: any) => e.type === 'listening' && e.reopened) as any;
    expect(back?.device).toMatch(/Realtek/);
    expect(listening).toBe(true); expect(ev.some((e) => e.type === 'stopped')).toBe(false);
  }, 30_000);

  test('unplugged for good: after the wait it says so and stops listening', async () => {
    const { ev, errors, listening } = await run('gone', 16_000);
    expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/looking for it/), expect.stringMatching(/may have been unplugged or turned off/)]);
    expect(listening).toBe(false); expect(ev.some((e) => e.type === 'stopped')).toBe(true);
    expect(ev.some((e: any) => e.type === 'listening' && e.reopened)).toBe(false);
  }, 40_000);

  test('exact zeros (Windows access off or muted in Windows): one warning, listening continues', async () => {
    const { errors, listening } = await run('zeros', 6000);
    expect(errors).toHaveLength(1); expect(errors[0].silence).toBe(true); expect(errors[0].message).toMatch(/only silence.*microphone access/);
    expect(listening).toBe(true);
  }, 30_000);

});
