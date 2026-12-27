import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { Engines, sha256File } from '../../src/main/engines/install';
import { investigationText, Rea } from '../../src/main/engines/rea';
import { createAdapter } from '../../src/main/providers';

// The real REA engine on real targets. No mouse or keyboard.
const engines = new Engines(process.env.SLIPSTREAM_ENGINES ?? join(process.env.LOCALAPPDATA!, 'Slipstream', 'engines'));
const rea = () => new Rea(engines, mkdtempSync(join(tmpdir(), 'slip-rea-')), () => {});
const target = resolve('resources/bin/spidy-helper.exe');

test('investigates a real program and cites evidence that exists', async () => {
  const hash = await sha256File(target), i = await rea().start(target, 'How does it type on the keyboard and store credentials?', null).finished;
  expect(i.error).toBeUndefined(); expect(i.status).toBe('done'); expect(i.targetHash).toBe(hash); expect(await sha256File(target)).toBe(hash);
  const text = i.findings.map((f) => f.detail).join('\n'); expect(text).toMatch(/SendInput/); expect(text).toMatch(/Cred(Write|Read|Delete)/);
  const ids = new Set(i.steps.map((s) => s.evidenceId).filter(Boolean)); for (const f of i.findings) for (const e of f.evidence) expect(ids.has(e)).toBe(true);
  // What the Work page shows as the task's answer: real findings, their real evidence ids, and the report on disk.
  const said = investigationText(i); expect(said).toContain(join(i.folder, 'report.md')); expect(said).toContain(i.findings[0].title); expect(said).toMatch(/evidence ev_/);
  expect(statSync(join(i.folder, 'report.md')).size).toBeGreaterThan(300); const b = readFileSync(join(i.folder, 'evidence.json'), 'utf8'); expect(b).toContain(hash);
  console.log(i.steps.map((s) => `${s.ok ? 'ok ' : 'NO '} ${s.tool} ${s.ms}ms ${s.summary}`).join('\n')); console.log(i.findings.map((f) => `${f.confidence}: ${f.title}`).join('\n'));
}, 90_000);

test('investigates a website in a private browser', async () => {
  const s = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>Import demo</title><h1>Photo importer</h1><input type="file" id="importFile" accept="image/*"><script>document.getElementById("importFile").addEventListener("change",e=>{const r=new FileReader();r.onload=()=>localStorage.setItem("importedPhoto",r.result);r.readAsDataURL(e.target.files[0])})</script>'); });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  try { const i = await rea().start(`http://127.0.0.1:${(s.address() as AddressInfo).port}/`, 'How does it import photos?', null).finished; console.log(i.error, i.steps.map((x) => `${x.ok ? 'ok ' : 'NO '} ${x.tool} ${x.ms}ms ${x.summary}`).join('\n'), i.findings.map((f) => `${f.confidence}: ${f.title}: ${f.detail.slice(0, 300)}`)); expect(i.status).toBe('done'); expect(JSON.stringify(i.findings)).toMatch(/import/i); expect(existsSync(join(i.folder, 'target.png'))).toBe(true); } finally { s.close(); }
}, 90_000);

test.runIf(process.env.SLIPSTREAM_OLLAMA)('a local model explains the evidence; claims without evidence are marked unknown', async () => {
  const m = createAdapter({ id: 'l', label: 'local', kind: 'ollama', model: process.env.SLIPSTREAM_MODEL ?? 'qwen3-vl:2b', baseUrl: process.env.SLIPSTREAM_OLLAMA, hasKey: false, coords: 'auto' }, null);
  const i = await rea().start(target, 'How does it store credentials?', m).finished; console.log('ANSWER', i.answer, i.findings.map((f) => `${f.confidence}: ${f.title} [${f.evidence.length}]`)); expect(i.status).toBe('done'); expect(i.answer?.length).toBeGreaterThan(10); for (const f of i.findings) if (!f.evidence.length) expect(f.confidence).toBe('unknown');
}, 120_000);

test('can be stopped, and refuses a target that is not there', async () => { const r = rea(), { investigation, finished } = r.start(target, 'x y z', null); setTimeout(() => r.stop(investigation.id), 400); expect((await finished).status).toBe('stopped'); expect(() => r.start('C:\\no\\such.exe', 'q', null)).toThrow(/nothing at/); }, 60_000);
