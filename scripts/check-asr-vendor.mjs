// Verifies the vendored TinyASR source (native/asr/vendor/tinyasr) against the SHA-256 list in its VENDOR.md, and the
// shipped model files against resources/models/tinyasr/manifest.json. Exits 1 on any difference. Used by CI.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
let bad = 0;
const vendor = join(root, 'native', 'asr', 'vendor', 'tinyasr');
const listed = new Map([...readFileSync(join(vendor, 'VENDOR.md'), 'utf8').matchAll(/^([0-9a-f]{64}) +(\S+)$/gm)].map((m) => [m[2], m[1]]));
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
for (const f of walk(vendor).map((p) => relative(vendor, p).replace(/\\/g, '/')).filter((f) => f !== 'VENDOR.md')) {
  if (!listed.has(f)) { console.error(`not listed in VENDOR.md: ${f}`); bad++; continue; }
  if (sha(join(vendor, f)) !== listed.get(f)) { console.error(`changed: ${f}`); bad++; }
  listed.delete(f);
}
for (const f of listed.keys()) { console.error(`missing: ${f}`); bad++; }
const models = join(root, 'resources', 'models', 'tinyasr'), m = JSON.parse(readFileSync(join(models, 'manifest.json'), 'utf8'));
for (const [f, { sha256, bytes }] of Object.entries(m.files)) {
  const b = readFileSync(join(models, f));
  if (b.length !== bytes || sha(join(models, f)) !== sha256) { console.error(`model file differs from manifest: ${f}`); bad++; }
}
if (bad) { console.error(`${bad} problem(s)`); process.exit(1); }
console.log(`TinyASR vendor source and ${Object.keys(m.files).length} model files match their checksums`);
