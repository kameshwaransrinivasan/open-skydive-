/**
 * Voice round V1/V2 (Skydive: "Wait for the default microphone", "The microphone stopped sending audio", "Microphone access
 * is off"). The real speech service code runs in the owner's STT Python, with a FAKE sounddevice module: no microphone is
 * opened and no model is loaded. Skipped when the STT workspace is not on this machine.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { DEFAULT_STT_ROOT, sttPython } from '../../src/main/spidy/voice';

const py = sttPython(DEFAULT_STT_ROOT);
const run = (scenario: string) => {
  const out = execFileSync(py, ['-I', join(__dirname, 'helpers', 'stt_mic_fake.py'), join(__dirname, '..', '..', 'sidecars', 'spidy_stt_service.py'), scenario], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, SPIDY_STT_ROOT: DEFAULT_STT_ROOT } });
  const ev = out.trim().split(/\r?\n/).map((l) => JSON.parse(l));
  return { ev, summary: ev.find((e) => e.type === 'summary'), errors: ev.filter((e) => e.type === 'error') };
};

describe.skipIf(!existsSync(py))('speech service microphone watchdog (fake device)', () => {
  test('unplugged, then plugged back within the wait: same session carries on', () => {
    const { ev, summary, errors } = run('replug');
    expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/stopped sending audio .*looking for it for 3 s/)]);
    const back = ev.find((e) => e.type === 'listening' && e.reopened);
    expect(back?.device).toMatch(/Realtek/);
    expect(summary.running).toBe(true); expect(summary.opens).toBeGreaterThanOrEqual(2); expect(summary.reinits).toBeGreaterThanOrEqual(1);
    expect(ev.some((e) => e.type === 'stopped')).toBe(false);
  }, 40_000);

  test('unplugged for good: after the wait it says so and stops listening', () => {
    const { ev, summary, errors } = run('gone');
    expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/looking for it/), expect.stringMatching(/may have been unplugged or turned off/)]);
    expect(summary.running).toBe(false); expect(ev.some((e) => e.type === 'stopped')).toBe(true);
    expect(ev.some((e) => e.type === 'listening' && e.reopened)).toBe(false);
  }, 40_000);

  test('exact zeros (Windows access off or muted in Windows): one warning, listening continues', () => {
    const { summary, errors } = run('zeros');
    expect(errors).toHaveLength(1); expect(errors[0].silence).toBe(true); expect(errors[0].message).toMatch(/only silence.*microphone access/);
    expect(summary.running).toBe(true);
  }, 40_000);

  test('SPIDY\u2019s own mute is not reported as silence', () => {
    expect(run('muted').errors).toHaveLength(0);
  }, 40_000);
});
