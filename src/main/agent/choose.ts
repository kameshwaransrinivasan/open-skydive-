/**
 * Grounded next-step choice. resolve.ts turns the newest instruction and the screen into at most three checked options
 * (each a full command line naming a control that exists on this screen, or done when the screen already shows the
 * result). Offered as text inside the free planning prompt, Qwen3.5-2B ignored them in most cases measured on this laptop
 * (docs/PLANNER_BENCHMARK_FINAL_REPORT.md: it wrote `open "Notepad"` with Notepad in front, re-typed a channel address
 * instead of clicking the listed channel link, and so on).
 *
 * So, when options exist, Qwen is first asked one small structured question: which option (JSON `{"option": N}`, schema
 * enforced by Ollama, N = 0 when none fits). The chosen option's lines become the plan; 0, an unreadable reply or an
 * error falls back to the free planning request, which still carries the options as hints. Qwen makes the choice; plain
 * code only built and checked the options. Nothing here runs anything: the chosen lines go through the same parser, the
 * same safety gate (decide.ts) and the same stale-target checks as any planned command.
 *
 * Used by orchestrator.ts (production) and by tests/integration/planner-trials.test.ts (the benchmark) so both measure the
 * same thing.
 */
import { parseLine, type Command } from './commands';
import type { Resolution } from './resolve';

export const CHOICE_SYSTEM = `You choose the next step of a task on a person's Windows computer. You get the task, what is on the screen, and numbered options that were checked against this screen. Reply with JSON only: {"option": N}.
Rules:
- Choose the option that does the person's newest instruction on this screen.
- If an option says the screen already shows the result, choose it: nothing more needs doing.
- Opening an app or a website that is already in front is never right.
- Choose 0 only when no option does the newest instruction.`;

/** A choice among at most three listed options: low temperature for this one short answer only (planning keeps its own). */
export const CHOICE_TEMPERATURE = 0.2;
export const CHOICE_MAX_TOKENS = 20;

export function choiceSchema(r: Resolution): Record<string, unknown> {
  return { type: 'object', properties: { option: { type: 'integer', enum: Array.from({ length: r.candidates.length + 1 }, (_, i) => i) } }, required: ['option'] };
}

/** Whether a choice request is worth making: options exist (an `ask` for an unclear target counts too). */
export const hasChoice = (r: Resolution | null | undefined): r is Resolution => !!r && r.candidates.length > 0;

/** The turn prompt without the hint block and without the closing "Next commands:" line. */
export function choiceBase(turnText: string, hints: string): string {
  let t = hints ? turnText.replace(`\n\n${hints}`, '') : turnText;
  t = t.replace(/\n\nNext commands:\s*$/, '');
  return t;
}

export function choicePrompt(base: string, r: Resolution, instruction: string): string {
  const opts = r.candidates.map((c, i) => `Option ${i + 1}: ${c.why}${i === 0 && r.satisfied ? ' (the screen already shows this is done)' : ''}\n${c.line.split('\n').map((l) => `  ${l}`).join('\n')}`);
  return `${base}

The person's newest instruction: "${instruction.replace(/"/g, "'").slice(0, 200)}"
${r.clarify ? `The screen does not show which one was meant: ${r.clarify}\n` : ''}Options checked against this screen:
${opts.join('\n')}
Option 0: none of these does the newest instruction.

Which option? Reply {"option": N}.`;
}

export interface Choice { option: number; commands: Command[]; line: string }
/** The commands of the option Qwen chose, or null (0, unreadable, or an option whose lines do not parse). */
/**
 * Head-to-head 31 Dec (GB-29): SPIDY asked Qwen to pick even when resolve.ts had one certain step, 1–3 s each time, so
 * Notepad took 11.1 s against Skydive's 5.3 s. A sure step runs without asking: the screen already shows the result, or a
 * deterministic intent (open an app, type, a sum, a folder, a browser key, a site, a search, a drawing plan, save) has one
 * option scoring 0.9 or more, clearly ahead of any other. decide.ts still checks every command before it runs.
 */
const SURE_KINDS = new Set(['open_app', 'go_site', 'type', 'calc', 'folder', 'browser', 'draw', 'search', 'save']);
export function sureChoice(r: Resolution | null | undefined): Choice | null {
  if (!r?.candidates.length || r.clarify) return null;
  const [top, next] = r.candidates;
  if (!(r.satisfied && top.line.startsWith('done ')) && !(SURE_KINDS.has(r.intent.kind) && top.score >= 0.9 && (!next || next.score <= top.score - 0.15))) return null;
  return readChoice('{"option": 1}', r);
}
export function readChoice(reply: string, r: Resolution): Choice | null {
  const m = /"option"\s*:\s*(\d+)/.exec(reply) ?? /^\s*(\d+)\s*$/.exec(reply);
  const n = m ? Number(m[1]) : 0;
  if (!(n >= 1 && n <= r.candidates.length)) return null;
  // Checked lines from resolve.ts, parsed one by one: the model-reply rule that drops a repeated click does not apply
  // (a drawing plan clicks the Fill tool again after each outline; live run 30 Dec lost it).
  const line = r.candidates[n - 1].line, parsed = line.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => parseLine(l)), cmds = parsed.filter((c): c is Command => !!c);
  if (!cmds.length || cmds.length !== parsed.length) return null;
  return { option: n, commands: cmds, line };
}
