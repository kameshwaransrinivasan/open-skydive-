# Task memory report (Agent 2)

28 December 2026. Scope:
- Short-term task memory in `src/main/agent/task-context.ts`.
- Intent rules in `src/main/voice/intent.ts`.
- Dispatch in `src/main/voice/session.ts`.

## Changes
| Area | Change | Why |
|---|---|---|
| Verification | `setVerified(actionId, ok \| null, detail)` and `verification(id)`. The last 6 results appear in `promptBlock` as `Checked on the screen: a3 ok (…); a4 NOT done (…)`. A re-check replaces the earlier result, and at most 50 are kept. | Qwen plans follow-ups from what the screen showed, not from what was meant to happen. The orchestrator feeds the results (see the lead hand-off). |
| App and page | `updateApp(partial)` merges, for example a new URL in the same window. `setApp` still replaces. A URL alone now prints `Working in:`. | The current webpage changes more often than the window does. |
| Raw, normalized, command | These were already separate fields. A test now pins them: the gate sees raw and normalized but never Qwen's command. | Required by the design. |
| Correction words | A correction counts only its replacement as the person's words. | "YouTube vendam, Google open pannu" no longer leaves "YouTube" in the gate's words. |
| Tamil-script names | `latinNames()` maps யூடியூப் to youtube, கூகுள் to google, and so on. | "யூடியூப் ஓபன் பண்ணு" now starts youtube.com early and passes the gate's "site the person named" rule. |
| Stop ends the task | After `stopped`, new words start a new task. The duplicate check is skipped for a clause that starts a task. | Before this change, "Chrome open pannu" said again after Stop was dropped as a duplicate, and a follow-up after Stop would have replayed the stopped task's words. |
| Follow-up after done | A follow-up within 2 minutes of done or failed is sent as `update(…, 'append')`, not `instruct`. | `instruct` resets the ledger, so the plan would forget that Chrome and YouTube are open. |
| Prompt cap | `promptBlock` gives up detail in this order: the full text of all but the 3 newest segments, then action lists down to 4, then the oldest one-line segments, then full text down to 1, then actions down to 2. A hard cut is the last resort. | Before, the hard cut chopped the end of the block: running and to-do actions, the app and pending questions. |
| Correction markers | A marker counts in these cases: any form of vendam; a marker that begins a clause; "illai" right after a word naming an earlier step; "not" next to an earlier step and not after is, do or that's; "instead" at the end. | These were taken as corrections before: "click the button that is not disabled", "type no thanks", "search for no country for old men", "is it not working?". |
| Tamil-script verbs | ஓபன், ப்ளே, பிளே, க்ளோஸ், ஸ்டார்ட் close a clause. They do not split a clause after them, which matches open and play. | "யூடியூப் ஓபன்" is now a complete clause. |

## Evidence (unit, `npx vitest run tests/unit`: 226/226 pass, `tsc --noEmit` clean)
**`tests/unit/task-context.test.ts` (6 tests):**
- Raw, normalized and command are kept separate.
- A Tamil-script site counts as named.
- Verification results are recorded, replaced and shown, along with the merged app URL.
- A correction makes pending actions obsolete and leaves done actions as they are.
- Stop starts a new task, done continues the task within 2 minutes, and after 2 minutes a new task starts.
- With 30 long segments, 30 actions with checks, an app, a pending question and a correction, the block is ≤1000 tokens. It still shows the goal, the older steps, the newest step, checks and pending items. At a 300-token cap it stays within 300.

**`tests/unit/intent.test.ts` (8 tests):**
- The owner's flow is classified correctly in Latin and Tamil script.
- One breath splits into 4 clauses.
- The tracker emits each clause once, in order.
- Early starts happen for Chrome and youtube.com, from Tamil script too. The channel and the video are never started early.
- 10 correction forms resolve to the right target.
- 10 ordinary sentences with not, no or illai are not corrections.
- The wake phrase rules hold.

**`tests/unit/voice-session.test.ts`:** the owner flow end to end, corrections, and continuing after done (see `archive/WAKEWORD_INTEGRATION_REPORT.md`).

## Not verified
- Nothing has been checked with the real orchestrator, Qwen or the desktop. In particular, nothing yet feeds `setVerified`: it needs the lead's hook.
- Real token counts come from the 2.8 characters per token estimate measured in Phase 0. Ollama's tokenizer was not checked on the new block.
- The rules are tuned on the cases above. Untested phrasings, especially mixed-script corrections, may still be misread. Measure them on the owner's speech.
- Live owner flow with the microphone: not run (needs the owner).
