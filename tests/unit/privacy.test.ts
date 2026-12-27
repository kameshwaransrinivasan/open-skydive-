import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// PRI-03 / PRI-01 / PRI-02: SPIDY COMPUTER's own code can reach only the model the person chose (Gemini at Google, or a
// local server), and the pinned engine downloads. No analytics, telemetry or upload host exists anywhere in the source.
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true, recursive: true }).filter((f) => f.isFile() && /\.(ts|tsx|cs|py|mjs|js)$/.test(f.name)).map((f) => join(f.parentPath, f.name));
const src = [...files('src'), ...files('native'), ...files('sidecars')];
const ALLOWED = new Set(['127.0.0.1', 'localhost', 'generativelanguage.googleapis.com', 'nodejs.org', 'github.com', 'example.com' /* a sample address in the model's instructions */]);

test('PRI-03: every network host in the source is the chosen model, a local server or a pinned engine download', () => {
  const hosts = new Map<string, string[]>();
  for (const f of src) for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+)/gi)) hosts.set(m[1].toLowerCase(), [...(hosts.get(m[1].toLowerCase()) ?? []), f]);
  const other = [...hosts].filter(([h]) => !ALLOWED.has(h)); expect(other).toEqual([]);
  expect(hosts.has('generativelanguage.googleapis.com')).toBe(true);
});
test('PRI-03: no telemetry, analytics or crash-report library or call', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')), deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  expect(deps.filter((d) => /sentry|analytics|telemetry|segment|mixpanel|amplitude|posthog|crashreport|bugsnag|datadog/i.test(d))).toEqual([]);
  for (const f of src) expect(readFileSync(f, 'utf8'), f).not.toMatch(/crashReporter\.start|\b(sentry|posthog|mixpanel|amplitude|appinsights)\b/i);
});
test('PRI-01 / PRI-02: no code path writes screen frames or microphone audio to disk', () => {
  for (const f of src.filter((x) => /capture|desktop-live|orchestrator|voice|spidy_stt|wakeword/i.test(x))) {
    const t = readFileSync(f, 'utf8');
    expect(t, f).not.toMatch(/writeFileSync\([^)]*(jpeg|frame|png|wav|audio|pcm)/i); expect(t, f).not.toMatch(/wavfile\.write|\.tofile\(/);
    // The one allowed audio write: DeepFilterNet3 needs a file, so a finished phrase goes to a private temp folder that is removed in `finally`.
    const writes = [...t.matchAll(/sf\.write\(/g)]; if (!writes.length) continue;
    expect(writes.length, f).toBe(1); const fn = t.slice(t.lastIndexOf('def ', writes[0].index), t.indexOf('\n    def ', writes[0].index));
    expect(fn).toMatch(/def denoise/); expect(fn).toMatch(/tempfile\.mkdtemp/); expect(fn).toMatch(/finally:\s*\n\s*shutil\.rmtree\(tmp/);
  }
});
