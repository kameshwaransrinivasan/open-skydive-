import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createAdapter } from '../../src/main/providers';
import { QWEN_MODEL } from '../../src/main/store';
import type { ModelConfig } from '../../src/shared/types';

// PRI-01 / PRI-02 / PRI-03: SPIDY COMPUTER's own code reaches only Qwen3.5-2B on this computer and the pinned engine
// downloads. There is no cloud model host, no analytics, telemetry or upload host anywhere in the source.
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true, recursive: true }).filter((f) => f.isFile() && /\.(ts|tsx|cs|py|mjs|js)$/.test(f.name)).map((f) => join(f.parentPath, f.name));
const src = [...files('src'), ...files('native'), ...files('sidecars')];
const ALLOWED = new Set(['127.0.0.1', 'localhost', 'nodejs.org', 'github.com', 'example.com' /* a sample address in the model's instructions */]);
const CLOUD = /generativelanguage\.googleapis|aiplatform\.googleapis|api\.openai\.com|api\.anthropic\.com|openrouter\.ai|api\.deepseek\.com|dashscope|api\.groq\.com|api\.together|api\.mistral\.ai|ollama\.com|huggingface\.co\/api|\binference\.(?:[a-z0-9-]+\.)*(?:com|ai|net|io)\b|bedrock|azure\.com/i;

test('PRI-03: every network host in the source is this computer or a pinned engine download; no cloud model host exists', () => {
  const hosts = new Map<string, string[]>();
  for (const f of src) for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+)/gi)) hosts.set(m[1].toLowerCase(), [...(hosts.get(m[1].toLowerCase()) ?? []), f]);
  expect([...hosts].filter(([h]) => !ALLOWED.has(h))).toEqual([]);
  for (const f of src) expect(readFileSync(f, 'utf8'), f).not.toMatch(CLOUD);
});
test('PRI-03: no cloud model SDK or speech-to-text engine among the dependencies', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')), deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  expect(deps.filter((d) => /openai|anthropic|google\/(?:genai|generative-ai)|@ai-sdk|langchain|ollama-ai-provider|whisper|parakeet|vosk|deepgram|assemblyai|speech/i.test(d))).toEqual([]);
});
test('PRI-03: no telemetry, analytics or crash-report library or call', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')), deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  expect(deps.filter((d) => /sentry|analytics|telemetry|segment|mixpanel|amplitude|posthog|crashreport|bugsnag|datadog/i.test(d))).toEqual([]);
  for (const f of src) expect(readFileSync(f, 'utf8'), f).not.toMatch(/crashReporter\.start|\b(sentry|posthog|mixpanel|amplitude|appinsights)\b/i);
});
test('PRI-03: the only model that can be created is Qwen3.5-2B through Ollama on this computer', () => {
  const m = (x: Partial<ModelConfig>): ModelConfig => ({ ...QWEN_MODEL, ...x });
  expect(() => createAdapter(m({}))).not.toThrow();
  expect(() => createAdapter(m({ baseUrl: 'http://192.168.1.20:11434' }))).toThrow(/must be on this computer/);
  expect(() => createAdapter(m({ baseUrl: 'https://ollama.com' }))).toThrow(/must be on this computer/);
  expect(() => createAdapter(m({ model: 'qwen3-vl:2b-instruct' }))).toThrow(/is not Qwen3\.5-2B/);
  expect(() => createAdapter(m({ model: 'gpt-oss:120b-cloud' }))).toThrow(/is not Qwen3\.5-2B/);
  for (const kind of ['gemini', 'lmstudio', 'openai']) expect(() => createAdapter(m({ kind: kind as never })), kind).toThrow(/through Ollama on this computer/);
});
test('PRI-01 / PRI-02: no code path writes screen frames or microphone audio to disk; the only speech-to-text is the existing Parakeet sidecar', () => {
  for (const f of src.filter((x) => /capture|desktop-live|orchestrator|voice|wakeword|stt|main\.ts$/i.test(x))) {
    const t = readFileSync(f, 'utf8');
    expect(t, f).not.toMatch(/writeFileSync\([^)]*(jpeg|frame|png|wav|audio|pcm)/i); expect(t, f).not.toMatch(/wavfile\.write|\.tofile\(|sf\.write\(|soundfile\.write\(/);
  }
  // Owner's rule (27 Dec 2026): keep and improve the existing Parakeet Tamil Kili STT; no other engine, no rebuild of the engine.
  expect(src.filter((f) => /stt|speech|whisper|parakeet/i.test(f)).map((f) => f.replace(/\\/g, '/'))).toEqual(['sidecars/spidy_stt_service.py']);
  for (const f of src) expect(readFileSync(f, 'utf8'), f).not.toMatch(/DeepFilterNet|faster_whisper|openai-whisper|import whisper|vosk|deepgram|assemblyai/i);
});
