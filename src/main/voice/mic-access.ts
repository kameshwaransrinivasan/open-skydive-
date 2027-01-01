/**
 * Voice round (V1): Windows microphone privacy, checked before SPIDY opens the microphone.
 *
 * Skydive refuses to listen when Windows has microphone access turned off, and tells the person to allow it in Windows
 * Settings or type instead ("Microphone access is off", "Allow microphone access to use voice.": Skydive.exe offsets
 * 11340160 and 11413200, CONFIRMED BY REA). With access off, Windows still opens a desktop app's capture stream but fills it
 * with silence, so without this check SPIDY would sit "listening" and hear nothing.
 *
 * The speech engine is a desktop (non-packaged) program, spidy-asr.exe, so three switches matter, each a `Value` of Allow or Deny
 * under CapabilityAccessManager\ConsentStore\microphone:
 *   HKLM                  "Microphone access" for the whole device
 *   HKCU                  "Microphone access" for this user
 *   HKCU\NonPackaged      "Let desktop apps access your microphone"
 * A missing key or value counts as allowed (that is the Windows default).
 */
import { execFileSync } from 'node:child_process';

const KEY = 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone';

export type RegRead = (hive: 'HKLM' | 'HKCU', key: string) => string | null;

export interface MicAccess { ok: boolean; reason?: string; settings?: string }

/** Where Windows keeps the switches: the person is sent here, never taken there unasked. */
export const MIC_SETTINGS_URI = 'ms-settings:privacy-microphone';

const denied = (v: string | null) => (v ?? '').trim().toLowerCase() === 'deny';

const TAIL = 'Turn it on in Windows Settings › Privacy & security › Microphone, or type your instruction.';

export function micAccess(read: RegRead = readReg): MicAccess {
  const off = (what: string): MicAccess => ({ ok: false, reason: `${what} ${TAIL}`, settings: MIC_SETTINGS_URI });
  if (denied(read('HKLM', KEY))) return off('Microphone access is turned off for this device in Windows.');
  if (denied(read('HKCU', KEY))) return off('Microphone access is turned off in Windows.');
  if (denied(read('HKCU', `${KEY}\\NonPackaged`))) return off('Windows does not let desktop apps use the microphone, so the speech engine hears nothing.');
  return { ok: true };
}

/** `reg query <hive>\<key> /v Value`; null when the key or value is missing or reg.exe fails. */
export function readReg(hive: 'HKLM' | 'HKCU', key: string): string | null {
  try {
    const out = execFileSync('reg.exe', ['query', `${hive}\\${key}`, '/v', 'Value'], { encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = /\bValue\s+REG_SZ\s+(\S+)/i.exec(out);
    return m ? m[1] : null;
  } catch { return null; }
}
