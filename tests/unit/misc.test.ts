import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { difference } from '../../src/main/agent/desktop';
import { elementLines, systemPrompt } from '../../src/main/agent/prompt';
import { missingFrom, withEvidence } from '../../src/main/engines/craft';
import { parseTarget, report, terms } from '../../src/main/engines/rea';
import { coordSpace } from '../../src/main/providers';
import { Store } from '../../src/main/store';
import { migrate } from '../../src/main/store';
import type { Investigation, ModelConfig, ProviderKind } from '../../src/shared/types';

const temp = () => mkdtempSync(join(tmpdir(), 'slip-'));

test('Slipstream settings migrate: unsupported providers dropped and reported, LM Studio kept, old speech fields gone', () => {
  const m = migrate({ models: [{ id: 'a', label: 'GPT', kind: 'openai', model: 'x', hasKey: true }, { id: 'b', label: 'Local', kind: 'ollama', model: 'q' }, { id: 'c', label: 'LMS', kind: 'compatible', model: 'm', baseUrl: 'http://127.0.0.1:1234/v1' }], plannerId: 'a', speech: 'windows', speechModel: 'w', microphoneId: '412c647371913d3a925364b477b7f55ad3b92e76331886f8363cd349b3cd0a3e' });
  expect(m.removed).toEqual([{ id: 'a', label: 'GPT', kind: 'openai', hasKey: true }]); expect((m.settings.models ?? []).map((x) => x.kind)).toEqual(['ollama', 'lmstudio']);
  expect(m.settings.plannerId).toBe(''); expect(m.settings).not.toHaveProperty('speech'); expect(m.settings.microphoneId).toBe('');
});
test('settings survive a restart and a damaged file is set aside', () => {
  const d = temp(); new Store(d, d).update({ cursorSpeed: 2 }); expect(new Store(d, d).settings.cursorSpeed).toBe(2);
  writeFileSync(join(d, 'settings.json'), '{broken'); expect(new Store(d, d).settings.cursorSpeed).toBe(1);
  expect(readdirSync(d).some((f) => f.startsWith('settings.unreadable'))).toBe(true);
  expect(() => new Store(d, d).session('../settings')).toThrow();
});
test('nothing is allowed until the person agrees', () => {
  const d = temp(); expect(new Store(d, d).settings.consent).toEqual({ screen: false, microphone: false, control: false }); expect(existsSync(join(d, 'settings.json'))).toBe(false);
});
test('no key ever reaches the settings file', () => {
  const d = temp(); new Store(d, d).update({ models: [{ id: 'a', label: 'a', kind: 'gemini', model: 'm', hasKey: true, coords: 'auto' }] });
  expect(readFileSync(join(d, 'settings.json'), 'utf8')).not.toMatch(/sk-|"key"/);
});
test('prompt hides password values and marks focus', () => {
  const l = elementLines([{ id: '1.0', role: 'Edit', name: 'Password', rect: [0, 0, 1, 1], enabled: true, password: true, value: 'hunter2' }, { id: '1.1', role: 'Edit', name: 'Name', rect: [0, 0, 1, 1], enabled: true, focused: true, value: 'Ada' }], 10).join('\n');
  expect(l).not.toContain('hunter2'); expect(l).toContain('#1 Edit "Name" value="Ada" [has cursor]');
  expect(systemPrompt({ guide: true, space: 'pixels', image: true, custom: '', engines: false })).not.toMatch(/^click /m);
});
test('change detection and coordinate families', () => {
  expect(difference([1, 2, 3, 4], [1, 2, 3, 60])).toBe(0.25); expect(difference([], [1])).toBe(1);
  const m = (kind: ProviderKind, model: string, coords: ModelConfig['coords'] = 'auto') => coordSpace({ id: '', label: '', kind, model, hasKey: false, coords });
  expect(m('gemini', 'gemini-x')).toBe('norm1000'); expect(m('ollama', 'qwen3-vl:2b')).toBe('norm1000');
  expect(m('lmstudio', 'llava-1.6')).toBe('pixels'); expect(m('gemini', 'x', 'pixels')).toBe('pixels');
});
const inv: Investigation = { id: 'rea-1', target: 'C:\\a.exe', question: 'How does it import files?', createdAt: 0, status: 'done', steps: [], findings: [{ title: 'Uses a dialog', detail: 'GetOpenFileName', confidence: 'observed', evidence: ['ev_0123456789abcdef'] }, { title: 'Guess', detail: 'n/a', confidence: 'unknown', evidence: [] }], folder: '', engine: 'REA' };
test('REA evidence travels to Craft with its confidence; unknowns do not', () => {
  const t = withEvidence('Make it', inv);
  expect(t).toContain('[observed] Uses a dialog'); expect(t).toContain('ev_0123456789'); expect(t).not.toContain('Guess');
  expect(report(inv)).toContain('Confidence: **observed**');
  expect(terms('How does it import files?')).toEqual(expect.arrayContaining(['import', 'createfile']));
  expect(() => parseTarget('C:\\nope\\nope.exe')).toThrow(); expect(parseTarget('https://example.com').kind).toBe('web');
});
test('what is missing comes from the real check result', () => {
  expect(missingFrom({ passed: true, similarity: 96, note: '' })).toBeNull();
  expect(missingFrom({ passed: true, similarity: 61, note: 'The header differs' })).toContain('The header differs');
  expect(missingFrom({ passed: false, note: 'Build error' })).toContain('failed'); expect(missingFrom(undefined)).toBeNull();
});
