import { execFile } from 'node:child_process';

/**
 * GB-11: Windows screen capture (Windows.Graphics.Capture, used by Chromium's desktop capturer) refuses an elevated process
 * here (CreateForMonitor 0x80070005, measured 30 Dec 2026: an administrator run gave 0/10 supported apps, a normal run 10/10).
 * SPIDY therefore tells the person when it was started "as administrator". The integrity level comes from `whoami /groups`.
 */
export const HIGH = 'S-1-16-12288', SYSTEM = 'S-1-16-16384';
export function elevatedFrom(groups: string): boolean { return groups.includes(HIGH) || groups.includes(SYSTEM); }
export function isElevated(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => execFile('whoami', ['/groups'], { windowsHide: true, timeout: 5000 }, (e, out) => resolve(!e && elevatedFrom(String(out)))));
}
export const ELEVATED_MESSAGE = 'SPIDY COMPUTER was started as administrator, so Windows will not let it see the screen. Close it and start it normally.';
