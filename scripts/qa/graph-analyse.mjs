// Graphify analysis (developer tool; SPIDY COMPUTER never calls Graphify). Run after `graphify update . --force`.
//   node scripts/qa/graph-analyse.mjs [--json=test-results/qa/graph-analysis.json]
// Reads graphify-out/graph.json (AST extraction) and reports: module map and file dependencies, the two main data
// flows, feature-to-code and test-to-feature maps for the 82 IDs, duplicate code, and unused modules and exports.
// Unused exports are found by text search (an exported name that no other file in src/ or tests/ mentions), because
// ts-prune is not installed and no dependency may be added.
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d}`).split('=').slice(1).join('=');
const OUT = arg('json', 'test-results/qa/graph-analysis.json');
const g = JSON.parse(readFileSync('graphify-out/graph.json', 'utf8'));
const posix = (p) => p.replace(/\\/g, '/');
const walk = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true, recursive: true }).filter((f) => f.isFile()).map((f) => posix(join(f.parentPath, f.name))) : []);
const fileOf = new Map(g.nodes.map((n) => [n.id, n.source_file || '']));
const isCode = (f) => /^(src|native|sidecars|tests|scripts)\//.test(f);

// ---- module map: file -> file edges (any relation between nodes of two files; imports weigh most)
const dep = new Map(); const addDep = (a, b, rel) => { if (!a || !b || a === b || !isCode(a) || !isCode(b)) return; const k = `${a}→${b}`; const d = dep.get(k) ?? { from: a, to: b, rels: {} }; d.rels[rel] = (d.rels[rel] ?? 0) + 1; dep.set(k, d); };
for (const e of g.links) addDep(e.source_file || fileOf.get(e.source), fileOf.get(e.target), e.relation);
const files = [...new Set(g.nodes.map((n) => n.source_file).filter((f) => f && isCode(f)))].sort();
const out = (f) => [...dep.values()].filter((d) => d.from === f), inc = (f) => [...dep.values()].filter((d) => d.to === f);
const moduleMap = files.filter((f) => f.startsWith('src/') || f.startsWith('sidecars/') || f.startsWith('native/')).map((f) => ({ file: f, nodes: g.nodes.filter((n) => n.source_file === f).length, dependsOn: out(f).filter((d) => !d.to.startsWith('tests/')).map((d) => d.to), usedBy: inc(f).filter((d) => !d.from.startsWith('tests/')).map((d) => d.from), testedBy: inc(f).filter((d) => d.from.startsWith('tests/')).map((d) => d.from) }));

// ---- data flows: is each hop connected in the graph (either direction, any relation)? Process boundaries are named.
const linked = (a, b) => dep.has(`${a}→${b}`) || dep.has(`${b}→${a}`);
const FLOWS = {
  'voice: mic → STT → session → orchestrator → helper': [['sidecars/spidy_stt_service.py', 'src/main/spidy/voice.ts', 'process boundary: JSON Lines over stdin/stdout (src/main/spidy/sidecar.ts JsonlProcess)'], ['src/main/spidy/voice.ts', 'src/main/main.ts'], ['src/main/main.ts', 'src/main/voice/session.ts'], ['src/main/voice/session.ts', 'src/main/voice/intent.ts'], ['src/main/voice/session.ts', 'src/main/agent/orchestrator.ts'], ['src/main/agent/orchestrator.ts', 'src/main/agent/desktop-live.ts'], ['src/main/agent/desktop-live.ts', 'src/main/helper.ts'], ['src/main/helper.ts', 'native/Helper.cs', 'process boundary: JSON Lines to spidy-helper.exe']],
  'vision: screen → capture → observer → video → Qwen': [['src/ui/capture.ts', 'src/main/agent/desktop-live.ts', 'process boundary: IPC from the hidden capture renderer'], ['src/main/agent/desktop-live.ts', 'src/main/agent/observer.ts'], ['src/main/agent/observer.ts', 'src/main/agent/orchestrator.ts'], ['src/main/agent/video.ts', 'src/main/agent/orchestrator.ts'], ['src/main/agent/orchestrator.ts', 'src/main/providers/index.ts'], ['src/main/providers/index.ts', 'src/main/providers/ollama.ts'], ['src/main/providers/ollama.ts', 'src/main/providers/http.ts']],
};
const flows = Object.fromEntries(Object.entries(FLOWS).map(([k, hops]) => [k, hops.map(([a, b, note]) => ({ from: a, to: b, exists: existsSync(a) && existsSync(b), linkedInGraph: linked(a, b), ...(note ? { note } : {}) }))]));

// ---- feature → code, test → feature (from the matrix Source Module cells and the collector)
const matrix = readFileSync('docs/82_FEATURE_ACCEPTANCE_MATRIX.md', 'utf8');
const srcFiles = walk('src').concat(walk('native'), walk('sidecars'));
const resolveName = (n) => { n = n.replace(/^`|`$/g, '').split(' ')[0].replace(/\(.*$/, ''); if (!/\.(ts|tsx|cs|py)$/.test(n)) return null; return srcFiles.find((f) => f === n || f.endsWith(`/${n}`)) ?? null; };
const features = [];
for (const line of matrix.split(/\r?\n/)) { const c = line.split(' | '); const id = c[0]?.replace(/^\| /, ''); if (!/^(VOI|TXT|SCR|CMP|VIS|COL|CTRL|SET|SAF|PRI)-\d{2}$/.test(id) || c.length < 7) continue;
  const names = [...c[4].matchAll(/`([^`]+)`/g)].map((m) => m[1]); const code = [...new Set(names.map(resolveName).filter(Boolean))];
  features.push({ id, feature: c[1], status: c[2], code, unresolved: names.filter((n) => /\.(ts|tsx|cs|py)\b/.test(n) && !resolveName(n)) }); }
