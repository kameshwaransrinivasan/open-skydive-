// Prints the readable text REA recorded for a web page, from its own evidence bundle: the accessibility tree of the
// inspect_web_page record, in document order, each line tagged with REA's evidence id and node id so it can be checked.
// Usage: node scripts/rea-evidence-text.mjs <investigation folder> > out.md
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2]; if (!dir) { console.error('usage: rea-evidence-text.mjs <investigation folder>'); process.exit(2); }
const inv = JSON.parse(readFileSync(join(dir, 'investigation.json'), 'utf8')), bundle = JSON.parse(readFileSync(join(dir, 'evidence.json'), 'utf8'));
const rec = bundle.records.find((r) => r.operation === 'inspect_web_page' || r.normalized_result?.accessibility) ?? null;
console.log(`# REA page text: ${inv.target}\n\n- Investigation: \`${inv.id}\` (${inv.engine})\n- Report: \`${join(dir, 'report.md')}\`\n- Evidence record: \`${rec?.evidence_id ?? 'none'}\` (${rec?.operation ?? 'no inspect_web_page record'})\n`);
if (!rec) process.exit(0);
const nodes = rec.normalized_result.accessibility?.nodes ?? [], kids = new Map(), byId = new Map(nodes.map((n) => [n.node_id, n]));
for (const n of nodes) { const k = kids.get(n.parent_id) ?? []; k.push(n.node_id); kids.set(n.parent_id, k); }
// Document order: walk the tree from the root; join consecutive text runs into lines per block.
const lines = []; let line = '', firstNode = '';
const flush = () => { const t = line.replace(/\s+/g, ' ').trim(); if (t) lines.push(`${t} ⟨node ${firstNode}⟩`); line = ''; firstNode = ''; };
const BLOCK = new Set(['heading', 'paragraph', 'listitem', 'row', 'cell', 'button', 'link', 'tab', 'RootWebArea', 'list', 'table', 'navigation', 'main', 'article', 'section', 'figure', 'image', 'code']);
const walk = (id, depth) => {
  const n = byId.get(id); if (!n || depth > 200) return; const block = BLOCK.has(n.role);
  if (block) flush();
  if (n.role === 'StaticText' && n.name && !n.ignored) { if (!firstNode) firstNode = n.node_id; line += n.name; }
  for (const c of kids.get(id) ?? []) walk(c, depth + 1);
  if (block) flush();
};
for (const root of nodes.filter((n) => !n.parent_id || !byId.has(n.parent_id))) walk(root.node_id, 0);
flush();
console.log(lines.join('\n'));
