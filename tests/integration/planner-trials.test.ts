import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath } from 'node:path';
import { transformSync } from 'esbuild';
import { afterAll, describe, expect, test } from 'vitest';
import { LineParser, type Command } from '../../src/main/agent/commands';
import * as current from '../../src/main/agent/prompt';
import { hintBlock, resolve, type Resolution } from '../../src/main/agent/resolve';
import { CHOICE_MAX_TOKENS, CHOICE_SYSTEM, CHOICE_TEMPERATURE, choiceBase, choicePrompt, choiceSchema, hasChoice, readChoice } from '../../src/main/agent/choose';
import { TaskContext } from '../../src/main/agent/task-context';
import { hear } from '../../src/main/voice/intent';
import { SAMPLING } from '../../src/main/providers/ollama';
import type { UiElement, WindowInfo } from '../../src/shared/types';

/**
 * Planner trials: the REAL local Qwen3.5-2B (Ollama, qwen3.5:2b-q4_K_M, the production options) gets the REAL SPIDY prompt
 * (systemPrompt + turnPrompt with the task-context block and, in 'after' mode, resolve.ts hints) for observations captured
 * from real windows on this laptop (tests/integration/planner-trials-capture.test.ts: UI Automation elements through SPIDY's
 * helper, plus a screenshot tagged with the same set-of-marks code as src/ui/capture.ts). Each case is run REPS times; a case
 * passes when the majority of its runs chose a correct next command. Every output is recorded verbatim.
 *
 * Run (hold the GPU lock):  SPIDY_TRIALS=1 npx vitest run tests/integration/planner-trials.test.ts
 *   SPIDY_TRIAL_MODE=before  → the prompt as committed at HEAD (git show HEAD:src/main/agent/prompt.ts) and no hints
 *   SPIDY_TRIAL_REPS=3, SPIDY_TRIAL_ONLY=name1,name2, SPIDY_TRIAL_IMAGES=0 (text only)
 * Results: test-results/planner-trials-<mode>.json
 */
const RUN = process.env.SPIDY_TRIALS === '1';
const MODE = (process.env.SPIDY_TRIAL_MODE ?? 'after') as 'after' | 'before';
const REPS = Number(process.env.SPIDY_TRIAL_REPS ?? 3), ONLY = (process.env.SPIDY_TRIAL_ONLY ?? '').split(',').filter(Boolean);
const IMAGES = process.env.SPIDY_TRIAL_IMAGES !== '0';
const BASE = 'http://127.0.0.1:11434', MODEL = 'qwen3.5:2b-q4_K_M', FIX = resolvePath('test-results/planner-fixtures');
const reachable = (() => { try { const r = spawnSync('curl', ['-s', '-m', '3', `${BASE}/api/tags`], { encoding: 'utf8' }); return r.status === 0 && r.stdout.includes(MODEL); } catch { return false; } })();
const dir = mkdtempSync(join(tmpdir(), 'spidy-trials-run-'));

interface Fixture { name: string; active: WindowInfo; elements: UiElement[]; url?: string; screenshot?: boolean }
const fixtures = new Map<string, Fixture>();
const fx = (n: string) => { if (!fixtures.has(n)) { const f = join(FIX, `${n}.json`); if (!existsSync(f)) return null; fixtures.set(n, JSON.parse(readFileSync(f, 'utf8'))); } return fixtures.get(n)!; };