const collected = existsSync('test-results/qa/collect-82.json') ? JSON.parse(readFileSync('test-results/qa/collect-82.json', 'utf8')).features : [];
for (const f of features) { const c = collected.find((x) => x.id === f.id); f.tests = c ? [...c.unit, ...c.integration] : []; }
const testToFeature = {}; for (const f of features) for (const t of f.tests) (testToFeature[t] ??= []).push(f.id);
const allTests = walk('tests').filter((f) => f.endsWith('.test.ts'));
const testsWithoutFeature = allTests.filter((t) => !testToFeature[t]);

// ---- duplicate code: identical runs of 6+ normalized non-trivial lines in two places of src/
const DUP = 6, seen = new Map(), dups = [];
for (const f of srcFiles.filter((x) => /\.(ts|tsx)$/.test(x))) {
  const lines = readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.trim()).map((l, i) => ({ l, i })).filter((x) => x.l.length > 12 && !/^(\/\/|\*|\/\*|import |export \{|\}|\);?$)/.test(x.l));
  for (let i = 0; i + DUP <= lines.length; i++) { const key = lines.slice(i, i + DUP).map((x) => x.l).join('\n'); const at = `${f}:${lines[i].i + 1}`; const prev = seen.get(key); if (prev && prev.split(':')[0] !== f) dups.push([prev, at]); else if (!prev) seen.set(key, at); }
}
const dupFiles = {}; for (const [a, b] of dups) { const k = `${a.split(':')[0]} ↔ ${b.split(':')[0]}`; (dupFiles[k] ??= []).push(`${a.split(':')[1]}/${b.split(':')[1]}`); }
// same-named functions defined in several src files (possible duplicated logic)
const byName = {}; for (const n of g.nodes) if (n._callable && n.source_file?.startsWith('src/') && /\(\)$/.test(n.label)) (byName[n.label] ??= new Set()).add(n.source_file);
const sameName = Object.entries(byName).filter(([, s]) => s.size > 1).map(([k, s]) => ({ name: k, files: [...s] }));

