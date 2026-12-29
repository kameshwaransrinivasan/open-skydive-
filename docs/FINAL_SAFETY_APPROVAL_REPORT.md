# Final safety and approval report (Phase 2): 28 December 2026

Branch `spidy-final-gap-closure`, uncommitted work on top of `e144c87`. Agent S (safety). Nothing here is marked VERIFIED: that is the acceptance matrix's job, after the owner's physical tests.

## 1. Every path from a planned command to the mouse or keyboard

All planned lines go through `Orchestrator.execute()` (`src/main/agent/orchestrator.ts`). There is one gate, `gate()` in `src/main/agent/decide.ts`, and one ledger (`execution.ts`). The paths:

| # | Path | What reaches the helper | Gate |
|---|---|---|---|
| 1 | Planner line `click #N` / `click x y` | `click` (helper `act`), with `invoke` (UI Automation) as the fallback when the spot is covered | `gate(click)`. A coordinate click is first named with `elementAt()`; if no control is there it is judged as **unnamed**. |
| 2 | `drag` | `drag` | `gate(drag)` |
| 3 | `type "…"` (optionally `#N`) | `click` on #N, then `type` | `gate(type)` |
| 4 | `set #N "…"` | `setValue`; if that has no pattern: `click`, `press ctrl+a`, `type` (the focused field is re-read and a password field refused) | `gate(set)` |
| 5 | `press keys` | `press` | `gate(press)` |
| 6 | `hold` / `release` | `hold`, `release` | allowed (no control is pressed; Stop releases everything) |
| 7 | `scroll` / `move` | `scroll`, `move` | allowed (nothing is pressed) |
| 8 | `open "App"` / web address / `go url` | `desk.open` / `desk.navigate` (focus, Ctrl+L, type, Enter in the browser) | `gate(open)`: only apps by name, web, mail and Settings addresses, a web address not named by the person asks first |
| 9 | `focus "title"` | `focusWindow` | allowed (switching windows presses nothing) |
| 10 | Grounded choice (`choose.ts` option picked by Qwen) | the option's lines, through path 1–9 | same gate |
| 11 | Early start (`Orchestrator.early`, from stable voice words) | `desk.open` / `navigate` only | `gate(open)` with no screen; anything but **allow** waits for the plan |
| 12 | Approval panel focus return (`main.ts`) | `focusWindow` only | no input to a control |

Every path that presses or types is behind the gate. The helper also refuses actions with an old epoch (after Stop, a takeover or a new instruction), clicks outside the bound window (`off_target`), and writing into password fields (`secure_field`).

## 2. What was wrong and what changed

| Gap (before) | Fix (now) | Where |
|---|---|---|
| A control with a blank accessible name was **allowed** (`riskOf('')` is null). An icon-only Send or Delete button passed. | Clicking an unnamed Button, SplitButton, Hyperlink, MenuItem, ListItem, TreeItem, TabItem, CheckBox, RadioButton, Custom, Image, Group, Pane, DataItem, MenuBar or ToolBar asks first. Pressing Enter or Space on a focused unnamed button asks first. | `decide.ts` `PRESSABLE` |
| A coordinate click that landed on a **container** (the window, a pane, the page) borrowed the container's name and passed. | `elementAt()` ignores Window, Pane, Document and TitleBar, so such a click is unnamed and asks first. | `decide.ts` `CONTAINER` |
| An application Windows could not identify (no window in front, or no process) was treated like any other. | `unidentified`: clicks, drags, typing and Enter/Space in it ask first. Scrolling stays allowed. | `decide.ts`; set by `orchestrator.ts` |
| A dialog box's buttons were checked only by their own name, or by warning words in the dialog. "Yes", "OK", "Install" or "Repair" in an unknown dialog passed. | In a dialog (`#32770`), any button except Cancel, Close, Help, Back, Minimize, Maximize, Restore and Show/More details asks first, and so does Enter on such a button or with nothing focused. Typing into a dialog's field stays as before. | `decide.ts` `DIALOG_HARMLESS` |
| An approval was a bare yes. After it, the agent clicked with the **coordinates and element list read before the approval**: a window switch, a renamed control or a moved window in between did not matter. | **Approval binding** (`approval.ts`): the yes is bound to the operation, the exact command, the window (hwnd, pid, process, class, rect), the control(s) (id, role, name, rect), the screen signature, the task and the time. After the yes, the screen is read again. The action runs only if the window, process and class are the same and the control is found again (same id, or same role and name within 24 px; never a guess between two). A coordinate command also needs an unmoved window, the screen may not have changed by more than 25%, the task and command must be unchanged, and the yes must be under **60 s** old. The command's element numbers follow the control to the fresh list. Otherwise the step does not run and the next turn must ask again. | `approval.ts`, `orchestrator.ts` |
| Stable (not yet final) spoken words could lead to a step needing an OK: the voice layer held only clauses whose **words** sounded risky, not steps that became risky from the screen (a blank button, a dialog). | Before asking for an OK, the orchestrator checks the task's spoken clauses in the live task context. While one is not final, the step waits ("still being spoken") for at most 10 s, since a final transcript may never come. `instruct()` no longer drops the first clause's segment, so its stable state is seen. | `orchestrator.ts` |
| A step whose result could not be seen ("done, but nothing visibly changed", "could not be read back") was recorded as **verified** in the task context. | Recorded as unverified (`null`), never as a success. The ledger still says it was sent. | `orchestrator.ts` |

Unchanged and still in force: Send, Delete, Pay, Submit, Publish, Share and account words (English, Tamil, Tanglish) ask first. Password fields are refused (click, type, set) by the gate and by the helper. Also unchanged: the ledger's duplicate keys, Stop (dispatch closes first), epochs, mouse and keyboard takeover, and the helper's release of held keys.

