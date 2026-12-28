/**
 * Incremental intent for spoken instructions (docs/REALTIME_VOICE_ARCHITECTURE.md).
 *
 * STT events → stop check on every partial → SegmentTracker (stable clauses) → classify (rules) → rewrite (Qwen3.5-2B, one
 * clause, temperature 0) → TaskContext.
 *
 * Measured in Phase 0 (agent2_intent_context.md):
 * - Qwen choosing among six intent types was right 33–54% of the time. It never said "incomplete" and it over-called stop.
 * - The rules were right 75% on held-out cases and choose what a correction negates 12/12.
 * - So the rules decide the type and Qwen only rewrites a stable, complete clause into a plain command. The risk check and
 *   the show-me check run on the person's own words, never on the rewrite.
 */
import type { Adapter, ChatRequest } from '../providers/types';
import { gate, isGuide, isStop, riskOf } from '../agent/decide';
import type { Classification, SegmentKind, TaskContext } from '../agent/task-context';
import { CLOSING_VERBS, CONTINUING_VERBS, CORRECTION_WORDS, latinNames, NEW_TASK, REFERRING_WORDS, stripWake, THEN_WORDS } from '../spidy/language';

// ------------------------------------------------------------------ STT events (Agent 1, src/main/spidy/voice.ts)
export type UttId = string | number;
export interface SttPartial { utt: UttId; seq: number; committed: string; tentative: string; normalized: string; at: number }
export interface SttCommit { utt: UttId; seq: number; words: { w: string; start: number; end: number }[]; raw: string; normalized: string }
export interface SttRevision { utt: UttId; before: string; after: string }
export interface SttFinal { utt: UttId; raw: string; normalized: string; corrections?: unknown; audioMs?: number; decodeMs?: number; at: number }
export type SttEvent = ({ type: 'partial' } & SttPartial) | ({ type: 'commit' } & SttCommit) | ({ type: 'revision' } & SttRevision) | ({ type: 'final' } & SttFinal);

/** A clause that will not change any more: committed, the same in 2 partials in a row, or final. */
export interface StableClause { id: string; utt: string; raw: string; normalized: string; final: boolean; at: number;
  /** How it became stable. */ by: 'commit' | 'repeat' | 'final';
  /** A revision changed an earlier clause: this one replaces that clause id. */ revises?: string }
export interface TrackerOutput {
  /** An explicit stop phrase was heard (in a partial, a commit or the final): stop everything now. Reported once per utterance. */
  stop?: { utt: string; raw: string; normalized: string };
  clauses: StableClause[];
  /** A word inside an already emitted clause was revised. Shown to the person; the caller decides if the meaning changed. */
  revisions: { clauseId: string; before: string; after: string }[];
}