// ---- unused exports and modules
const text = new Map([...walk('src'), ...walk('tests'), ...walk('scripts')].filter((f) => /\.(ts|tsx|mjs|cjs|js)$/.test(f)).map((f) => [f, readFileSync(f, 'utf8')]));
const unusedExports = [];
for (const f of [...text.keys()].filter((x) => x.startsWith('src/'))) {
  for (const m of text.get(f).matchAll(/^export (?:default )?(?:async )?(?:function\*?|const|let|class|interface|type|enum|abstract class) +([A-Za-z_$][\w$]*)/gm)) {
    const name = m[1], re = new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`);
    const users = [...text.entries()].filter(([o, t]) => o !== f && re.test(t)).map(([o]) => o);
    const usedInFile = (text.get(f).match(new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`, 'g')) ?? []).length > 1;
    if (!users.length) unusedExports.push({ file: f, name, usedInsideItsFile: usedInFile });
    else if (users.every((u) => u.startsWith('tests/'))) unusedExports.push({ file: f, name, onlyTests: users });
  }
}
const ENTRY = new Set(['src/main/main.ts', 'src/preload.ts', 'src/ui/index.tsx', 'src/ui/capture.ts']);
const importedFiles = new Set(); for (const [, t] of text) for (const m of t.matchAll(/from ['"](\.{1,2}\/[^'"]+)['"]|import\(['"](\.{1,2}\/[^'"]+)['"]\)/g)) importedFiles.add((m[1] ?? m[2]).split('/').pop().replace(/\.(ts|tsx|js)$/, ''));
const unusedModules = [...text.keys()].filter((f) => f.startsWith('src/') && !ENTRY.has(f) && !importedFiles.has(f.split('/').pop().replace(/\.(ts|tsx)$/, '')));
const srcOnlyImportedByTests = [...text.keys()].filter((f) => f.startsWith('src/') && !ENTRY.has(f)).filter((f) => { const b = f.split('/').pop().replace(/\.(ts|tsx)$/, ''); const re = new RegExp(`from ['"][^'"]*/${b}['"]`); return ![...text.entries()].some(([o, t]) => o.startsWith('src/') && o !== f && re.test(t)); });

// ---- hubs
const degree = {}; for (const e of g.links) { degree[e.source] = (degree[e.source] ?? 0) + 1; degree[e.target] = (degree[e.target] ?? 0) + 1; }
const hubs = g.nodes.filter((n) => n.source_file && isCode(n.source_file)).map((n) => ({ id: n.id, label: n.label, file: n.source_file, degree: degree[n.id] ?? 0 })).sort((a, b) => b.degree - a.degree).slice(0, 15);
const communities = new Set(g.nodes.map((n) => n.community)).size;
const extNodes = g.nodes.filter((n) => n.external).map((n) => n.label);
const forbidden = g.nodes.filter((n) => /engines\/|\b(rea|craft|brain|gemini|openai|anthropic|deepseek|openrouter|tts)\b|rea-|craft-|speechsynth/i.test(`${n.source_file} ${n.label}`) && n.source_file && isCode(n.source_file)).map((n) => `${n.source_file}: ${n.label}`);

const report = { generated: new Date().toISOString(), commit: g.built_at_commit, nodes: g.nodes.length, edges: g.links.length, hyperedges: g.hyperedges?.length ?? 0, communities, hubs, moduleMap, flows, features, testToFeature, testsWithoutFeature, duplicates: dupFiles, sameNameFunctions: sameName, unusedExports, unusedModules, srcOnlyImportedByTests, externalImports: [...new Set(extNodes)].sort(), forbiddenNameHits: forbidden };
mkdirSync(dirname(OUT), { recursive: true }); writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log({ nodes: report.nodes, edges: report.edges, communities, commit: report.commit });
console.table(hubs.map(({ id, ...h }) => h));
for (const [k, hops] of Object.entries(flows)) { console.log(k); console.table(hops); }
console.log('features with no resolved source file:', features.filter((f) => !f.code.length).map((f) => f.id).join(', ') || 'none');
console.log('unresolved module names in Source Module cells:', features.filter((f) => f.unresolved.length).map((f) => `${f.id}: ${f.unresolved.join(', ')}`));
console.log('tests mapped to no feature:', testsWithoutFeature);
console.log('duplicate blocks:', dupFiles); console.log('same-named functions in several files:', sameName.slice(0, 30));
console.log('unused exports:', unusedExports.filter((u) => !u.onlyTests)); console.log('exports used only by tests:', unusedExports.filter((u) => u.onlyTests).map((u) => `${u.file}:${u.name}`));
console.log('unused modules:', unusedModules, 'src modules imported by no src file:', srcOnlyImportedByTests);
console.log('forbidden-name hits:', forbidden); console.log('written', OUT);
