// Runs the SPIDY speech sidecars against the real engines in C:\\SPIDY-STT and C:\\SPIDY-WakeWord on the owner's saved recordings.
// Opens no microphone. Needs both folders with their .venv; prints timings and transcripts.
import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['vitest', 'run', 'tests/integration/spidy-voice.test.ts', '--reporter=verbose', '--silent=false'], { stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
