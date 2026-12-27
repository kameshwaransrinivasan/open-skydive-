import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { Engines } from '../../src/main/engines/install';
import { Rea } from '../../src/main/engines/rea';

// The real REA engine on OpenAI's public Skydive pages, in its private headless browser (empty profile, no sign-in).
// Nothing is bypassed: if a page refuses an automated browser, that refusal is the recorded result.
// Run: npx vitest run tests/integration/skydive-rea.test.ts   Results: test-results/rea-skydive/
const engines = new Engines(process.env.SLIPSTREAM_ENGINES ?? join(process.env.LOCALAPPDATA!, 'Slipstream', 'engines'));
const out = resolve('test-results/rea-skydive'); mkdirSync(out, { recursive: true });
const rea = new Rea(engines, out, () => {});
export const TARGETS = [
  ['blog', 'https://openai.com/index/meet-skydive/'],
  ['learn', 'https://learn.chatgpt.com/docs/features/skydive'],
  ['help', 'https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows'],
  ['demo', 'https://www.youtube.com/watch?v=PTuBIC_1tmc'],
] as const;
// The words REA's evidence is searched for: the observable behaviours the 82 features are about.
const QUESTION = 'Skydive voice microphone realtime video screen click typing scroll early talking stop escape takeover mouse keyboard resume continue draw annotation pointer circle highlight colour clear minimize shortcut speed focus memory instructions privacy retain train permission accessibility safety pause confirm sensitive windows';
const summary: Record<string, unknown> = {};

for (const [name, url] of TARGETS) test(`REA investigates the public Skydive page: ${name}`, async () => {
  const i = await rea.start(url, QUESTION, null).finished;
  summary[name] = { url, id: i.id, status: i.status, error: i.error ?? null, engine: i.engine, folder: i.folder, report: join(i.folder, 'report.md'), steps: i.steps.map((s) => ({ tool: s.tool, ok: s.ok, ms: s.ms, evidenceId: s.evidenceId ?? null, summary: s.summary })), findings: i.findings.map((f) => ({ title: f.title, confidence: f.confidence, evidence: f.evidence, chars: f.detail.length })) };
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
  // A refusal or a failed load is a result, not a test failure; a claimed finding without real evidence would be.
  const ids = new Set(i.steps.map((s) => s.evidenceId).filter(Boolean)); for (const f of i.findings) for (const e of f.evidence) expect(ids.has(e)).toBe(true);
}, 240_000);
