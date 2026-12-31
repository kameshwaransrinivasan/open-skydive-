# Round 11: the last Skydive features, built as shared modules

Date: 31 Dec 2026. Branch `spidy-final-gap-closure`, not committed.

**Goal (owner).** Build every Skydive feature into SPIDY in a universal, modular way, not for one app. Compare in real time, then keep improving.

**Starting point.** `docs/SKYDIVE_ARCHITECTURE_REPORT.md` (round 10) is the full REA report of Skydive's architecture and features. Its open item was GB-36: features Skydive ships that SPIDY lacked. This round builds all five of them. Each one is a shared module that works for every app and task.

**Labels:** CONFIRMED BY REA · CONFIRMED FROM SOURCE · CONFIRMED BY TEST · INFERRED · UNKNOWN · NOT TESTED.

## 1. New REA evidence (read only)

All strings come from Skydive.exe, sha256 `ece36075…09f60ee`, found by a read-only keyword scan and confirmed with REA `inspect_file_strings`. Nothing was run, patched or injected.

| Offset | String | Evidence |
|---|---|---|
| 11256272 | "This task was automatically paused because the app crashed. Resume this task on user request." | `ev_d107cf52…` CONFIRMED BY REA |
| 11256368 | "This task was automatically paused because the user quit the app. Resume this task on user request." | `ev_d107cf52…` CONFIRMED BY REA |
| 11256976 | `SkydiveSessions/DiskQueue.swift` | `ev_d107cf52…` CONFIRMED BY REA |
| 11284592–11285104 | SQL over a task store: `writer_epoch FROM state`, `SELECT writer_pid,writer_process FROM history_session WHERE singleton=1`, pending intents with `$.action='resume'` | `ev_3167f980…` CONFIRMED BY REA |
| 11459424 | "Check the display layout before resuming. Start a new task if the original monitor or its geometry changed." | keyword scan (offset), CONFIRMED BY REA string scan |
| 11118192 | "Verify the selected display before resuming." | keyword scan |
| 11627712–11628464 | "If a command fails, all holds are cleared and later lines are skipped … An interrupted command may have partially executed. Completed actions stay in effect." | `ev_05d3ceaf…` CONFIRMED BY REA |
| 12598188 | `SetUnhandledExceptionFilter`, `UnhandledExceptionFilter` (import-name area) | keyword scan; that it is used at run time is INFERRED |

**How Skydive handles a crash (INFERRED from the strings above).**
1. Its store records which process is writing: `writer_pid` and `writer_process`, plus a `writer_epoch`.
2. At the next start it probably sees that the old writer is gone and marks the running task as auto-paused ("app crashed" or "user quit").
3. It resumes **only when the user asks**.
4. Before resuming it checks the display layout.

The exact detection path is **UNKNOWN**. It is recorded as REA unknown `unk_94add3f8…`. Settling it needs a Ghidra xref pass, or a controlled run that the owner approves; neither was done.

## 2. What was built

| # | Skydive feature | SPIDY before | SPIDY now (universal module) | Status |
|---|---|---|---|---|
| R11-1 | Auto-pause on crash or quit; resume on the user's request | Pause and resume only within a running app | `src/main/agent/progress.ts`: at startup, `wasCutOff` finds sessions saved mid-run (crash) or stopped by a quit (`QUIT_REASON`), and `markInterrupted` pauses them with a plain note. The panel says so. **Sessions › Continue** calls `resumeInterrupted`. Nothing is redone without the person. | CONFIRMED BY TEST (unit + live crash test) |
| R11-2 | Progress notes (goal, progress, next) | The turn was rebuilt from the ledger only | `progressNotes` builds goal, follow-ups, steps done and the last problem from the session's own event log, which is saved after every event, so it survives a crash. The resume note goes into the **model's notes**, never into the person's words, so the safety gate (for example "close") still needs the person's own words. | CONFIRMED BY TEST (unit) |
| R11-3 | Check the display layout before resuming | none | Every saved session records `screens` (`displayLayout`). `resumeBlocked` refuses to resume on a changed layout, with a plain reason. | CONFIRMED BY TEST (unit) |
| R11-4 | Ink and erase annotations | box, circle, arrow, label, step, pointer, clear | `ink #A #B…` (one stroke through points on controls), `underline #N`, `erase "label"` / `erase #N` / `erase last`; shared helpers `eraseMark` and `underline` in `src/shared/marks.ts`. Positions still come only from Windows, never guessed. | CONFIRMED BY TEST (unit + real overlay) |
| R11-5 | Screen recordings into a recordings folder | none | `src/main/recorder.ts` `ScreenRecorder` plus `recStart`/`recDrain`/`recStop` in the hidden capture window. It starts only on the person's words ("record the screen", "stop recording"), only with screen consent, and records the display under the pointer at up to 15 fps as WebM. It never records the microphone. The panel is left out (content protection). Chunks are written every 2 s, and it stops by itself after 30 min. Files go to `Documents\SPIDY COMPUTER\Recordings`. | CONFIRMED BY TEST (unit + real 10 s recording) |
| R11-6 | History search by date or item | A list of sessions only | `src/shared/session-search.ts` and a search box on the Sessions page: words (accents ignored), dates (`2026-12-31`, `31/12/2026`, `31 dec`, `today`, `yesterday`) and states (`done`, `failed`, `interrupted`…). | CONFIRMED BY TEST (unit) |

