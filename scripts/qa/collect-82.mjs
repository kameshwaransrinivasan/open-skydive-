// Acceptance evidence collector (developer tool). Reads docs/82_FEATURE_ACCEPTANCE_MATRIX.md and, for each of the 82 IDs,
// lists the linked unit tests, integration tests and real-device evidence files, and which rows lack real-device evidence.
// It never changes a status: statuses are copied from the matrix as they are.
//
//   node scripts/qa/collect-82.mjs [--since=2026-12-27] [--json=test-results/qa/collect-82.json] [--md=docs/ACCEPTANCE_REPORT_82.md]
//
// Links are found three ways:
//   1. The matrix's Test Evidence cell: `U-x` -> tests/unit/x.test.ts, `I-x` -> tests/integration/x.test.ts. References
//      inside ~~strikethrough~~ are historic and ignored.
//   2. Any test file whose text names the ID (for example a test title "PRI-03: ...").
//   3. Real-device evidence: machine-written files under test-results/ that (a) name the ID in their content or path, or
//      (b) are the output of a linked integration test (file name starts with the test's base name), or (c) are listed for
//      the ID in test-results/evidence/manifest.json ([{ "id", "file", "note" }], for evidence such as a live microphone run).
//      Only files modified on or after --since (default 2026-12-27, the Qwen3.5-2B-only directive) count as current;
//      older ones are listed as historic.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d}`).split('=').slice(1).join('=');
const SINCE = new Date(arg('since', '2026-12-27')).getTime();
const JSON_OUT = arg('json', 'test-results/qa/collect-82.json'), MD_OUT = arg('md', '');
const posix = (p) => p.replace(/\\/g, '/');
const walk = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true, recursive: true }).filter((f) => f.isFile()).map((f) => posix(join(f.parentPath, f.name))) : []);

// ---- matrix rows
const matrix = readFileSync('docs/82_FEATURE_ACCEPTANCE_MATRIX.md', 'utf8');
const ID = /^(VOI|TXT|SCR|CMP|VIS|COL|CTRL|SET|SAF|PRI)-\d{2}$/;
const rows = [];
for (const line of matrix.split(/\r?\n/)) {
  if (!line.startsWith('| ')) continue; const c = line.split(' | ').map((x) => x.replace(/^\| ?| ?\|$/g, '').trim());
  if (!ID.test(c[0]) || c.length < 7) continue; // status-change tables write IDs as `code`, so they never match
  rows.push({ id: c[0], feature: c[1], status: c[2].replace(/\*/g, ''), evidenceCell: c[5], gap: c[6] });
}
const ids = rows.map((r) => r.id);
if (rows.length !== 82 || new Set(ids).size !== 82) console.error(`WARNING: the matrix has ${rows.length} rows (${new Set(ids).size} distinct IDs), not 82.`);