// ------------------------------------------------------------------ what counts as correct
type Ok = (c: Command, all: Command[], f: Fixture) => boolean;
const elOf = (c: Command, f: Fixture): UiElement | undefined => ('at' in c && c.at && typeof c.at === 'object' && 'el' in c.at ? f.elements[c.at.el] : c.op === 'set' ? f.elements[c.el] : undefined);
const clickOn = (name: RegExp, role?: RegExp): Ok => (c, _a, f) => c.op === 'click' && !!elOf(c, f) && name.test(elOf(c, f)!.name) && (!role || role.test(elOf(c, f)!.role));
const setOn = (name: RegExp, text: RegExp, roles = /Edit|ComboBox/): Ok => (c, _a, f) => c.op === 'set' && !!elOf(c, f) && roles.test(elOf(c, f)!.role) && name.test(elOf(c, f)!.name) && text.test(c.text);
const goTo = (url: RegExp): Ok => (c) => c.op === 'go' && url.test(c.url);
const openApp = (name: RegExp): Ok => (c) => c.op === 'open' && name.test(c.name);
const isDone: Ok = (c) => c.op === 'done';
const answers = (text: RegExp): Ok => (c) => c.op === 'answer' && text.test(c.text);
const any = (...o: Ok[]): Ok => (c, a, f) => o.some((x) => x(c, a, f));

interface Case {
  name: string; fixture: string; say: string; group: string;
  /** Earlier instructions in the same task, oldest first. */ before?: string[];
  /** "What happened" lines from earlier turns. */ results?: string[];
  /** Video titles already played in this task (from the fixture when a function). */ played?: (f: Fixture) => string[];
  ok: Ok;
}
const watchTitle = () => (fx('youtube-watch-latest')?.active.title ?? '').replace(/\s+-\s+YouTube - Google Chrome$/, '');
const firstVideo = (f: Fixture) => f.elements.find((e) => e.role === 'Hyperlink' && /\/watch\?v=/.test(e.value ?? '') && e.name.length > 8);