**Not copied, on purpose:**
- Skydive's SQLite store and writer epoch: SPIDY saves the session JSON after every event and allows one app instance (`requestSingleInstanceLock`), which covers the same failure cases.
- `.skydivecanvas` files and selection copy/paste of annotations: SPIDY's overlay marks last 20 s and serve to point things out, so there is nothing worth saving. This is listed as a remaining difference.
- Microphone in recordings: the owner's rule is no audio tools.

## 3. Tests (owner-approved live runs, 31 Dec)

| Check | Result |
|---|---|
| `npx tsc -p . --noEmit` | clean |
| unit, `npx vitest run tests/unit` | **555 passed, 1 skipped** (was 528): 26 in `round11.test.ts`, plus the keyboard retry test |
| line endings | identical |
| **round 11 live**, `SPIDY_R11=1 tests/integration/round11-live.test.ts` (new) | **3/3** CONFIRMED BY TEST |
| · recording | 10 s of the real screen became a WebM file (586 KB; `ffprobe`: VP9, 1920×1080); "Screen recording saved" shown |
| · ink and erase | the real overlay rendered 949 red pixels for `underline`; 0 after `erase #N`; the other mark was kept |
| · crash, reopen, Continue | SPIDY was killed (`taskkill /F /T`) after "Open Calculator". On reopen the session read *paused* with the interrupted note, and the panel said so. Continue finished the task in 8.2 s; Calculator showed "Display is 408". |
| browser (`SPIDY_BROWSER=1`) | **8/8 steps, 1/1**; the first two attempts were refused because qwen test 6's Chrome window was still closing |
| qwen agent | first run 5/6 (test 2: the model wrote only `done "Answered"`, a known model flake); rerun 5/6 (test 5, a **real bug**, see below); after the fix **6/6** |
| Paint | **2/2** (twice) |
| apps | first run 9/10 (one typed letter lost in Notepad: "typed b spidy"); rerun **10/10** |
| real input (desktop + safety + stop) | **33/35**. The 2 failures are the environment: Claude Code was **not elevated** this time. The Task Manager test starts Task Manager, which Windows always runs elevated, and then could not close it. GB-12 then correctly refused input into it, failing the next two tests. **Rerun elevated (owner closed Task Manager and approved the prompt): 35/35** CONFIRMED BY TEST |

**Real bug found and fixed (GB-39).** When SPIDY's own window held the keyboard, a `type` or `press` failed with `own_window` three times, and the task stopped ("SPIDY's own window is in front, so nothing was typed"). The refocus-and-resend logic covered only mouse steps and `focus_changed`. Now, in any app, key steps refused with `own_window` bring the work window forward and send the keys once more (`orchestrator.ts`). Unit test added; qwen agent 6/6 after the fix.

**Known limitation (GB-40).** Chromium's MediaRecorder writes WebM without a duration (`ffprobe` shows `duration=N/A`). The files play, but seeking in some players is coarse.

## 4. Where SPIDY stands against Skydive now

- **Feature inventory:** every row in sections 2.5–2.7 of the architecture report that was "Missing" or "Partial" now has a SPIDY module, except canvas files and selection copy/paste (see above).
- **Speed and accuracy, from round 10, CONFIRMED BY TEST:** SPIDY finished the seven common tasks in 77.1 s against Skydive's 330.6 s. On set 2 SPIDY was faster on all four tasks, and both agents got all four right.
- **Still behind:**
  1. flexibility on unknown tasks (a 2B local model against a remote model with live video, by the owner's rule);
  2. picture polish in Paint (GB-28).
- **Still needs the owner:**
  1. the head-to-head sets against Skydive again on this build;
  2. the planner trials;
  3. the voice tests, last.

## Round 11 head-to-head and the gaps it found (31 Dec, afternoon)

The full table is in `docs/HEAD_TO_HEAD_COMPARISON.md`, section 9. In short, taking Skydive's best run of each task, Skydive took ≈ 821 s for 11 of 12 correct; SPIDY took ≈ 268 s for 12 of 12.

Gaps closed from it (CONFIRMED BY TEST):
- GB-42: the canvas is fitted to the window before drawing;
- GB-43: the panel hides for the rest of the task when no side is free;
- GB-40: recordings carry their duration.

GB-44: Skydive paused itself on its free-trial limit, so the three tasks our driver spoiled use Skydive's earlier runs.
