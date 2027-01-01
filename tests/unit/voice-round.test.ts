import { describe, expect, test } from 'vitest';
import { micAccess, MIC_SETTINGS_URI, type RegRead } from '../../src/main/voice/mic-access';
import { stopEndsListening } from '../../src/main/voice/stop-policy';

const KEY = 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';
const reg = (vals: Record<string, string | null>): RegRead => (hive, key) => vals[`${hive}\\${key}`] ?? null;

describe('V1 Windows microphone access', () => {
  test('all allowed, or keys missing (the Windows default), lets voice start', () => {
    expect(micAccess(reg({ [`HKLM\\${KEY}`]: 'Allow', [`HKCU\\${KEY}`]: 'Allow', [`HKCU\\${KEY}\\NonPackaged`]: 'Allow' }))).toEqual({ ok: true });
    expect(micAccess(reg({}))).toEqual({ ok: true });
  });
  test('device-wide switch off', () => {
    const a = micAccess(reg({ [`HKLM\\${KEY}`]: 'Deny', [`HKCU\\${KEY}`]: 'Allow' }));
    expect(a.ok).toBe(false); expect(a.reason).toMatch(/turned off for this device/); expect(a.reason).toMatch(/or type your instruction/); expect(a.settings).toBe(MIC_SETTINGS_URI);
  });
  test('user switch off', () => {
    expect(micAccess(reg({ [`HKCU\\${KEY}`]: 'Deny' })).reason).toMatch(/^Microphone access is turned off in Windows\./);
  });
  test('desktop apps switch off (the speech engine is a desktop python.exe)', () => {
    const a = micAccess(reg({ [`HKCU\\${KEY}`]: 'Allow', [`HKCU\\${KEY}\\NonPackaged`]: 'deny ' }));
    expect(a.ok).toBe(false); expect(a.reason).toMatch(/desktop apps/);
  });
});

describe('V4 which stops end listening', () => {
  test('the person\u2019s stops end a spoken-command session, like Skydive\u2019s Esc Esc', () => {
    for (const why of ['Stopped with Esc Esc', 'Stopped with the stop shortcut', 'Stopped', 'Session closed']) expect(stopEndsListening(why)).toBe(true);
  });
  test('a spoken stop, SPIDY\u2019s own stops and the assistant\u2019s stop keep the microphone', () => {
    for (const why of ['You said stop', 'Stopped by SPIDY', 'The desktop helper stopped', 'Permission was turned off', 'Windows turned off input monitoring, so SPIDY COMPUTER stopped to stay safe']) expect(stopEndsListening(why)).toBe(false);
  });
});