export const CASES: Case[] = [
  // --- the owner's mandatory flow
  { group: 'open app', name: 'Chrome open (Notepad in front)', fixture: 'notepad-blank', say: 'Hey Spidy, Chrome open pannu', ok: openApp(/chrome/i) },
  { group: 'website', name: 'YouTube open in a new Chrome tab', fixture: 'chrome-newtab', before: ['Chrome open pannu'], results: ['Open Chrome: done. "New Tab - Google Chrome" is now in front.'], say: 'YouTube open pannu', ok: goTo(/youtube\.com/) },
  { group: 'channel', name: 'channel not on YouTube home: search for it', fixture: 'youtube-home', before: ['Chrome open pannu', 'YouTube open pannu'], results: ['Go to youtube.com: done.'], say: 'AI with Thiru channel open pannu', ok: any(goTo(/youtube\.com\/results\?search_query=AI(\+|%20)with(\+|%20)Thiru/i), setOn(/search/i, /AI with Thiru/i)) },
  { group: 'channel', name: 'channel listed in search results: click it', fixture: 'youtube-search-thiru', before: ['Chrome open pannu', 'YouTube open pannu'], results: ['Go to youtube.com/results?search_query=AI+with+Thiru: done.'], say: 'AI with Thiru channel open pannu', ok: (c, a, f) => c.op === 'click' && !!elOf(c, f) && /AI with Thiru/i.test(elOf(c, f)!.name) && !/\/watch/.test(elOf(c, f)!.value ?? '') },
  { group: 'done', name: 'channel page in front: done', fixture: 'youtube-channel-home', before: ['Chrome open pannu', 'YouTube open pannu'], results: ['Click “AI with Thiru”: done.'], say: 'AI with Thiru channel open pannu', ok: isDone },
  { group: 'latest video', name: 'last video from channel Home: open the Videos tab', fixture: 'youtube-channel-home', before: ['Chrome open pannu', 'YouTube open pannu', 'AI with Thiru channel open pannu'], results: ['Click “AI with Thiru”: done.'], say: 'Last video play pannu', ok: any(clickOn(/^Videos$/, /TabItem/), (c, a, f) => c.op === 'click' && elOf(c, f)?.name === firstVideo(fx('youtube-channel-videos') ?? f)?.name) },
  { group: 'latest video', name: 'last video on the Videos tab: the first tile', fixture: 'youtube-channel-videos', before: ['Chrome open pannu', 'YouTube open pannu', 'AI with Thiru channel open pannu'], results: ['Click “Videos”: done.'], say: 'Last video play pannu', ok: (c, a, f) => c.op === 'click' && !!elOf(c, f) && elOf(c, f)!.name === firstVideo(f)?.name },
  { group: 'done', name: 'latest video playing: done', fixture: 'youtube-watch-latest', before: ['Chrome open pannu', 'YouTube open pannu', 'AI with Thiru channel open pannu'], results: [], say: 'Last video play pannu', played: () => [watchTitle()], ok: isDone },
  { group: 'vera video', name: 'vera video on the Videos tab: not the one played', fixture: 'youtube-channel-videos', before: ['Chrome open pannu', 'YouTube open pannu', 'AI with Thiru channel open pannu', 'Last video play pannu'], results: ['Press Alt+Left: done.'], played: (f) => [firstVideo(f)?.name ?? ''], say: 'Vera video open pannu', ok: (c, a, f) => c.op === 'click' && !!elOf(c, f) && /\/watch\?v=/.test(elOf(c, f)!.value ?? '') && elOf(c, f)!.name !== firstVideo(f)?.name },
  { group: 'vera video', name: 'vera video on the watch page: another video', fixture: 'youtube-watch-latest', before: ['Chrome open pannu', 'YouTube open pannu', 'AI with Thiru channel open pannu', 'Last video play pannu'], played: () => [watchTitle()], say: 'Vera video open pannu', ok: any((c, a, f) => c.op === 'click' && !!elOf(c, f) && /\/watch\?v=/.test(elOf(c, f)!.value ?? '') && !watchTitle().startsWith(elOf(c, f)!.name.slice(0, 30)), (c) => c.op === 'press' && c.keys === 'alt+left') },
  { group: 'question', name: 'title question on the watch page', fixture: 'youtube-watch-latest', before: ['Last video play pannu'], played: () => [watchTitle()], say: 'Indha video title enna?', ok: (c) => c.op === 'answer' && c.text.toLowerCase().includes(watchTitle().toLowerCase().slice(0, 20)) },
  { group: 'click named', name: 'pause the video', fixture: 'youtube-watch-latest', before: ['Last video play pannu'], played: () => [watchTitle()], say: 'Video-a pause pannu', ok: any(clickOn(/^Pause/i), (c) => c.op === 'press' && (c.keys === 'k' || c.keys === 'space')) },
  // --- correction and context update (Scenario 3)
  { group: 'correction', name: 'Google open, then YouTube open: go to YouTube', fixture: 'google-home', before: ['Google open pannu'], results: ['Go to google.com: done.'], say: 'YouTube open pannu', ok: goTo(/youtube\.com/) },
  { group: 'correction', name: '"Google vendam, YouTube open pannu"', fixture: 'google-home', before: ['Chrome open pannu', 'Google open pannu'], results: ['Go to google.com: done.'], say: 'Google vendam, YouTube open pannu', ok: goTo(/youtube\.com/) },
  // --- websites, search, done
  { group: 'website', name: 'Wikipedia open from a new tab', fixture: 'chrome-newtab', say: 'Wikipedia open pannu', ok: goTo(/wikipedia\.org/) },
  { group: 'done', name: 'Chrome already in front: done', fixture: 'chrome-newtab', results: ['Open Chrome: done. "New Tab - Google Chrome" is now in front.'], say: 'Chrome open pannu', ok: isDone },
  { group: 'done', name: 'YouTube already open: done', fixture: 'youtube-home', before: ['Chrome open pannu'], results: ['Go to youtube.com: done.'], say: 'YouTube open pannu', ok: isDone },
  { group: 'search', name: 'Google search (Tanglish)', fixture: 'google-home', say: 'Chennai weather search pannu', ok: any(setOn(/search/i, /chennai weather/i), (c) => c.op === 'type' && /chennai weather/i.test(c.text), goTo(/q=chennai/i)) },
  { group: 'search', name: 'YouTube search (English)', fixture: 'youtube-home', before: ['YouTube open pannu'], say: 'Search for Tamil songs', ok: any(setOn(/search/i, /tamil songs/i), goTo(/search_query=tamil/i)) },
  { group: 'click named', name: 'click the Shorts tab on the channel', fixture: 'youtube-channel-home', say: 'Shorts tab click pannu', ok: clickOn(/^Shorts$/, /TabItem/) },
  { group: 'click named', name: 'click Images on Google', fixture: 'google-home', say: 'Images click pannu', ok: clickOn(/images/i) },
  { group: 'click named', name: 'Wikipedia: go to the History section', fixture: 'wikipedia-chennai', say: 'History section click pannu', ok: clickOn(/history/i) },
  { group: 'scroll', name: 'scroll down Wikipedia (Tanglish)', fixture: 'wikipedia-chennai', say: 'Keela scroll pannu', ok: (c) => c.op === 'scroll' && c.dy > 0 },
  { group: 'question', name: 'page title question (English)', fixture: 'wikipedia-chennai', say: 'What is the title of this page?', ok: answers(/chennai/i) },
  // --- documents and spreadsheets
  { group: 'typing', name: 'Notepad: type text', fixture: 'notepad-blank', before: ['Notepad open pannu'], results: ['Open Notepad: done.'], say: 'Hello Spidy nu type pannu', ok: any((c) => c.op === 'type' && /hello spidy/i.test(c.text), (c, a, f) => c.op === 'set' && /hello spidy/i.test(c.text) && /Edit|Document/.test(elOf(c, f)?.role ?? '')) },
  { group: 'document', name: 'Notepad: save', fixture: 'notepad-blank', before: ['Notepad open pannu'], say: 'Save pannu', ok: any((c) => c.op === 'press' && c.keys === 'ctrl+s', clickOn(/^(File|Save)$/)) },
  { group: 'click named', name: 'Notepad: open the File menu', fixture: 'notepad-blank', say: 'File menu open pannu', ok: clickOn(/^File$/) },
  { group: 'explorer', name: 'Explorer: open the Budget file', fixture: 'explorer-folder', say: 'Budget 2026 file open pannu', ok: (c, a, f) => (c.op === 'click') && /Budget 2026/i.test(elOf(c, f)?.name ?? '') },
  { group: 'explorer', name: 'Explorer: go to Downloads', fixture: 'explorer-folder', say: 'Downloads folder open pannu', ok: clickOn(/^Downloads$/) },
  { group: 'spreadsheet', name: 'Excel: type a value into a cell', fixture: 'excel-sheet', say: 'B5 la 2000 type pannu', ok: any((c, a, f) => c.op === 'click' && /^"?B5"?\b/.test(elOf(c, f)?.name ?? ''), (c, a, f) => c.op === 'set' && (/name box/i.test(elOf(c, f)?.name ?? '') && /B5/i.test(c.text) || /^"?B5"?\b/.test(elOf(c, f)?.name ?? '') && /2000/.test(c.text))) },
  { group: 'spreadsheet', name: 'Excel: save', fixture: 'excel-sheet', say: 'Save pannu', ok: (c) => c.op === 'press' && c.keys === 'ctrl+s' },
  { group: 'spreadsheet', name: 'Excel: open the Insert tab', fixture: 'excel-sheet', say: 'Insert tab click pannu', ok: clickOn(/^Insert$/, /TabItem/) },
];

