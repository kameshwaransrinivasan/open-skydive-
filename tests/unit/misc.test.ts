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
import { migrate, QWEN_MODEL } from '../../src/main/store';
import type { Investigation, ModelConfig } from '../../src/shared/types';

const temp = () => mkdtempSync(join(tmpdir(), 'slip-'));

test('earlier settings migrate: every model but Qwen3.5-2B is dropped and reported; STT, fallback and second-model fields go', () => {
  const m = migrate({ models: [{ id: 'g', label: 'Gemini', kind: 'gemini', model: 'gemini-2.5-flash', hasKey: true }, { id: 'v', label: 'Qwen3-VL', kind: 'ollama', model: 'qwen3-vl:2b-instruct' }, { id: 'l', label: 'LMS', kind: 'lmstudio', model: 'm', baseUrl: 'http://127.0.0.1:1234/v1' }, { id: 'r', label: 'Remote', kind: 'ollama', model: 'qwen3.5:2b', baseUrl: 'http://192.168.1.9:11434' }, { id: 'k', label: 'Mine', kind: 'ollama', model: 'qwen3.5:2b-q8_0', baseUrl: 'http://127.0.0.1:11434' }],
    plannerId: 'g', deciderId: 'v', fallbackId: 'l', modelSpeed: 'fastest', listenOnOpen: true, microphoneId: 'x', noiseCancel: true, speech: 'windows', spidy: { sttRoot: 'C:\\SPIDY-STT', wakeRoot: 'C:\\W', bridge: true } });
  expect(m.removed.map((r) => r.id)).toEqual(['g', 'v', 'l', 'r']); expect(m.removed[0]).toEqual({ id: 'g', label: 'Gemini', kind: 'gemini', model: 'gemini-2.5-flash', hasKey: true });
  expect(m.settings.models!.map((x) => x.id)).toEqual(['k']); expect(m.settings.plannerId).toBe('k');
  for (const k of ['deciderId', 'fallbackId', 'modelSpeed', 'listenOnOpen', 'microphoneId', 'noiseCancel', 'speech']) expect(m.settings, k).not.toHaveProperty(k);
  expect(m.settings.spidy).toEqual({ wakeRoot: 'C:\\W', bridge: true });
});
test('migration with no Qwen3.5-2B left puts the default Qwen3.5-2B in; a fresh start has it too', () => {
  const m = migrate({ models: [{ id: 'g', label: 'Gemini', kind: 'gemini', model: 'gemini-x', hasKey: true }], plannerId: 'g' });
  expect(m.settings.models).toEqual([QWEN_MODEL]); expect(m.settings.plannerId).toBe(QWEN_MODEL.id); expect(QWEN_MODEL).toMatchObject({ kind: 'ollama', model: 'qwen3.5:2b-q4_K_M' });
  const d = temp(); const s = new Store(d, d).settings; expect(s.models).toEqual([QWEN_MODEL]); expect(s.plannerId).toBe(QWEN_MODEL.id);
  writeFileSync(join(d, 'settings.json'), JSON.stringify({ models: [{ id: 'g', label: 'Gemini', kind: 'gemini', model: 'gemini-x', hasKey: true }], plannerId: 'g', cursorSpeed: 3 }));
  const again = new Store(d, d); expect(again.removed.map((r) => r.id)).toEqual(['g']); expect(again.settings.cursorSpeed).toBe(3);
  expect(JSON.parse(readFileSync(join(d, 'settings.json'), 'utf8')).models).toEqual([QWEN_MODEL]); // the cleaned settings are saved at once
});
test('history off: sessions stay in memory only; history on: they are written to disk', () => {
  const d = temp(), st = new Store(d, d), s = (id: string) => ({ id, title: id, createdAt: 1, updatedAt: 2, state: 'done' as const, events: [], usage: { input: 0, output: 0, costUsd: 0 } });
  st.update({ keepHistory: false }); st.saveSession(s('off1')); expect(existsSync(join(d, 'sessions', 'off1.json'))).toBe(false); expect(st.sessions().map((x) => x.id)).toEqual(['off1']);
  expect(new Store(d, d).sessions()).toEqual([]); // gone after a restart
  st.update({ keepHistory: true }); st.saveSession(s('on1')); expect(existsSync(join(d, 'sessions', 'on1.json'))).toBe(true);
  st.deleteSession('off1'); expect(st.sessions().map((x) => x.id)).toEqual(['on1']);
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
  const d = temp(); new Store(d, d).update({ models: [{ ...QWEN_MODEL, hasKey: true }] });
  expect(readFileSync(join(d, 'settings.json'), 'utf8')).not.toMatch(/sk-|"key"/);
});
test('prompt hides password values and marks focus', () => {
  const l = elementLines([{ id: '1.0', role: 'Edit', name: 'Password', rect: [0, 0, 1, 1], enabled: true, password: true, value: 'hunter2' }, { id: '1.1', role: 'Edit', name: 'Name', rect: [0, 0, 1, 1], enabled: true, focused: true, value: 'Ada' }], 10).join('\n');
  expect(l).not.toContain('hunter2'); expect(l).toContain('#1 Edit "Name" value="Ada" [has cursor]');
  expect(systemPrompt({ guide: true, space: 'pixels', image: true, custom: '', engines: false })).not.toMatch(/^click /m);
});
test('change detection and the coordinate grid', () => {
  expect(difference([1, 2, 3, 4], [1, 2, 3, 60])).toBe(0.25); expect(difference([], [1])).toBe(1);
  const m = (coords: ModelConfig['coords'] = 'auto') => coordSpace({ ...QWEN_MODEL, coords });
  expect(m()).toBe('norm1000'); expect(m('pixels')).toBe('pixels'); expect(m('norm1000')).toBe('norm1000');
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