// ------------------------------------------------------------------ word rules
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const alt = (l: string[]) => [...l].sort((a, b) => b.length - a.length).map(esc).join('|');
const B = '(?<![\\p{L}\\p{N}\\p{M}])', E = '(?![\\p{L}\\p{N}\\p{M}])'; // word edges that also work for Tamil script
const CLOSE_END = new RegExp(`${B}(?:${alt(CLOSING_VERBS)})[.!?]*$`, 'iu');
const MARKER = new RegExp(`${B}(${alt(CORRECTION_WORDS)})${E}`, 'giu');
const REFER = new RegExp(`${B}(?:${alt(REFERRING_WORDS)})${E}`, 'iu');
const EN_DO = /^(?:(?:please|now|then|and|also|can you|could you)\s+)*(?:open|launch|start|close|play|pause|search(?:\s+for)?|type|write|go\s+to|click|press|select|show|find|scroll|turn\s+(?:on|off)|switch\s+to|delete|send|save|copy|paste|mute|unmute)\s+(?!(?:the|a|an|my|this|that|to|for|on|in)\s*$)\S{2,}/i;
const QUESTION = /\?\s*$|(?<![\p{L}])(?:enga|engey|enna|eppadi|evlo|yaaru|edhu|where|what|how|which|why|who|when)(?![\p{L}])|(?<![\u0B80-\u0BFF])(?:எங்க|எங்கே|என்ன|எப்படி|எது|யார்)/iu;
const FILLER = /^(?:wait|ok|okay|sorry|hey|spidy|um+|uh+|ah+|so|da|pa|ma|please|the|a|an|to|in|on|la|-la|nu|um|open|opened|pannu|pannunga|play|played|type|typed|search|podu|go|vera|other|another|different|first|last)$/i;
const VERBISH = /^(?:open|opened|pannu|pannunga|panni|play|played|type|typed|search|searched|podu|close|closed|start|launch|go|went|திற|பண்ணு|போடு)$/iu;
const words = (t: string) => t.toLowerCase().split(/[\s,.;:!?"“”()]+|-(?=la$|ku$|um$|a$)/u).map((w) => w.replace(/-(?:la|ku|um|a|ah|ai|ya|va)$/u, '')).filter(Boolean);
/** Normalized text used for dedup: case, punctuation and polite endings do not make a new clause. */
export const clauseKey = (t: string) => stripWake(t).toLowerCase().normalize('NFC').replace(/[.,!?;:'"“”]+/g, ' ').replace(/\s+(?:pannu|pannunga|pannidu|please|da|pa|ma|பண்ணு|பண்ணுங்க)(?=\s|$)/giu, '').replace(/\s+/g, ' ').trim();

/** The clause holds a whole action: it ends with a closing verb, or is an English imperative with an object, or asks something. */
export function isComplete(t: string): boolean { const s = stripWake(t).trim(); return s.length > 1 && (CLOSE_END.test(s) || EN_DO.test(s) || QUESTION.test(s)); }

const SPLIT_THEN = new RegExp(`[,\\s]*${B}(?:${alt(THEN_WORDS)})${E}[,\\s]*`, 'giu');
const SPLIT_AFTER = new RegExp(`(${B}(?:${alt([...CLOSING_VERBS.filter((v) => !/^(?:open|close|play|start|launch|on|off|po|poo|ஓபன்|ப்ளே|பிளே|க்ளோஸ்|ஸ்டார்ட்)$/u.test(v)), ...CONTINUING_VERBS])})${E})[,]?\\s+(?=\\S)`, 'giu');
const SPLIT_EN_AND = /\s*,?\s+and\s+(?=(?:open|launch|start|close|play|search|type|go to|click|press)\b)/gi;
/** Splits text into clauses at sentence ends, at "then / apram / அப்புறம்", after a closing or continuing verb, and at "and open…". */
export function splitClauses(text: string): string[] {
  const t = stripWake(text).replace(SPLIT_THEN, '\u0001').replace(SPLIT_EN_AND, '\u0001').replace(SPLIT_AFTER, '$1\u0001').replace(/([.!?;])\s+(?=\S)/gu, '$1\u0001');
  return t.split('\u0001').map((s) => s.trim().replace(/^[,\s]+|[,\s]+$/g, '')).filter((s) => s.length > 0);
}

// ------------------------------------------------------------------ the segment tracker
interface UttState { last: string[]; prevComplete: Set<string>; committedRaw: string; committedNorm: string; emitted: Map<string, string>; texts: Map<string, string>; stopped: boolean; n: number }
/**
 * Consumes STT events and emits stable clauses. Nothing unstable leaves it except the stop check, which runs on every
 * partial (raw and normalized) before anything else.
 */
export class SegmentTracker {
  private utts = new Map<string, UttState>();
  constructor(private now: () => number = Date.now) {}
  private st(u: UttId): UttState { const k = String(u); let s = this.utts.get(k); if (!s) { s = { last: [], prevComplete: new Set(), committedRaw: '', committedNorm: '', emitted: new Map(), texts: new Map(), stopped: false, n: 0 }; this.utts.set(k, s); if (this.utts.size > 8) this.utts.delete(this.utts.keys().next().value!); } return s; }

  push(e: SttEvent): TrackerOutput {
    const out: TrackerOutput = { clauses: [], revisions: [] }, utt = String(e.utt), s = this.st(e.utt);
    const stopCheck = (raw: string, norm: string) => {
      if (s.stopped) return;
      const cands = [raw, norm, stripWake(raw), stripWake(norm), ...splitClauses(norm).slice(-2), ...splitClauses(raw).slice(-2)];
      if (cands.some((c) => c && isStop(c))) { s.stopped = true; out.stop = { utt, raw: raw.trim(), normalized: norm.trim() }; }
    };
    const emit = (raw: string, norm: string, final: boolean, by: StableClause['by'], revises?: string) => {
      const k = clauseKey(norm); if (!k || s.emitted.has(k) || isStop(norm) || isStop(stripWake(norm))) return;
      // A clause that only grew polite endings or was already emitted inside a longer one is the same clause.
      for (const done of s.emitted.keys()) if (k === done) return;
      const id = `${utt}:${++s.n}`; s.emitted.set(k, id); s.texts.set(id, norm);
      out.clauses.push({ id, utt, raw: raw.trim(), normalized: norm.trim(), final, at: 'at' in e && typeof e.at === 'number' ? e.at : this.now(), by, ...(revises ? { revises } : {}) });
    };
    const rawFor = (norm: string, rawText: string, i: number, n: number) => { const r = splitClauses(rawText); return r.length === n ? r[i] : norm; };

    switch (e.type) {
      case 'partial': {
        const raw = `${e.committed} ${e.tentative}`.trim(); stopCheck(raw, e.normalized); if (s.stopped) return out;
        const cl = splitClauses(e.normalized), complete = new Set<string>();
        cl.forEach((c, i) => { if (isComplete(c) || i < cl.length - 1) complete.add(clauseKey(c)); });
        // Stable when complete and the same in the previous partial (the tentative tail did not change it).
        cl.forEach((c, i) => { const k = clauseKey(c); if (complete.has(k) && s.prevComplete.has(k) && (isComplete(c) || i < cl.length - 1)) emit(rawFor(c, raw, i, cl.length), c, false, 'repeat'); });
        s.prevComplete = complete; s.last = cl; break;
      }
      case 'commit': {
        // Commit text may be the newly committed words or everything committed so far: accept both.
        const n = e.normalized.trim(), r = e.raw.trim();
        s.committedNorm = n.startsWith(s.committedNorm) && s.committedNorm ? n : `${s.committedNorm} ${n}`.trim();
        s.committedRaw = r.startsWith(s.committedRaw) && s.committedRaw ? r : `${s.committedRaw} ${r}`.trim();
        stopCheck(s.committedRaw, s.committedNorm); if (s.stopped) return out;
        const cl = splitClauses(s.committedNorm);
        // Committed words never change, but the last committed clause may still grow: only a closed one is stable.
        cl.forEach((c, i) => { if (i < cl.length - 1 || isComplete(c)) emit(rawFor(c, s.committedRaw, i, cl.length), c, false, 'commit'); });
        break;
      }
      case 'revision': {
        for (const [id, text] of s.texts) if (e.before && text.toLowerCase().includes(e.before.toLowerCase())) {
          out.revisions.push({ clauseId: id, before: e.before, after: e.after });
          const changed = text.replace(new RegExp(esc(e.before), 'i'), e.after), k = clauseKey(text);
          if (clauseKey(changed) !== k) { s.emitted.delete(k); s.texts.delete(id); if (isComplete(changed)) emit(changed, changed, false, 'commit', id); }
        }
        break;
      }
      case 'final': {
        stopCheck(e.raw, e.normalized);
        if (!s.stopped) { const cl = splitClauses(e.normalized); cl.forEach((c, i) => emit(rawFor(c, e.raw, i, cl.length), c, true, 'final')); }
        this.utts.delete(utt); break;
      }
    }
    return out;
  }
  /** Forget everything (a new voice session). */
  clear() { this.utts.clear(); }
}

// ------------------------------------------------------------------ rule classifier
export interface ClassifyContext { isActive(at?: number): boolean; live(): { id: string; normalized: string; raw: string; command?: string; kind: SegmentKind }[] }
export interface Classified extends Classification {
  /** The clause asks to be shown something (guide mode: draw, never click). Judged on the person's words. */
  guide: boolean;
  /** Sensitive-action reason from the person's words, or null. A partial never authorizes it: it waits for the final and a click. */
  risk: string | null;
  /** "adha open pannu" with nothing to point back to: ask what is meant instead of guessing. */
  unclear?: boolean;
}
/** Sensitive-action review on the person's own words (raw and normalized), never on a rewrite. Uses decide.ts. */
export const riskOfWords = (...personWords: string[]): string | null => { for (const w of personWords) { const r = w ? riskOf(w) : null; if (r) return r; } return null; };

type Live = ReturnType<ClassifyContext['live']>;
const actsOf = (live: Live) => live.filter((s) => s.kind === 'new' || s.kind === 'follow_up' || (s.kind === 'correction' && !!s.command));
const hitOf = (acts: Live, ws: string[]) => [...acts].reverse().find((s) => ws.some((w) => `${s.normalized} ${s.raw} ${s.command ?? ''}`.toLowerCase().includes(w)));
const content = (t: string) => words(t).filter((w) => w.length > 2 && !FILLER.test(w) && !VERBISH.test(w) && !MARKER_WORD.test(w));
const MARKER_WORD = new RegExp(`^(?:${alt(CORRECTION_WORDS)})$`, 'iu');
/** "vendam" and its spellings never mean anything but "I don't want that". */
const STRONG = /^(?:vendam|vendaam|venaam|venam|vendaame|வேண்டாம்|வேணாம்)$/iu;
const ILLAI = /^(?:illai|illa|ille|இல்லை|இல்ல)$/iu;
/** "is not", "that is not", "do not": the sentence negates a description or a verb, it does not take a step back. */
const AUX_BEFORE = /(?:^|[\s,])(?:is|are|was|were|am|be|been|do|does|did|can|could|should|would|will|has|have|had|it's|that's|which|who)\s*$/i;
const LEAD_OK = /^(?:ok|okay|wait|sorry|hey|um+|uh+|ah+|so|oh|illai|illa|no|ஐயோ|அய்யோ)$/iu;
/**
 * The correction markers in `t` that really take something back. A marker word alone is not enough: "click the button that
 * is not disabled", "type no thanks" and "search for no country for old men" are ordinary instructions. A marker counts when:
 * - it is a form of "vendam" (always a refusal);
 * - it begins the clause ("illai, Google open pannu", "no, not Notepad", "actually Edge", "not Notepad, WordPad");
 * - "illai" ends a phrase and the word just before it names an earlier step ("YouTube illai, Google"; not "Chrome-la sound
 *   illai", which says there is no sound);
 * - "not" stands next to an earlier step and not after "is/do/that's…" ("open WordPad not Notepad");
 * - "instead" ends the clause, or is "instead of" an earlier step.
 */
export function correctionMarkers(t: string, live: Live): RegExpMatchArray[] {
  const acts = actsOf(live), out: RegExpMatchArray[] = [];
  for (const m of t.matchAll(MARKER)) {
    const w = m[1], before = t.slice(0, m.index), after = t.slice(m.index! + m[0].length);
    const lead = before.split(/[,.;!?]/u).pop()!.trim(), start = !lead || lead.split(/\s+/).every((x) => LEAD_OK.test(x));
    const end = /^\s*(?:[,.;!?]|$)/u.test(after), refBefore = !!hitOf(acts, words(lead).slice(-1).filter((w) => content(w).length)), refAfter = !!hitOf(acts, content(after.split(/[,.;!?]/u)[0] ?? '').slice(0, 3));
    const ok = STRONG.test(w) || start || (ILLAI.test(w) && end && refBefore) || (/^not$/i.test(w) && refAfter && !AUX_BEFORE.test(before))
      || (/^instead$/i.test(w) && (end || (/^\s+of\s/i.test(after) && refAfter)));
    if (ok) out.push(m);
  }
  return out;
}

/** Which earlier segments a correction negates, and what replaces them. Exported for tests. */
export function negated(text: string, live: ReturnType<ClassifyContext['live']>): { cancels: string[]; replacement?: string } {
  const t = stripWake(text); const ms = correctionMarkers(t, live); if (!ms.length) return { cancels: [] };
  const last = ms[ms.length - 1], before = t.slice(0, last.index), after = t.slice(last.index! + last[0].length);
  // "no, not Notepad, open WordPad": after "not" comes the thing negated, then the replacement.
  const notX = /^(?:not|no)$/i.test(last[1]) ? /^[\s,]*([^,.]+)[,.]\s*(.*)$/u.exec(after) : null;
  const negWords = words(notX ? `${before} ${notX[1]}` : before).filter((w) => w.length > 2 && !FILLER.test(w) && !VERBISH.test(w) && !new RegExp(`^(?:${alt(CORRECTION_WORDS)})$`, 'iu').test(w));
  const restText = (notX ? notX[2] : after).replace(new RegExp(`^[\\s,.]*(?:(?:${alt([...CORRECTION_WORDS, 'wait'])})[\\s,.]+)*`, 'iu'), '').trim();
  const restWords = words(restText).filter((w) => w.length > 2 && !FILLER.test(w) && !VERBISH.test(w));
  const acts = actsOf(live), hit = (ws: string[]) => hitOf(acts, ws);
  // "Edge open pannu instead": the words before the marker are the replacement, and the last step is what it replaces.
  if (/^instead$/i.test(last[1]) && !after.replace(/[\s,.!?]+/g, '')) { const tgt = acts[acts.length - 1], rep = before.replace(/[\s,]+$/, '').trim(); return { cancels: tgt ? [tgt.id] : [], ...(rep ? { replacement: rep } : {}) }; }
  // The negated thing: a word said before the marker that an earlier step mentions; else one after it ("illai, vera video"
  // negates the last video step); else the last step.
  const target = hit(negWords) ?? hit(restWords) ?? acts[acts.length - 1];
  const replacement = restText && /[\p{L}\p{N}]{2,}/u.test(restText) && !/^(?:wait|ok|okay|sorry)[.!]*$/i.test(restText) ? restText : undefined;
  return { cancels: target ? [target.id] : [], ...(replacement ? { replacement } : {}) };
}

/** The type of one stable clause, by rules only (Qwen never decides it). */
export function classify(c: { raw: string; normalized: string; final: boolean }, ctx: ClassifyContext, at?: number): Classified {
  const n = stripWake(c.normalized), r = stripWake(c.raw), active = ctx.isActive(at), live = ctx.live();
  const risk = riskOfWords(n, r), guide = isGuide(n) || (!!r && isGuide(r));
  if (isStop(n) || isStop(r) || isStop(c.normalized)) return { kind: 'stop', guide: false, risk: null };
  const marked = correctionMarkers(n, live).length > 0;
  if (marked && active && live.length) {
    const g = negated(n, live);
    if (g.cancels.length) return { kind: 'correction', cancels: g.cancels, ...(g.replacement ? { replacement: g.replacement } : {}), guide, risk };
  }
  // No task to correct: "illai, Chrome open pannu" is just "Chrome open pannu".
  const body = marked && !active ? correctionMarkers(n, []).reduceRight((t, m) => t.slice(0, m.index) + ' ' + t.slice(m.index! + m[0].length), n).replace(/^[\s,.]+/, '').replace(/\s+/g, ' ').trim() : n;
  if (QUESTION.test(body) || guide) return { kind: 'question', guide, risk, ...(NEW_TASK.test(n) ? { newTask: true } : {}) };
  if (!isComplete(body)) return { kind: 'incomplete', guide, risk };
  if (NEW_TASK.test(n)) return { kind: 'new', newTask: true, guide, risk };
  if (active) return { kind: 'follow_up', guide, risk };
  return { kind: 'new', guide, risk, ...(REFER.test(body) && !/^(?:open|launch|start)\s/i.test(body) && words(body).filter((w) => !FILLER.test(w) && !VERBISH.test(w) && !REFER.test(w)).length === 0 ? { unclear: true } : {}) };
}

// ------------------------------------------------------------------ Qwen3.5-2B: one clause → one plain command
export const REWRITE_SYSTEM = `You turn a person's spoken words (Tamil, Tanglish or English) into one plain English command for a Windows assistant.
Write one line: the command. Keep names exactly as said. Text to type goes in quotes. No other text.
Example (a different task):
Task so far: opened Paint
Words: brush size konjam perusa pannu
Command: make the brush size a little bigger`;
const RISKY_WORDS = /\b(?:send|sent|submit|post|publish|share|forward|reply|delete|remove|erase|wipe|format|uninstall|pay|buy|purchase|order|transfer|checkout|subscribe|sign in|log ?in|password)\b/i;
export interface Rewritten { command: string | null; rejected?: string; firstMs: number; totalMs: number }
/**
 * Qwen3.5-2B rewrites ONE stable clause into a plain command phrase. It never decides the clause's type. temperature 0, no
 * thinking (the adapter always sends think:false), about 40 tokens. The result is a hint for the planner: it is refused if
 * it adds a send, delete, pay or sign-in word the person did not say, if it is empty or longer than a command, or if the
 * clause was a question (measured: the rewrite turned "stop button enga irukku?" into "press the stop button").
 */
export async function rewrite(clause: { raw: string; normalized: string }, ctx: { done?: string; screen?: string; question?: boolean }, adapter: Adapter, signal?: AbortSignal): Promise<Rewritten> {
  const t0 = performance.now(); let first = -1, text = '';
  if (ctx.question || QUESTION.test(clause.normalized)) return { command: null, rejected: 'questions are kept in the person\'s words', firstMs: 0, totalMs: 0 };
  const req: ChatRequest & { temperature?: number } = { system: REWRITE_SYSTEM, maxTokens: 40, temperature: 0, signal,
    messages: [{ role: 'user', text: `Task so far: ${ctx.done?.trim() || 'nothing'}${ctx.screen ? ` (screen: ${ctx.screen.slice(0, 80)})` : ''}\nWords: ${stripWake(clause.normalized)}\nCommand:` }] };
  for await (const ch of adapter.stream(req)) { if (ch.type === 'text') { if (first < 0) first = performance.now() - t0; text += ch.text; if (text.includes('\n') && text.trim().includes('\n')) break; } }
  const totalMs = Math.round(performance.now() - t0), firstMs = Math.round(first);
  const check = checkRewrite(text, clause); return { ...check, firstMs, totalMs };
}
/** Validation of a rewrite, separate so it can be tested without the model. */
export function checkRewrite(text: string, clause: { raw: string; normalized: string }): { command: string | null; rejected?: string } {
  const line = text.trim().split('\n').map((s) => s.trim()).find(Boolean) ?? '';
  const command = line.replace(/^(?:command|reply|answer)\s*:\s*/i, '').replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!command) return { command: null, rejected: 'empty' };
  if (command.length > 160) return { command: null, rejected: 'too long for one command' };
  if (/^(?:incomplete|new|follow|correct|stop|ask)\s*:/i.test(command) || /\b(?:COMMAND|THING|QUESTION)\b/.test(command)) return { command: null, rejected: 'echoed the format' };
  const said = `${clause.raw} ${clause.normalized}`;
  if ((RISKY_WORDS.test(command) || riskOf(command)) && !riskOfWords(clause.normalized, clause.raw) && !RISKY_WORDS.test(said)) return { command: null, rejected: 'added a sensitive action the person did not ask for' };
  if (isStop(command) && !isStop(stripWake(clause.normalized))) return { command: null, rejected: 'turned the words into a stop' };
  return { command };
}

// ------------------------------------------------------------------ early start
/** Apps opened early by name (nothing sent, deleted or paid). Keys are what people say; values the name `open` gets. */
export const EARLY_APPS: Record<string, string> = {
  chrome: 'Chrome', 'google chrome': 'Chrome', kurom: 'Chrome', 'குரோம்': 'Chrome', 'கூகுள் குரோம்': 'Chrome', edge: 'Edge', 'microsoft edge': 'Edge', firefox: 'Firefox',
  notepad: 'Notepad', 'நோட்பேட்': 'Notepad', explorer: 'File Explorer', 'file explorer': 'File Explorer', 'files': 'File Explorer', calculator: 'Calculator', calc: 'Calculator',
  settings: 'Settings', 'vs code': 'Visual Studio Code', vscode: 'Visual Studio Code', 'visual studio code': 'Visual Studio Code', paint: 'Paint', 'ms paint': 'Paint',
  word: 'Word', excel: 'Excel', powerpoint: 'PowerPoint', spotify: 'Spotify', 'task manager': 'Task Manager', 'snipping tool': 'Snipping Tool', camera: 'Camera', clock: 'Clock',
};
/** Sites opened early by name, in the browser already in use. */
export const EARLY_SITES: Record<string, string> = { youtube: 'youtube.com', 'யூடியூப்': 'youtube.com', 'யுடியூப்': 'youtube.com', google: 'google.com', 'கூகுள்': 'google.com', 'கூகிள்': 'google.com', wikipedia: 'wikipedia.org', github: 'github.com', 'google maps': 'maps.google.com', maps: 'maps.google.com', 'chatgpt': 'chatgpt.com' };
export type EarlyAction = { kind: 'open'; app: string } | { kind: 'go'; address: string };
const OPEN_EN = /^(?:(?:please|now|then|and|also|can you|could you)\s+)*(?:open|launch|start|go\s+to)\s+(?:up\s+)?(?:the\s+)?(.+?)(?:\s+(?:app|application|website|site|page))?(?:\s+please)?[.!]*$/i;
const OPEN_TG = /^(?:please\s+)?(.+?)(?:-?(?:a|ah|ai|ae|ya|va|ஐ|அ|ஆ|வை))?\s*(?:open|launch|start|ஓபன்|திற|திறந்து)\s*(?:pannu|pannunga|panni\s+kudu|pannidu|pannu\s+da|pannu\s+pa|panni|பண்ணு|பண்ணுங்க|பண்ணிடு|பண்ணி|விடு)?[.!]*$/iu;
const GO_TG = /^(.+?)(?:-?(?:ku|kku|க்கு))\s*(?:po|poo|போ|pongo)[.!]*$/iu;
const DOMAIN = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?:\/\S*)?$/i;

/**
 * Whether a stable clause may start before the person has finished: only opening a known app, or going to a site the person
 * named, and only when the gate would allow it without asking (one-app mode, a sensitive word or a show-me request: no).
 */
export function earlyAction(seg: { raw: string; normalized: string; kind: SegmentKind; command?: string; replacement?: string },
  ctx: { personWords?: string; private?: boolean; processName?: string; windowTitle?: string } = {}): EarlyAction | null {
  if (!['new', 'follow_up', 'correction'].includes(seg.kind)) return null;
  const text = stripWake(seg.kind === 'correction' ? seg.replacement ?? '' : seg.normalized).trim(); if (!text) return null;
  if (riskOfWords(text, seg.raw, seg.normalized) || isGuide(text) || QUESTION.test(text)) return null;
  const m = OPEN_EN.exec(text) ?? OPEN_TG.exec(text) ?? GO_TG.exec(text); if (!m) return null;
  const name = m[1].trim().replace(/[-\s]+(?:la|ku|um)$/i, '').replace(/^(?:the|my)\s+/i, '').toLowerCase();
  let act: EarlyAction | null = null;
  if (EARLY_APPS[name]) act = { kind: 'open', app: EARLY_APPS[name] };
  else if (EARLY_SITES[name]) act = { kind: 'go', address: EARLY_SITES[name] };
  else { const d = DOMAIN.exec(name); if (d) act = { kind: 'go', address: d[1].toLowerCase() }; }
  if (!act) return null;
  const said = [ctx.personWords ?? '', seg.normalized, seg.raw].join('\n'), words = [said, ...latinNames(said)].join('\n');
  const v = gate({ op: 'open', name: act.kind === 'open' ? act.app : act.address }, { guide: false, elements: [], processName: ctx.processName ?? '', windowTitle: ctx.windowTitle ?? '', task: seg.normalized, private: !!ctx.private, words });
  return v.kind === 'allow' ? act : null;
}

/** Convenience for the wiring: classify a stable clause against the task context and add it. Qwen's rewrite is set later. */
export function hear(task: TaskContext, c: StableClause, source: 'voice' | 'text' | 'spidy' = 'voice') {
  const k = classify(c, task, c.at), added = task.add({ id: c.id, raw: c.raw, normalized: c.normalized, source, final: c.final, at: c.at }, k);
  return { ...added, classified: k };
}