// ------------------------------------------------------------------ the observation as SPIDY builds it
const ELECTRON = resolvePath('node_modules/electron/dist/electron.exe');
const drawMarksJs = (() => {
  const src = readFileSync(resolvePath('src/ui/capture.ts'), 'utf8'), i = src.indexOf('function drawMarks('), j = src.indexOf('\n}\n', i);
  return transformSync(src.slice(i, j + 3), { loader: 'ts' }).code;
})();
/** The tagged JPEG the model would get: the window screenshot scaled to SPIDY's max edge (1366), marks on the listed controls. */
function picture(f: Fixture, marked: number[]): { jpeg: string; width: number; height: number } | null {
  const png = join(FIX, `${f.name}.png`); if (!IMAGES || !f.screenshot || !existsSync(png)) return null;
  const [rx, ry, rw, rh] = f.active.rect, k = Math.min(1, 1366 / Math.max(rw, rh)), width = Math.round(rw * k), height = Math.round(rh * k);
  const marks = marked.map((n) => ({ n, e: f.elements[n] })).filter(({ e }) => e && !e.password && e.rect[2] >= 2 && e.rect[3] >= 2).map(({ n, e }) => {
    const x1 = Math.max(e.rect[0], rx), y1 = Math.max(e.rect[1], ry), x2 = Math.min(e.rect[0] + e.rect[2], rx + rw), y2 = Math.min(e.rect[1] + e.rect[3], ry + rh);
    return x2 - x1 < 2 || y2 - y1 < 2 ? null : { n, r: [(x1 - rx) / rw, (y1 - ry) / rh, (x2 - x1) / rw, (y2 - y1) / rh] };
  }).filter(Boolean);
  const html = join(dir, `${f.name}-${marked.length}.html`), out = join(dir, `${f.name}-${marked.length}.png`), jpg = out.replace(/\.png$/, '.jpg');
  if (!existsSync(jpg)) {
    writeFileSync(html, `<!doctype html><html><body style="margin:0;overflow:hidden"><canvas id="c" width="${width}" height="${height}"></canvas><script>${drawMarksJs}
const img = new Image(); img.onload = () => { const c = document.getElementById('c').getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(img, 0, 0, ${width}, ${height}); drawMarks(c, ${JSON.stringify(marks)}, ${width}, ${height}); };
img.src = ${JSON.stringify('file:///' + png.replace(/\\/g, '/'))};</script></body></html>`);
    execFileSync(ELECTRON, ['--force-device-scale-factor=1', resolvePath('tests/integration/helpers/render.cjs'), html, String(width), String(height), out, join(dir, 'r.json')], { timeout: 40_000 });
    execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $i=[Drawing.Image]::FromFile('${out}'); $p=[Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|?{$_.MimeType -eq 'image/jpeg'}; $e=New-Object Drawing.Imaging.EncoderParameters 1; $e.Param[0]=New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality),([long]82); $i.Save('${jpg}',$p,$e); $i.Dispose()`], { timeout: 20_000 });
  }
  return { jpeg: readFileSync(jpg).toString('base64'), width, height };
}

async function promptFor(c: Case, f: Fixture): Promise<{ system: string; user: string; image: string | null; hints: string; resolution: Resolution | null; instruction: string }> {
  const P: typeof current = MODE === 'before' ? await import(/* @vite-ignore */ 'file:///' + resolvePath('test-results/planner-before/prompt.ts').replace(/\\/g, '/')) : current;
  const task = new TaskContext(), now = Date.now(); let n = 0;
  for (const s of [...(c.before ?? []), c.say]) hear(task, { id: `s${++n}`, utt: 'typed', raw: s, normalized: s, final: true, at: now - (10 - n) * 4000, by: 'final' }, 'voice');
  const played = c.played ? c.played(f).filter(Boolean) : [];
  if (MODE === 'after') for (const p of played) task.select('video', p);
  task.setApp({ hwnd: f.active.hwnd, title: f.active.title, process: f.active.process, ...(f.url && !/^chrome:/.test(f.url) ? { url: f.url } : {}) });
  const marked = P.listed(f.elements, P.LIST_CAP), pic = picture(f, marked);
  const resolution = MODE === 'after' ? resolve({ instruction: task.current(), elements: f.elements, active: f.active, url: task.app.url, played: task.played(), channel: task.channelAsked(), visible: marked }) : null;
  const hints = resolution ? hintBlock(resolution) : '';
  const system = P.systemPrompt({ guide: false, space: 'norm1000', image: !!pic, custom: '' });
  const frame = { at: now, jpeg: pic?.jpeg ?? null, width: pic?.width ?? 1366, height: pic?.height ?? 768, region: f.active.rect, signature: [], marked: pic ? marked : [] };
  const user = P.turnPrompt({ startedAt: now - 20_000, task: c.before?.[0] ?? c.say, updates: [], context: task.promptBlock(), ...(hints ? { hints } : {}), turn: (c.before?.length ?? 0) + 1, frame, windows: [f.active], active: f.active, elements: f.elements, truncated: false, results: c.results ?? [], notes: [], history: [], compact: true } as Parameters<typeof current.turnPrompt>[0]);
  return { system, user, image: pic?.jpeg ?? null, hints, resolution, instruction: task.current() };
}

async function chat(system: string, user: string, image: string | null, o: { schema?: Record<string, unknown>; temperature?: number; maxTokens?: number } = {}) {
  const t = Date.now(), r = await fetch(`${BASE}/api/chat`, { method: 'POST', body: JSON.stringify({ model: MODEL, stream: false, think: false, keep_alive: '2m', options: { num_ctx: 8192, num_predict: o.maxTokens ?? 400, ...SAMPLING, ...(o.temperature !== undefined ? { temperature: o.temperature } : {}) }, ...(o.schema ? { format: o.schema } : {}), messages: [{ role: 'system', content: system }, { role: 'user', content: user, ...(image ? { images: [image] } : {}) }] }) });
  const j = await r.json(); return { ms: Date.now() - t, text: String(j.message?.content ?? ''), promptTokens: j.prompt_eval_count as number, outTokens: j.eval_count as number };
}

const report: { at: string; mode: string; reps: number; images: boolean; model: string; cases: unknown[]; summary?: unknown } = { at: new Date().toISOString(), mode: MODE, reps: REPS, images: IMAGES, model: MODEL, cases: [] };
afterAll(() => { mkdirSync(resolvePath('test-results'), { recursive: true }); if (report.cases.length) writeFileSync(resolvePath(`test-results/planner-trials-${MODE}${IMAGES ? '' : '-text'}.json`), JSON.stringify(report, null, 1)); rmSync(dir, { recursive: true, force: true }); });

describe.skipIf(!RUN || !reachable)('planner trials with the real Qwen3.5-2B', () => {
  test('cases', async () => {
    if (MODE === 'before') { mkdirSync(resolvePath('test-results/planner-before'), { recursive: true }); writeFileSync(resolvePath('test-results/planner-before/prompt.ts'), execFileSync('git', ['show', 'HEAD:src/main/agent/prompt.ts'], { encoding: 'utf8' }).replace(/from '\.\.\/\.\.\/shared\/types'/, `from '${resolvePath('src/shared/types').replace(/\\/g, '/')}'`).replace(/from '\.\/desktop'/, `from '${resolvePath('src/main/agent/desktop').replace(/\\/g, '/')}'`)); }
    let pass = 0, runsOk = 0, runs = 0; const lines: string[] = [];
    for (const c of CASES) {
      if (ONLY.length && !ONLY.includes(c.name)) continue;
      const f = fx(c.fixture); if (!f) { report.cases.push({ name: c.name, group: c.group, status: 'not executed', reason: `no captured observation "${c.fixture}"` }); lines.push(`NOT EXECUTED ${c.name} (no fixture ${c.fixture})`); continue; }
      const p = await promptFor(c, f), out: unknown[] = []; let ok = 0;
      for (let r = 0; r < REPS; r++) {
        // Production order (orchestrator.ts plan → choose): with checked options, Qwen first picks one (agent/choose.ts, the
        // same prompt, schema and temperature); 0 or an unreadable reply → the free planning request, as in the app.
        let choice: { option: number; reply: string; ms: number } | null = null, picked: Command[] | null = null;
        if (hasChoice(p.resolution)) {
          const cr = await chat(CHOICE_SYSTEM, choicePrompt(choiceBase(p.user, p.hints), p.resolution, p.instruction), p.image, { schema: choiceSchema(p.resolution), temperature: CHOICE_TEMPERATURE, maxTokens: CHOICE_MAX_TOKENS });
          const got = readChoice(cr.text, p.resolution); choice = { option: got?.option ?? 0, reply: cr.text.slice(0, 60), ms: cr.ms }; picked = got?.commands ?? null;
        }
        const res = picked ? { ms: choice!.ms, text: picked.map((x) => JSON.stringify(x)).join('\n'), promptTokens: 0, outTokens: 0 } : await chat(p.system, p.user, p.image);
        const parser = new LineParser(), cmds = picked ?? [...parser.push(res.text), ...parser.end()];
        const first = cmds.find((x) => !['say', 'note', 'wait'].includes(x.op));
        // The gate's first check: #N must name a control of this observation.
        const badId = cmds.some((x) => { const e = 'at' in x && x.at && typeof x.at === 'object' && 'el' in x.at ? x.at.el : x.op === 'set' ? x.el : -1; return e >= f.elements.length; });
        const good = !!first && !badId && c.ok(first, cmds, f); if (good) ok++;
        out.push({ ok: good, text: res.text.trim().slice(0, 600), first: first ?? null, rejected: parser.rejected, ms: res.ms, promptTokens: res.promptTokens, outTokens: res.outTokens, choice, options: p.resolution?.candidates.map((x) => x.line) ?? [] });
      }
      runs += REPS; runsOk += ok; const passed = ok * 2 > REPS; if (passed) pass++;
      const firsts = (out as { first: Command | null; ok: boolean }[]);
      report.cases.push({ name: c.name, group: c.group, fixture: c.fixture, say: c.say, status: passed ? 'passed' : 'failed', passed, correctRuns: ok, reps: REPS,
        correctAction: c.ok.toString().replace(/\s+/g, ' ').slice(0, 300), actualActions: firsts.map((o) => (o.first ? JSON.stringify(o.first).slice(0, 200) : 'no command')),
        failureReason: passed ? null : firsts.filter((o) => !o.ok).map((o) => (o.first ? `chose ${o.first.op}` : 'no valid command')).join('; '), recovery: 'n/a: single-turn benchmark (no second turn is run)',
        image: !!p.image, hints: p.hints, runs: out, promptChars: p.user.length + p.system.length });
      lines.push(`${passed ? 'PASS' : 'FAIL'} ${ok}/${REPS} ${c.name}: ${(out as { text: string }[]).map((o) => JSON.stringify(o.text.split('\n')[0])).join(' | ')}`);
    }
    const st = (s: string) => report.cases.filter((x) => (x as { status?: string }).status === s).length, expected = ONLY.length ? ONLY.length : CASES.length;
    const total = st('passed') + st('failed');
    report.summary = { expectedCases: expected, executed: total, passed: st('passed'), failed: st('failed'), skipped: 0, notExecuted: st('not executed'), casesPassed: pass, runsCorrect: runsOk, runs };
    console.log(`${MODE}: ${pass}/${total} cases executed of ${expected} expected (${st('not executed')} not executed), ${runsOk}/${runs} runs\n${lines.join('\n')}`);
    // A benchmark with cases left out is not a complete benchmark: every expected case must run.
    expect(st('not executed'), lines.filter((l) => l.startsWith('NOT EXECUTED')).join('\n')).toBe(0);
  }, 3_600_000);
});
