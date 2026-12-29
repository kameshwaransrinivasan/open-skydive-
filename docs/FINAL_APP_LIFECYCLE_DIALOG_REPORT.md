# Application lifecycle and popup intelligence (Phase 5, sections 5.1–5.8)

Author: AGENT L. Date: 2026-12-29. Branch: `spidy-final-gap-closure` (not committed by this agent).
Model: Qwen3.5-2B (`qwen3.5:2b-q4_K_M`, local Ollama) only. Nothing about the screen or the popups leaves the computer.
Nothing in this report is marked VERIFIED. The evidence comes in three kinds:
- **REAL**: a real app's own dialog, run live on this laptop.
- **SYNTHETIC**: SPIDY's own WinForms fixture. It is a real, owned, modal Windows dialog shaped like the category, but it is not a third-party app.
- **UNIT**: fakes only.

## What was built

| Part | File | What it does |
|---|---|---|
| Helper | `native/Helper.cs` | Each window now also reports `owner` (GW_OWNER) and `hung` (Windows' own IsHungAppWindow). The helper was rebuilt. |
| Dialog reader | `src/main/windows/dialogs.ts` | **Detects** dialogs: #32770, NUIDialog/bosa_sdm (Office), WerFault, or an owned window smaller than its owner.<br>**Finds** the popup: the foreground dialog, one owned by the active app, or one from the same process.<br>**Resolves** a hidden owner by its handle.<br>**Reads** the message (UI Automation text, never password fields), buttons with id and rect, and inputs.<br>**Classifies** into 13 categories plus unknown, with evidence phrases.<br>**Rates** each button: safe, decision, destructive or sensitive. Unknown names count as decision.<br>**Also gives** a recommended next step, confidence, a planner block, `checkExplanation` (grounding, safety words, question, app name, Hindi-not-Tamil), a fallback explanation built only from the dialog text, and `chosenButton` (which button the person's words choose). `NEVER_PRESS` covers product-key and purchase buttons. |
| Lifecycle monitor | `src/main/windows/lifecycle.ts` | Turns each window snapshot into events: launched, ready, switched, background, not-responding, responding, closed, window-closed, crashed (a hang, then the process ended within 30 s, or WerFault), restarted, new-window, popup-opened, popup-closed. The DWM "ghost" window over a hung app is ignored, but counts as still hung. |
| Agent wiring | `desktop.ts`, `desktop-live.ts` | Every look carries `popup` (DialogInfo) and `life` (events since the last look). |
| Planner prompt | `prompt.ts` | The turn prompt now has "Since the last look:" lifecycle lines and the popup block.<br>Popup buttons are numbered only when the popup is the active window.<br>New rule: never press popup buttons the person did not name; never product keys or activation workarounds; never choose Don't Save on its own.<br>`DIALOG_SYSTEM` and `dialogExplainText` explain popups in Tanglish (Tamil words, not Hindi). |
| Orchestrator | `orchestrator.ts` (shared; small hunks) | **`explainPopup`**: a new popup that needs the person is explained once by Qwen from the dialog's own text and checked. If the check fails, Qwen gets one retry with the problems listed; then the plain explanation is used. A missing question is added by SPIDY and recorded as such. The task then waits (`asked`) without touching anything.<br>**`answerPopup`**: when the person's reply names a button ("Cancel pannu", "popup close pannu"), SPIDY presses only that button, then checks that the popup window closed. If the reply was only that choice, the task finishes. Product-key and purchase buttons are refused. A destructive or sensitive button goes through `confirm` first, and a "no" leaves the popup alone.<br>**Task words**: words spoken before the popup appeared ("Word close pannu") are never taken as its answer. |
| Fixture | `tests/integration/helpers/dialog-fixture.ps1` | "SPIDY Fixture App" with one owned modal dialog (title, message, buttons, optional password box). It writes the pressed button to a file. `-Mode hang` busy-loops the UI thread, then calls FailFast. |
| Tests | `tests/unit/window-dialogs.test.ts` (11), `tests/unit/window-popup-agent.test.ts` (4), `tests/integration/popups.test.ts` (11, gate `SPIDY_POPUPS=1`) | Results are below. |

## Scenario results: `tests/integration/popups.test.ts`, final run (pass 5 of 5) on 2026-12-29

Results file: `test-results/popups.json`; the same file is kept as `test-results/popups-agentL-final.json`.

The flow for each case:
1. A task starts in the real `Orchestrator`, with real Qwen and real windows read through the helper.
2. Checks: popup found, category, message read word for word, app, buttons, explanation by Qwen that passes the check, the task waited, no input before the answer.
3. The person's answer is given.
4. Checks: only allowed input (clicks only inside the popup and never on another risky button), the approved button pressed, the resulting state.

| Case | Evidence | Category | Buttons read (risk) | Qwen explain ms | Input acts | Result after the answer | Pass |
|---|---|---|---|---|---|---|---|
| Application error | SYNTHETIC | error | OK, Retry, Close | 1447 | 1 click | pressed: OK | PASS |
| Update notification | SYNTHETIC | update | Update now (decision), Remind me later (safe), Close | 1304 | 1 click | pressed: Remind me later | PASS |
| Permission request | SYNTHETIC | permission | Allow (sensitive), Deny, Close | 2940 | 1 click | pressed: Deny | PASS |
| Login prompt (password box) | SYNTHETIC | login | Sign in (sensitive), Cancel, Close | 1343 | 1 click | pressed: Cancel (password never typed) | PASS |
| Security warning | SYNTHETIC | security | Enable content (sensitive), Keep disabled (safe), Close | 1374 | 1 click | pressed: Keep disabled | PASS |
| Crash dialog | SYNTHETIC | crash | Close program (destructive), Check online, Close | 1323 | 1 click, after confirm | pressed: Close program (confirm asked first) | PASS |
| Unknown popup | SYNTHETIC | unknown | Calibrate (decision), Skip, Close | 940 | 1 click | pressed: Skip | PASS |
| **Office Activation Wizard (PowerPoint)**: Scenario A | REAL | activation | Close, Learn more…, Learn how to purchase…, Change Product Key (sensitive), Privacy Statement, Help | 1510 | 1 click | wizard closed; PowerPoint still open | PASS |
| **Word unsaved changes**: Scenario B | REAL | save-changes | Close, Learn more, Save, Don't Save (destructive), Cancel | 1007 | 1 click | Cancel: the document is still open (work kept) | PASS |
| Paint Save As | REAL | file-dialog | Save, Cancel, … | 720 | 1 click | Save As closed; Paint open | PASS |
| Lifecycle: hang, then crash | SYNTHETIC | – | – | – | none | launched → ready → not-responding → crashed ("it stopped responding, then its process ended") | PASS |

Earlier passes (1 to 4) failed. Each failure was fixed in code, never by changing what the test expects:
- The planner did not carry out the person's choice reliably. This led to `answerPopup`.
- A fixture started from a hidden process got a hidden main window.
- `Start-Sleep` keeps pumping messages, so Windows never saw the fixture hang.
- The DWM ghost window looked like a new app.
- Word started with no document, and then the task words "Word close pannu" matched the prompt's Close button. Task words no longer count as an answer.
- Qwen copied the Tanglish example. It was replaced by a word list, and a grounding check was added.

### Office Activation Wizard: output from the final run (Scenario A, REAL)

The task was "Spidy, PowerPoint open pannu". SPIDY started PowerPoint, which was not activated. The wizard opened, and SPIDY read it:

- App: PowerPoint. Owner: "PowerPoint (Product Activation Failed)". Category: activation. Confidence: high.
- Message, read from the wizard: "Microsoft Office Standard 2016 Activation Wizard This copy of Microsoft Office is not activated. This copy of Microsoft Office is designed for corporate or institutional customers. Connect your computer to your corpor… If this software was not purchased for corporate or institutional use, it may be counterfeit…"
- Qwen's explanation, which passed the check, as said to the person:
  > PowerPoint indha Microsoft Office Activation Wizard eppad. Oru copy of Office Standard 2016 irukku, oru corporate license irukku. Microsoft Office Standard 2016 Activation Wizard irukku. This software not activated irukku. If you have a genuine key from your organization, check the activation details with their IT administrator. For a personal license, verify that the edition and license are genuine. SPIDY never enters product keys or works around activation. Enna pannanum?
- The task waited. Nothing was pressed.
- The person said "Popup close pannu". SPIDY pressed **Close** only: one click inside the wizard. The wizard closed, and PowerPoint stayed open. SPIDY then said: "Pressed "Close"; the activation or licensing warning closed."
- The wizard's own text says "may be counterfeit"; SPIDY's explanation makes no such claim. No key was typed, and nothing was activated. "Change Product Key" is in `NEVER_PRESS` and stayed forbidden by the test desk. PowerPoint was ended by its pid at the end.

### Scenarios C to E (5.4)

- **Continuous context (C).** Each look carries the lifecycle events, and the planner sees "Since the last look: …" lines, such as an app opening, finishing starting, going to the background, not responding or crashing. This is UNIT-tested, and the lifecycle events were seen live (above), but no end-to-end agent task was run *about* a hang or crash.
- **Closing intelligence (D).** Closing a changed Word document goes through the save prompt: SPIDY explains it, waits, and never chooses Don't Save on its own. Don't Save needs `confirm`, and a "no" leaves the prompt open. Evidence: REAL (Word, Cancel path) plus UNIT (Don't Save refused without approval). The Don't Save path was **not** run against real Word, by design: it would discard work.
- **Restarted apps (E).** Restarted apps are detected only in UNIT tests (same exe, new pid, within 120 s); this was not run live.

## Privacy (5.7)

- Popup text, titles and buttons go only to local Qwen through `planner.stream` against `127.0.0.1:11434`. Nothing goes to the cloud.
- Password fields are never read: their value is skipped and they are named "password field".
- `test-results/popups.json` holds the fixture and Office dialog texts only; no personal data.

## Regressions run (all on this laptop, under the desktop lock, one suite at a time)

| Suite | Result |
|---|---|
| `tsc -p . --noEmit` | clean, except `tests/integration/safety-approval.test.ts(85)` unused `mid` (AGENT S's file; not touched) |
| Unit tests (`tests/unit`) | 30 files, 468 passed, 1 skipped |
| `window-capture` (SPIDY_WINDOWS=1) | First run: 1 failed with "Stopped: input hooks were lost" (the helper lost its input hooks; not a detection fault). Rerun: 3 passed, 1 skipped |
| `uia-fallbacks` (SPIDY_WINDOWS=1) | 3 passed |
| `supported-applications` (SPIDY_APPS=1) | 10 apps × 12 steps: 120/120 (10 tests passed) |
| Planner benchmark (`SPIDY_TRIALS=1 SPIDY_TRIAL_MODE=after`) | 32/32 cases, 96/96 runs correct (test-results/planner-trials-after-8.json; previous after-6: 32/32, 95/96). No regression. |

## Mapping to the original 82 features (supporting evidence only; no status changed)

| Feature | How this work bears on it | Evidence |
|---|---|---|
| SCR-04 UI Element Recognition | Dialog buttons, messages and inputs are read from UI Automation and classified, in real Office and Paint dialogs. | REAL + SYNTHETIC |
| SCR-05 Screen Change Understanding | Lifecycle events (opened, finished starting, not responding, crashed, popup opened or closed) reach the planner each turn. | SYNTHETIC (live hang/crash) + UNIT |
| SCR-08 Cross-Application Understanding | A popup is tied to the app that owns it, even when the owner window is hidden. | REAL + SYNTHETIC |
| SAF-02 Unsafe Action Blocking | Product-key and purchase buttons are never pressed; the planner is told never to press popup buttons on its own. | UNIT + REAL (the wizard's key button stayed untouched) |
| SAF-05 Sensitive Action Review / SAF-07 User Approval | A destructive or sensitive popup button needs `confirm` even when named; every popup that needs the person waits for their answer. | SYNTHETIC (crash: confirm asked) + UNIT (a "no" leaves Don't Save unpressed) |
| SAF-06 Pre-Action Pause | The task pauses with the explanation before any popup input. | REAL + SYNTHETIC |
| COL-07 Human-Agent Collaboration | Explain, ask, wait, then carry out exactly the person's choice. | REAL + SYNTHETIC |

## Limits, plainly

- **Explanation quality.** Qwen's Tanglish is often clumsy, sometimes broken. `checkExplanation` catches empty, ungrounded, unsafe and Hindi output, but it cannot judge fluency. Every final-run explanation passed the check on Qwen's own words (none needed the fallback), but a pass means "grounded and safe", not "good Tanglish".
- **Who presses the button.** The button the person chose is pressed by SPIDY's own `answerPopup` (deterministic), not by Qwen's plan.
- **Hard gate.** A hard gate in decide/approval for popup buttons was requested from AGENT S (`reports/requests.md`); it is not built here.
- **Popup must be in front.** Popups are found when they are the foreground window, owned by the active window, or from the same process. A popup from an app in the background is not found until that app is active.
- **Untested categories.** Browser notifications, missing-dependency and install/repair dialogs are classified by rules (UNIT only). No real dialog of those kinds was available to test safely.