// ---- files
const unitFiles = walk('tests/unit').filter((f) => f.endsWith('.test.ts')), intFiles = walk('tests/integration').filter((f) => /\.test\.ts$/.test(f));
const testText = new Map([...unitFiles, ...intFiles].map((f) => [f, readFileSync(f, 'utf8')]));
// The QA folder holds this script's own output and the graph analysis, which name every ID: they are indexes, not evidence.
// The live privacy audit there is real evidence; it names no ID, so it is registered in test-results/evidence/manifest.json.
const resultFiles = walk('test-results').filter((f) => (!/\/qa\//.test(f) || /\/qa\/live-audit-[^/]+\.json$/.test(f)) && !/\.(png|jpe?g|webm|wav|exe)$/i.test(f) && statSync(f).size < 20_000_000);
const resultText = new Map(resultFiles.map((f) => [f, (() => { try { return readFileSync(f, 'utf8'); } catch { return ''; } })()]));
const manifest = existsSync('test-results/evidence/manifest.json') ? JSON.parse(readFileSync('test-results/evidence/manifest.json', 'utf8')) : [];
const mtime = (f) => statSync(f).mtimeMs, day = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
// Integration test output names that do not start with the test's base name.
const OUTPUT_ALIASES = { 'stt-replay': ['spidy-voice', 'stt-'], 'qwen-agent': ['qwen-agent', 'qwen3-vl-agent'], 'agent': ['agent-run', 'capture'], 'qwen-video': ['qwen-video'], 'desktop-apps': ['desktop-apps'] };

const out = [];
for (const r of rows) {
  const live = r.evidenceCell.replace(/~~[^~]*~~/g, ''); // struck text is historic
  const refs = [...live.matchAll(/`([UI])-([a-z0-9-]+)`/g)].map((m) => ({ kind: m[1], name: m[2] }));
  const named = (k) => refs.filter((x) => x.kind === k).map((x) => x.name);
  const idRe = new RegExp(`\\b${r.id}\\b`);
  const unit = [...new Set([...named('U').map((n) => `tests/unit/${n}.test.ts`), ...unitFiles.filter((f) => idRe.test(testText.get(f)))])];
  const integ = [...new Set([...named('I').map((n) => `tests/integration/${n}.test.ts`), ...intFiles.filter((f) => idRe.test(testText.get(f)))])];
  const missingTests = [...unit, ...integ].filter((f) => !existsSync(f));
  const bases = integ.map((f) => f.split('/').pop().replace(/\.test\.ts$/, ''));
  const prefixes = bases.flatMap((b) => [b, ...(OUTPUT_ALIASES[b] ?? [])]);
  const ev = new Map();
  for (const f of resultFiles) {
    const name = f.split('/').pop(), why = [];
    if (idRe.test(f) || idRe.test(resultText.get(f))) why.push('names the ID');
    if (prefixes.some((p) => name.startsWith(p))) why.push('output of a linked integration test');
    if (why.length && !/82-feature-results\.json$/.test(f)) ev.set(f, { file: f, why: why.join(', '), modified: day(mtime(f)), current: mtime(f) >= SINCE });
  }
  for (const m of manifest.filter((m) => m.id === r.id)) if (existsSync(m.file)) ev.set(posix(m.file), { file: posix(m.file), why: `manifest: ${m.note ?? ''}`.trim(), modified: day(mtime(m.file)), current: mtime(m.file) >= SINCE });
  const evidence = [...ev.values()].sort((a, b) => (a.current === b.current ? a.file.localeCompare(b.file) : a.current ? -1 : 1));
  out.push({ id: r.id, feature: r.feature, status: r.status, unit, integration: integ, missingTests, evidence, currentEvidence: evidence.filter((e) => e.current).length, lacksRealDeviceEvidence: !evidence.some((e) => e.current), gap: r.gap });
}

const lacking = out.filter((r) => r.lacksRealDeviceEvidence);
const totals = out.reduce((t, r) => ((t[r.status] = (t[r.status] ?? 0) + 1), t), {});
const summary = { generated: new Date().toISOString(), since: new Date(SINCE).toISOString().slice(0, 10), rows: out.length, statusesFromMatrix: totals, withCurrentRealDeviceEvidence: out.length - lacking.length, lackingRealDeviceEvidence: lacking.map((r) => r.id), noLinkedTest: out.filter((r) => !r.unit.length && !r.integration.length).map((r) => r.id), linkedTestFileMissing: out.filter((r) => r.missingTests.length).map((r) => `${r.id}: ${r.missingTests.join(', ')}`) };
mkdirSync(dirname(JSON_OUT), { recursive: true }); writeFileSync(JSON_OUT, JSON.stringify({ ...summary, features: out }, null, 2));

console.log(`82-feature evidence (current = modified on or after ${summary.since}); statuses are the matrix's own:`, totals);
console.table(out.map((r) => ({ id: r.id, status: r.status, unit: r.unit.length, integration: r.integration.length, evidence: `${r.currentEvidence} current / ${r.evidence.length}`, realDevice: r.lacksRealDeviceEvidence ? 'MISSING' : 'yes' })));
console.log(`Rows lacking current real-device evidence (${lacking.length}): ${lacking.map((r) => r.id).join(', ') || 'none'}`);
if (summary.noLinkedTest.length) console.log(`Rows with no linked test: ${summary.noLinkedTest.join(', ')}`);
if (summary.linkedTestFileMissing.length) console.log(`Linked test files that do not exist: ${summary.linkedTestFileMissing.join('; ')}`);
console.log(`written ${JSON_OUT}`);

if (MD_OUT) {
  const esc = (s) => String(s).replace(/\|/g, '\\|');
  const link = (f) => `\`${f}\``;
  const md = [
    '# 82-feature acceptance report (evidence index)',
    '',
    `Generated by \`node scripts/qa/collect-82.mjs --md=${MD_OUT}\` on ${summary.generated.slice(0, 16).replace('T', ' ')} UTC. **Statuses are copied from \`docs/82_FEATURE_ACCEPTANCE_MATRIX.md\` unchanged**: this report only indexes the evidence. The lead decides statuses.`,
    '',
    `Real-device evidence = a machine-written file under \`test-results/\` that names the ID, is the output of a linked integration test, or is registered for the ID in \`test-results/evidence/manifest.json\`. It counts as **current** only if modified on or after ${summary.since} (the Qwen3.5-2B-only directive); older files are listed as historic. A current file shows that a run happened on this laptop; it does not by itself show that the run passed or that it covered the whole row.`,
    '',
    `**Statuses (from the matrix):** ${Object.entries(totals).map(([k, v]) => `${k} ${v}`).join(' · ')} (${out.length} rows).`,
    '',
    `**Rows with current real-device evidence:** ${summary.withCurrentRealDeviceEvidence} of ${out.length}.`,
    '',
    `**Rows lacking current real-device evidence (${lacking.length}):** ${lacking.map((r) => r.id).join(', ') || 'none'}.`,
    '',
    ...(summary.noLinkedTest.length ? [`**Rows with no linked test:** ${summary.noLinkedTest.join(', ')}.`, ''] : []),
    ...(summary.linkedTestFileMissing.length ? [`**Linked test files that do not exist:** ${summary.linkedTestFileMissing.join('; ')}.`, ''] : []),
    '| ID | Feature | Status (matrix) | Unit tests | Integration tests | Real-device evidence (current) | Historic evidence | Real-device gap |',
    '|---|---|---|---|---|---|---|---|',
    ...out.map((r) => `| ${r.id} | ${esc(r.feature)} | ${r.status} | ${r.unit.map(link).join('<br>') || '—'} | ${r.integration.map(link).join('<br>') || '—'} | ${r.evidence.filter((e) => e.current).map((e) => `${link(e.file)} (${e.modified})`).join('<br>') || '—'} | ${r.evidence.filter((e) => !e.current).length || '—'} | ${r.lacksRealDeviceEvidence ? '**missing**' : '—'} |`),
    '',
    'Regenerate after every test run. To register evidence that no test writes (for example a live microphone session by the owner), add `{ "id": "VOI-01", "file": "test-results/evidence/...", "note": "..." }` to `test-results/evidence/manifest.json`.',
    '',
  ].join('\n');
  writeFileSync(MD_OUT, md); console.log(`written ${MD_OUT}`);
}
