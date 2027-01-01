// Fails when SPIDY's own TypeScript has a runtime import cycle (type-only imports are erased and do not count).
// Used by CI. Usage: node scripts/check-cycles.mjs [srcDir]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'src');
const files = []; const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(n) && !n.endsWith('.d.ts')) files.push(p); } }; walk(root);
const resolveImport = (from, spec) => {
  const base = resolve(dirname(from), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
};
const graph = new Map();
for (const f of files) {
  const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const deps = new Set();
  for (const m of src.matchAll(/^\s*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"](\.[^'"]+)['"]/gm)) {
    if (m[2]) continue; // import type / export type
    const names = m[3].trim(); if (/^\{[\s\S]*\}$/.test(names) && names.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean).every((x) => x.startsWith('type '))) continue;
    const t = resolveImport(f, m[4]); if (t) deps.add(t);
  }
  for (const m of src.matchAll(/^\s*import\s*['"](\.[^'"]+)['"]/gm)) { const t = resolveImport(f, m[1]); if (t) deps.add(t); }
  graph.set(f, deps);
}
// Tarjan's strongly connected components.
let index = 0; const idx = new Map(), low = new Map(), stack = [], on = new Set(), sccs = [];
const visit = (v) => {
  idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
  for (const w of graph.get(v) ?? []) { if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w))); }
  if (low.get(v) === idx.get(v)) { const c = []; let w; do { w = stack.pop(); on.delete(w); c.push(w); } while (w !== v); if (c.length > 1 || graph.get(v)?.has(v)) sccs.push(c); }
};
for (const f of files) if (!idx.has(f)) visit(f);
if (sccs.length) {
  for (const c of sccs) console.error(`import cycle: ${c.map((f) => relative(process.cwd(), f).replace(/\\/g, '/')).sort().join(' <-> ')}`);
  process.exit(1);
}
console.log(`no runtime import cycles in ${files.length} files`);