## 3. Tests

### Unit: `tests/unit/safety-approval.test.ts` (new, 19 tests)
- Fail closed: blank-name Send-like and Delete-like buttons (click, Enter, Space), an unknown coordinate target, an unidentified application, unknown dialog controls versus close-only buttons, and password fields.
- Binding: approval holds and follows the control. It is invalidated by a renamed control, a moved control, a missing control, a window switch, a handle reused by another process, a closed window, a screen change, a task change, a different action, and expiry. Coordinate approvals depend on the window not moving, and two identical controls nearby give no guess.
- Ledger: a duplicate step is not re-run, and a failed step is not counted as done.
- Running agent (fake screen):
  - an approved Send runs on the re-read screen;
  - a window switch or a control change after the OK means no click;
  - declining means no action;
  - a blank button or an unidentified app asks first;
  - a stable spoken clause holds the step, and the step asks once the clause is final;
  - Stop while the OK is pending means no action;
  - a takeover ends the steps, with none reported done;
  - a password field is refused.

`tests/unit/decide.test.ts`: the elementAt case now expects a container-only point to be unnamed, and checks that the gate then asks.

Result: `npx vitest run tests/unit`: 29 files, **455 passed**, 1 skipped (another agent's). `npx tsc -p . --noEmit`: clean for these files.

### Live: `tests/integration/safety-approval.test.ts` (new, `SPIDY_SAFETY=1`, under the desktop lock)
The real orchestrator, gate, binding and ledger drive the real helper (mouse, keyboard, UI Automation) against two fixture windows. The planner is scripted, because the gate is under test, not Qwen.

Tests (results in `test-results/safety-approval-live.json`):

1. An approved "Send message" runs once on the screen re-read after the OK.
2. The approved window closed while the person decided: nothing is clicked anywhere, and the second fixture window is untouched.
3. An unknown coordinate target (the click pad, which has no control) asks first; declining clicks nothing.
4. The window moved after a coordinate click was approved: the old position is not clicked.
5. The plan asks to fill a password field: refused, nothing touched.
6. Stop while the OK is pending: the late "Allow" runs nothing.
7. The person takes over while a click is running (its cursor still travelling): the next step never starts, and the step is not recorded as done.

## 4. Results (29 December 2026, this laptop, under the team locks)

| Run | Result | Evidence |
|---|---|---|
| `npx vitest run tests/unit` | 30 files, **473 passed**, 1 skipped | console |
| `npx tsc -p . --noEmit` | clean | console |
| Live `SPIDY_SAFETY=1 tests/integration/safety-approval.test.ts` | **7/7** passed (second run) | `test-results/safety-approval-live.json`, scratchpad `team/agentS-safety-approval.log` |
| Desktop safety suite `tests/integration/desktop.test.ts` | **14/14** | `team/agentS-desktop.log` |
| `stop-e2e` (no Qwen) | 5 passed, 3 skipped (gated) | `team/agentS-stop-e2e.log` |
| `stop-e2e` with `SPIDY_E2E_QWEN=1` (real Qwen3.5-2B) | 7 passed, 1 skipped (the STT sidecar case, gated `SPIDY_E2E_STT`) | `team/agentS-stop-e2e-qwen.log`, `test-results/stop-e2e.json` |
| `stop-latency` | **3/3** | `team/agentS-stop-latency.log` |
| `privacy-audit` (`SPIDY_PRIVACY=1`, built app) | **1/1** | `team/agentS-privacy-audit.log` |
| Planner benchmark (`SPIDY_TRIALS=1 SPIDY_TRIAL_MODE=after`) | **31/32** cases, 94/96 runs | `test-results/planner-trials-after-7.json` |
| Planner benchmark, confirmation rerun | **32/32** cases, 95/96 runs | `test-results/planner-trials-after-7-confirm.json` |

Scratchpad logs are in `C:/Users/kames/AppData/Local/Temp/claude/s/618850707313/scratchpad/team/`.

**First live run (reported, not hidden):** 6/7. In the takeover test, the person's key was sent at a fixed 900 ms, after the first Apply click had already landed: Apply was pressed once. The ledger recorded that click as `unknown` (not `done`), and the second click never ran. The test now sends the key while the click is in flight, and also asserts that the fixture saw no press. That passed.

**Planner benchmark:** the first run after the changes scored 31/32. "Google open, then YouTube open" was right in 1 of 3 runs: Qwen wrote `click #32` / `type "youtube.com"` instead of `go "youtube.com"`. The benchmark loads commands.ts, prompt.ts, resolve.ts, choose.ts, task-context.ts and voice/intent.ts. None of those was changed by this phase. The gate, the approval binding and the orchestrator are not in its path. Agent L's run 13 minutes earlier (`planner-trials-after-8.json`), with the same prompt, scored 32/32. The confirmation rerun scored 32/32. This is Qwen sampling variance on that case, not a regression from this change, so no change was made to the benchmark.

## 5. Limits (honest)

- The live suite uses a scripted planner, so it proves what the agent lets through, not what Qwen chooses. The planner-level behaviour is covered by the benchmark.
- "Screen-state signature" is measured on the frame signature the agent already captures; when no frame signature is available (the live suite sends no picture), only the window, control and task checks apply.
- The 10 s limit on waiting for a final transcript is a judgement: after it, a stable clause counts as finished, so a lost final cannot freeze the agent. The voice layer still holds clauses whose words are risky until final (voice/session.ts), which is unchanged.
- A dialog is recognised by the Windows dialog class `#32770`. Dialogs drawn by apps themselves (web pages, Electron) fall under the other rules: unnamed controls, risky names, and the approval binding.
- Nothing here is VERIFIED: the owner's physical test of a real Send/Delete flow is still needed.
