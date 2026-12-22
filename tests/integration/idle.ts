import { spawnSync } from 'node:child_process';
/** These suites use the real mouse and keyboard, so they refuse to start while somebody else is using them. */
export function requireIdle() {
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/wait-idle.ps1', '-Seconds', '6', '-Limit', '55'], { encoding: 'utf8' });
  if (r.stdout.trim() !== 'idle') throw new Error('The computer is in use. Run this again when nobody is using the mouse or keyboard.');
}
