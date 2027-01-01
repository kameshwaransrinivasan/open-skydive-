/**
 * Provenance for every benchmark run, so a result can never be mistaken for another run's (a stale file once
 * reproduced an older engine's numbers exactly). Each result file carries a unique run id, the time, the git commit
 * (and whether the tree was dirty), the engine's own ready report (engine, version, language, bias phrases and score,
 * model file SHA-256) and a manifest of the recordings (file NAME, size and SHA-256 only: no paths, no audio, no
 * transcripts in the manifest). The file is written to test-results/ (gitignored: results hold private transcripts),
 * with its SHA-256 in a .sha256 file beside it.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { SttReady } from '../../../src/main/spidy/voice';

export interface Provenance {
  runId: string; at: string; suite: string;
  git: { commit: string; dirty: boolean };
  engine: Pick<SttReady, 'engine' | 'engineVersion' | 'lang' | 'contextPhrases' | 'contextScore' | 'files' | 'model'>;
  recordings: { name: string; bytes: number; sha256: string }[];
  manifestSha256: string;
}

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const git = (args: string[]) => { try { return execFileSync('git', args, { encoding: 'utf8' }).trim(); } catch { return ''; } };

export function provenance(suite: string, ready: SttReady, paths: string[]): Provenance {
  const recordings = paths.map((p) => ({ name: basename(p), bytes: statSync(p).size, sha256: sha(readFileSync(p)) }));
  return {
    runId: randomUUID(), at: new Date().toISOString(), suite,
    git: { commit: git(['rev-parse', 'HEAD']), dirty: git(['status', '--porcelain', '--untracked-files=no']) !== '' },
    engine: { engine: ready.engine, engineVersion: ready.engineVersion, lang: ready.lang, contextPhrases: ready.contextPhrases, contextScore: ready.contextScore, files: ready.files, model: ready.model },
    recordings, manifestSha256: sha(JSON.stringify(recordings)),
  };
}

/** Writes test-results/<suite>-<runId>.json (or `path`) and its .sha256; returns both. */
export function writeResult(p: Provenance, result: unknown, path = join('test-results', `${p.suite}-${p.runId}.json`)) {
  mkdirSync(dirname(path), { recursive: true });
  const body = JSON.stringify({ provenance: p, ...(result as object) }, null, 2), digest = sha(body);
  writeFileSync(path, body); writeFileSync(`${path}.sha256`, `${digest}  ${basename(path)}\n`);
  return { path, sha256: digest };
}
