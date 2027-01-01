# Implementation Report (Stage 3) — in progress

Branch `spidy-final-gap-closure` (uncommitted; not committed or pushed — needs owner authorisation).
Basis: IMPLEMENTATION_GAP_BACKLOG.md. Each change is SPIDY's own implementation of behaviour observed in Skydive (Stage 1); no OpenAI code, prompts or assets were copied.

## Done 2026-12-30

### GB-04 (P0 safety) — SPIDY can never act on its own windows — SAF-07, SAF-05, COL-07
`native/Helper.cs`: new `OwnWindow`, `NotOwnPoint`, `NotOwnFront`. `act.click` (before and after the glide), `act.drag` (both ends), `act.scroll` and `act.hold mouse` refuse a point over a window of a SPIDY process. `act.type` and `act.press` refuse while a SPIDY window is in front. New error code `own_window`. Own PIDs come from `main.ts` `syncKeepFocus` (sent at start-up, `main.ts:325`, includes `process.pid`), independent of the Keep Focus setting.
Closes the hole where `RequirePoint` skipped its check when `bound == 0`, which could have let an injected click answer SPIDY's own confirmation.

### GB-01 (P1) — the cursor must reach the target before a click — CMP-02, CMP-03
`Input.Arrive(epoch, x, y)`: after the glide, `GetCursorPos` must be within 1 px of the target. Otherwise the move is re-sent with back-off 10, 20, 40… ms up to 500 ms; then `pointer_not_at_target`. Button-state verification (GetAsyncKeyState after release) was **not** implemented: with swapped mouse buttons, physical and logical state differ, which would risk false failures.

### GB-02 (P1) — every injected event is acknowledged by the hooks — CMP-01, SAF-04
`Hooks.SeenOwn` now counts own events. `Input.Send` waits (≤ 500 ms) until the hooks have seen every own event it injected. If not, it reinstalls the hooks, emits `hooks_lost`, and throws `not_acknowledged`. Releases (`Releasing`, in finally blocks) never throw. The existing 1.5 s watchdog stays.

## Verification — CONFIRMED BY TEST (2026-12-30, this laptop, helper rebuilt with `npm run native`)
| Suite | Result |
|---|---|
| `npx tsc -p . --noEmit` | exit 0 |
| `npx vitest run tests/unit` | 30 files, **473 passed**, 1 skipped |
| `tests/integration/desktop.test.ts` (real mouse/keyboard) | **15/15**, including new "GB-04: SPIDY never clicks, types or presses into its own windows" |
| `tests/integration/stop-latency.test.ts` | passed; stop trigger → last inject p95 0.97 ms (limit 100 ms) |
| `tests/integration/safety-approval.test.ts` (`SPIDY_SAFETY=1`, real input) | **7/7** |

GB-01 and GB-02 run inside every click of these suites. No dedicated fault-injection test exists yet for a forced cursor offset or a lost hook (would need a test-only helper method).

## Done 2026-12-30 (second batch)

### GB-05 — fresh observation after person input — SCR-05, SAF-03, COL-07: **no change needed** (CONFIRMED FROM SOURCE)
`orchestrator.ts:270` `personInput()` aborts the running turn and moves the epoch while observing, thinking or acting (the helper then refuses older actions). `:292` waits for the person, and the next turn starts with `look()` (a new observation). After an approval, `:657` reads the screen again and re-binds the approval.

### GB-06 — no typing while the person holds a key — CTRL-04, CMP-04
`NoPersonModifiers` (used by `type` and agent `press`) now also refuses when any non-modifier key 0x08…0xFE is down that SPIDY does not hold itself. Mouse buttons are skipped. New error `key_held`. Thread-safe `Control.IsHeld`.

### GB-07 — pointer returned after a finished task — CMP-02, COL-07
`Desktop.cursor?()` (optional), implemented in `LiveDesktop` with the helper's `cursor` call. The orchestrator records the cursor when a task starts. When the task finishes `done`, SPIDY acted, and the person gave no input since the start, it glides the pointer back (`act move`, speed 1.5). It is not moved back after a failure, a stop, or a task with no action. No setting was added; it is always on.

### GB-03 — random input tag — SAF-04
`Native.Tag` = `0x53xxxxxx`, random per helper start (was the constant `0x534C5053`).

### Helper restart re-sends own PIDs (found while checking GB-04) — SAF-07, SET-06
CONFIRMED FROM SOURCE: `main.ts:237` restarted a lost helper without calling `syncKeepFocus`, so a restarted helper knew neither SPIDY's own processes (GB-04 protection off) nor the Keep Focus setting. Now `helper.start().then(() => { syncKeepFocus(); … })`. tsc 0, unit 475 passed. A live helper-crash test was not run.

## Verification (after all changes) — CONFIRMED BY TEST, 2026-12-30
| Suite | Result |
|---|---|
| `npm run native` | built |
| `npx tsc -p . --noEmit` | exit 0 |
| `npx vitest run tests/unit` | 30 files, **475 passed**, 1 skipped (new: 2 GB-07 tests) |
| desktop + safety-approval (`SPIDY_SAFETY=1`) + stop-latency, real input, run together | **26/26** (desktop 16 including new GB-04 and GB-06 tests; safety 7; stop 3) |

**Unexplained single failure:** the first combined run of these three suites failed the 3 stop-latency tests with "Stopped: you took over" (the helper saw input not tagged as SPIDY's). Three later runs passed: stop-latency alone 3/3, desktop + stop-latency 19/19, all three together 26/26. The cause was not established. It could have been stray physical input or another input-capable program (see the Stage 1 list), or a defect in the new code that did not reproduce. It stays recorded as **UNEXPLAINED, not reproduced**.

## Stage 4 so far — CONFIRMED BY TEST
- **GB-10 planner benchmark** (`SPIDY_TRIALS=1 npx vitest run tests/integration/planner-trials.test.ts`, 2026-12-30T06:07Z, qwen3.5:2b-q4_K_M via local Ollama, mode `after`, images on, 3 reps): **32/32 cases, 96/96 runs correct** (baseline 11/32; previous report 30/32). Results: `test-results/planner-trials-after.json`. Uses the captured fixtures in `test-results/planner-fixtures` (not re-captured this round).

- **GB-01/GB-02 fault injection:** new test-only helper calls `test.pin` (holds the cursor with SetCursorPos) and `test.dropAck` (hooks ignore SPIDY's events). New tests: a click is refused with `pointer_not_at_target` and nothing is applied; a move is refused with `not_acknowledged`, `hooks_lost` fires, and the hooks are installed again. Desktop suite **18/18**.
- **Supported apps** (normal user): 10/10. From an elevated shell: 0/10 (GB-11).

- **GB-11 warning when started as administrator:** `src/main/windows/elevation.ts` (`whoami /groups`, S-1-16-12288/16384) and a startup notice in `main.ts`. Unit tests 477 passed (2 new).

### GB-12 — refuse windows that run above SPIDY (Skydive SKD-EXT-009 "elevated window" check) — SAF-04, CTRL-01
CONFIRMED BY TEST. Windows' UIPI silently drops input that goes to a higher-integrity process. The helper now reads the integrity level of the target window's process and of its own process (`OpenProcessToken` + `TokenIntegrityLevel`). It refuses with `elevated_window` (and names the window) for click, drag, scroll, hold mouse, type and press. Order of checks: own window → bound window (`off_target`) → integrity. When input is not acknowledged (GB-02) and the window under the cursor or in front runs above SPIDY, the error is `elevated_window`, and the hooks are not reinstalled.
Test "GB-12" (run as a normal user against the auto-elevated Task Manager): the click is refused. In the same run, the existing "click outside the allowed window" test still gets `off_target`.

### GB-01b — clicks carry their own position
CONFIRMED BY TEST. Found by a flaky GB-01 run: the button events had no coordinates, so a program moving the cursor between the arrival check and the press could make the click land elsewhere. Press and release are now sent as `MOVE|ABSOLUTE|button` at the target. GB-01 test: either refused, or the click lands on the target; never elsewhere.

**Runs:** desktop + safety-approval + stop-latency from an elevated shell, **29/29 twice**. GB-12 and off-target as a normal user, 2/2. tsc 0.

## Round 3 — from the live Skydive run L04 (30 Dec)
- **Per-call random input tags (SKD-EXT-005 as observed):** `Tags.Issue/Claim` in `Helper.cs`. Every SendInput call gets a fresh `0x53xxxxxx` tag. The hooks accept it only for as many callbacks as were issued: 2 for a MOVE+button input (L04 shows these produce two callbacks), 1 otherwise. Tags expire after 2 s. New test: a replayed old tag counts as the person taking over.
- **Pointer return in one jump** as Skydive does (`speed: 50`, GB-07).
- **No repeated typing:** a `text:<hwnd>:<text>` ledger key for `type` and `set`. If the same text was already typed into the same window and is still there (window title or a field value; an unreadable field counts as still there), the step is answered "already done, do the next step". If the person cleared a readable field, typing is allowed again. Cause: SPIDY end-to-end "Open Notepad and type Hello World" typed it 8 times and took 93 s, while Skydive needed 12 s and typed once. Unit tests 479 passed (2 new).
- **Test harness fixes:** `qwen-agent.test.ts` and the GB-12 test start Notepad and Task Manager with `stdio: 'ignore'`. Windows 11 Notepad's stub inherited the test's pipe, and `execFileSync` waited forever (one run hung 25 min).
- **Runs:** desktop + safety + stop **30/30 twice**; supported apps (normal user) **10/10**; GB-12 normal user 2/2.
- **Notepad cleanup (owner-approved):** each restored tab was identified and verified by its content. The owner saved their own notes tab (4,609 chars, now `spidy .txt`), and it was left untouched. Five test tabs were closed after a re-check of each one's content.
- **Editor text through TextPattern** (`Helper.cs` UIA snapshot): Windows 11 Notepad's document had no ValuePattern text, so SPIDY saw an empty field. Document/Edit elements now fall back to TextPattern (≤300 chars, never for password fields).
- **Finish when the work is visibly done:** `typedAndSeen()` checks that every text the person asked to type is seen in the window (title or field text). It ends the task as done, and confirmed, in three cases: when the 2B planner only repeats itself, when it says done (instead of the model's YES/NO check), and when it asks a needless question.
- **An earlier mistake on my side:** the first end-to-end reruns used a stale `dist/` build (the app was not rebuilt after the orchestrator changes). Rebuilt with `node scripts/build.mjs` before the measured runs.
- **SPIDY end-to-end "Open Notepad and type Hello World" (qwen-agent test 5, Qwen3.5-2B local), CONFIRMED BY TEST:**
  | Build | Runs | Result |
  |---|---|---|
  | before round 3 | 1 | 93 s, typed 8×, "could not confirm" |
  | dedup + TextPattern + seen-finish | 3 | 12.6 s ✓, 15.4 s ✓, timed out on the question "Did you save?" (typed 1×) |
  | + no needless question | 3 | **24.4 s, 14.1 s, 16.6 s**: all typed once, all "Done … I can see it in …" |
  Skydive L04 (cloud model): about 12 s, typed once.
- **Final regression:** desktop + safety + stop **30/30**; planner benchmark **32/32 cases (95/96 runs)**; unit **481 passed**; tsc 0.

## Pending
Stage 4: GB-08 live "Dey Spidy" retest with the owner's real microphone (one step at a time); 


## Round 4 — mouse, from the live Skydive run L05b (30 Dec)
Compared with Skydive's mouse (D-04…D-08 and L05b). SPIDY already had the move+button batch (GB-01b), the hook acknowledgement and restart (GB-02) and the position back-off (GB-01). Added:
- **M1, swapped mouse buttons** (`Helper.cs` `Physical`): SendInput buttons are physical. With "swap primary and secondary buttons" on (`GetSystemMetrics(SM_SWAPBUTTON)`), SPIDY's left click would have been a right click. Test: `test.swap` → the fixture gets a right click, not Apply.
- **M2, button state settles** (D-06): after a press the button must read as down (`GetAsyncKeyState`, ≤500 ms, otherwise `button_not_down`). After a release it is polled every 2 ms until up, and the release is sent again if it is still down.
- **M3, exact drags**: the press is sent with its own position after the pointer has arrived (`Arrive`), and so is the release at the end point. After a failure the button is released where the pointer is, never dragged further. Test: 5 long drags all end within 3 px.
- **M4, MOVE_NOCOALESCE** on every move, as Skydive sends, so drawing apps get every point.
- **Drawing (new)**:
  - **Targets inside a control**: `#N@x,y` (percent of the control) in `commands.ts`. The orchestrator `point`/`locate` use it.
  - **Canvas visible to SPIDY**: Paint's Group "Using Brush tool on Canvas" was dropped by the helper (no pattern) and ranked low; it is now kept and listed first.
  - **`draw` intent** (`resolve.ts`): rectangle, circle, line, triangle and house, in English and Tanglish ("oru veedu varai"). The resolver offers the tool click and then one drag per shape, as Skydive draws. "Open Paint and draw …" offers `open "Paint"` while no canvas is on screen.
  - **Shape selection**: Paint keeps the last shape selected, and a drag starting inside it moves it. In the first live run the door stroke dragged the walls away, so strokes are now ordered so that none starts inside an earlier shape (unit-tested).
  - **No redraws**: a `drag:<hwnd>:<from>:<to>` ledger key means the same stroke is not drawn twice.
  - **Finish when drawn** (`drewAndSeen`): the task finishes done when every stroke changed the canvas. An unchanged canvas is not reported as drawn.
- **Test harness:**
  - new `paint-agent.test.ts` (SPIDY_PAINT=1), which checks newly drawn dark lines between canvas pictures taken before and after;
  - the supported-apps suite now closes its own Notepad tab before closing the window. Its stale tab, whose folder had been deleted, raised "The system cannot find the path specified" and derailed the next Qwen Notepad run.
  - The detector itself was checked on Skydive's Home.png (900/173 px lines) against a blank image (0/0).
- **SPIDY end-to-end, Qwen3.5-2B local, CONFIRMED BY TEST:**
  | Task | Before | After |
  |---|---|---|
  | "Open Paint and draw a rectangle" | failed after 54 s: no `drag` in the menu, canvas not listed; it clicked tools and typed "Hello" | **4.4 s done**, one stroke, 365×230 px rectangle (`test-results/paint-agent-1.png`) |
  | "Open Paint and draw a home" (Skydive's L05b task) | — | **6.6 s done**: a door, walls and a roof in one turn (`paint-agent-2.png`) |
  Skydive L05b (cloud model) took ≈111 s and drew a coloured, filled house with more detail (windows, chimney, sun, tree, path) and saved it. SPIDY draws an outline house and does not fill colours or save. Saving is left to the person's word ("save it" → Ctrl+S).
- **Final regression:**
  - desktop + safety + stop (elevated) **32/32**;
  - supported apps (normal user) **10/10** twice;
  - qwen-agent **5/6**. Test 6, "Open Chrome and search…", fails as before (E-R18, FEATURE_MATRIX row 22): neither Chrome nor Edge has a Start-menu entry on this PC. See GB-13.
  - planner benchmark **32/32 cases, 96/96 runs**;
  - Paint e2e **2/2**;
  - unit **488 passed**; tsc 0.
- **During cleanup (my side):** one click landed outside Notepad. Notepad was minimized, so the button position UI Automation gave was stale; the click hit whatever was at (695,164), most likely this terminal, with no visible effect. After restoring Notepad, I checked that the window under the point was Notepad before clicking.

## Round 6 — live results after the restart (30 Dec evening)

- **Real mouse and keyboard with Skydive's timing:** desktop + safety + stop (elevated) **32/32**, run twice (before and after the helper change).
- **Paint, coloured house (Skydive L05b task):** first run failed (outline only, then stale ids, dropped clicks, a false stop). Six causes were found and fixed; see `docs/HOME_DRAWING_COMPARISON.md` §6. Final: rectangle **10.0 s**, house **59.2 s**, with all 21 strokes and 14 fills done and 25% of the canvas coloured (Skydive took ≈111 s). Paint e2e **2/2**.
- **Browser fallback (GB-13) and compound requests:** "Open Chrome and search for …" was parsed as a click on a control named "Chrome and search for …", so the model guessed (it opened Notepad).
  - Now "open X and search for Y" and "open X and type Y" open the app first, then search or type exactly the person's words.
  - A Google/Bing/DuckDuckGo results address is opened without asking only when every word of its query is one the person said (`ownSearch`, `decide.ts`). Every other address still asks.
  - If a request would not fit the model's context (4155 of 4096 tokens seen), it is sent again with only the current screen and without the earlier frames.
- **Picture answers:** the model once copied the template text "your answer, one to four sentences". That text is now rejected, and the instruction uses an example about another picture. A bare `done "Answered"` after a real answer keeps the answer as the result.
- **Final regression (30 Dec evening):**
  - qwen-agent **6/6** (first full pass; test 6, Chrome, had failed in every earlier run);
  - supported apps **10/10**;
  - desktop + safety + stop **32/32**;
  - Paint e2e **2/2**;
  - planner benchmark **32/32 cases, 95/96 runs**. The one wrong run: "YouTube open pannu" on the Google page, where the resolver offered the right step `go "youtube.com"`, but the model answered "option 0" and typed instead. This is sampling variation, on a path this round did not change;
  - unit **493 passed**, 1 skipped; tsc 0.
- **Still open:** undo after a drawing mistake; GB-08 "Dey Spidy" live retest and the rest of the microphone round (left for last, as agreed); SCR-02; the live helper-crash test; the unreproduced stop-latency failure.

## Round 7 — window understanding, Skydive parity (30 Dec evening)

Full comparison: `docs/WINDOW_UNDERSTANDING_COMPARISON.md`.
- **What REA shows about Skydive:**
  - it works from screen pictures only. There is no UI Automation or MSAA import, and no GUID or name for either anywhere in the file;
  - capture uses Windows.Graphics.Capture, with the cursor left out of the picture;
  - its window and focus checks use USER32 (`GetGUIThreadInfo`, `WindowFromPoint`, `GetCapture`, `SetWinEventHook`…);
  - it pauses on the lock screen or a UAC prompt, on session lock, on sleep and on display changes;
  - it knows which windows hide themselves from capture.
- **Added to SPIDY:**
  - W1: no input on the lock screen or a UAC prompt; the task waits for the normal desktop;
  - W2: typing stops when the focused field changes;
  - W3: a lock or sleep pauses the task;
  - W4: a display change makes SPIDY pause and look again;
  - W5: windows hidden from capture are reported, and the model is pointed to the control list;
  - W6: SPIDY's panel steps aside when it covers a step;
  - a politely reworded open ("could you bring up the Notepad app?") opens the app.
- **Results:**
  - real input **35/35**; qwen-agent **6/6**; apps **10/10**; Paint **2/2**;
  - planner **32/32 cases, 95/96 runs**;
  - unit **498**; tsc 0.
  - The first run of the end-to-end suites failed 3 tests: Excel's cell editor, SPIDY's panel over a Paint fill point, and a model slip. All three were fixed and re-run.
- **Not tested yet, needs you:** a real lock and unlock (Win+L) during a task; a real change of display scale or monitor.

## Round 8 — browsers, from finding one to working a web page (30 Dec evening)

Full comparison: `docs/BROWSER_COMPARISON.md`.
- **What REA shows about Skydive:**
  - it has no browser commands at all: no tab, URL, address-bar, link or back text in its grammar;
  - "msedge" and "firefox" occur 0 times in the file;
  - its model presses keys it chooses ("Use ctrl for application shortcuts"), and judges every result from the next picture;
  - only its own sign-in uses the browser.
- **Added to SPIDY:**
  - B1: the person's default browser (the Windows https choice) is used when none is open; "open my browser" opens it;
  - B2: tab and page words become the browser's own keys, offered only while a browser is in front: new, close, reopen, next and previous tab; back, forward, reload; Tanglish "pudhu tab", "pinnadi po";
  - B3: a site in a new tab;
  - B4: switching to a tab by its name, and done when that tab is already in front;
  - B5: find on the page;
  - B6: closing a tab needs the person's own "close"; closing the whole window always asks;
  - B7: tab actions are confirmed from the tab strip and the title, not by the model; a reload is reported honestly as not confirmable.
- **New suite:** `tests/integration/browser-agent.test.ts` (SPIDY_BROWSER=1). It uses a real Chrome with a throw-away profile and refuses to run while any browser window is open.
- **Results:**
  - browser **8/8 in 53.5 s**; the first run took 77.6 s, with 1 failure and 3 unconfirmed answers;
  - real input **35/35**; qwen-agent **6/6**; Paint **2/2**; apps **10/10**;
  - planner **32/32 cases, 95/96 runs**;
  - unit **504 passed, 1 skipped**; tsc 0.
- **Not tested yet:** Edge or Firefox as the default browser; spoken browser commands (microphone round).

## Round 9: head-to-head with the real Skydive, in real time (30–31 Dec night)

Full report: `docs/HEAD_TO_HEAD_COMPARISON.md`. Both agents got the same typed tasks, and the same independent checker read the results.
- **Seven everyday tasks:**
  - Skydive: 330.6 s, 4 clean results and 3 with problems (an extra empty tab, a stray tab left in front, and a 147 s stall before Calculator);
  - SPIDY, after this round's fixes: **142.5 s, 7/7**, each confirmed by Windows.
- **Hard painting** (a sunset over mountains with a lake and a tree):
  - Skydive: 126.8 s, a polished illustration;
  - SPIDY: first run failed (opened sunset.com unasked); after the fixes **61.2 s**, every part drawn, but plainer.
- **Fixed:** GB-24 to GB-27 (site-naming safety, typing/Notepad/Calculator/folder plans, refocus and task-app guard, landscape composer).
- **Open:** GB-28 (picture quality: custom colours, no outlines, zoom) and GB-29 (speed on simple tasks).
- **Regression:**
  - real input 35/35; browser 8/8; qwen 6/6 (first run 5/6); Paint 2/2; apps 10/10;
  - planner 32/32 (one earlier run 31/32);
  - unit 513 passed, 1 skipped.

## Round 10: set 2 against the real Skydive, REA architecture report, general fixes (31 Dec)

Reports:
- `docs/SKYDIVE_ARCHITECTURE_REPORT.md`: Skydive's architecture and full feature inventory from REA, each feature mapped to SPIDY with a status;
- `docs/HEAD_TO_HEAD_COMPARISON.md` sections 6–8: set 2, how each agent finds and corrects mistakes, the final runs.

**Set 2, final full run (Skydive / SPIDY):**
- YouTube latest video of a typo-named channel: 41.3 s / **39.1 s**, the same video, both correct;
- house with a car and people: 184.6 s / **67.6 s**; Skydive's picture is more polished;
- a 230-character paragraph: 25.0 s / **9.3 s**;
- five spelling mistakes: 32.4 s / **13.4 s**, all fixed and saved.

**Fixed:** GB-30 to GB-35, all general, not built for one task:
- refocus and resend keys;
- named-window focus;
- checked edits with a retry and a plain failure;
- closing gated in every app;
- browser save/print/open shortcuts refused unless asked;
- the page address read on every look;
- channel name matching;
- browser suggestion filtering;
- waiting while pages load;
- step-aware "done", with the task's own result checked first;
- full-length typing.

Also: the house drawing has larger people (faces, shirts) and a car with a cabin. **Open:** GB-28 (picture quality), GB-36 (features SPIDY lacks).

**Regression on this build:**
- unit 528 passed, 1 skipped;
- real input 35/35; qwen 6/6; apps 10/10; browser 8/8;
- head-to-head 7/7 (77.1 s total vs Skydive 330.6 s); set 2 4/4;
- planner 32/32 (96/96 runs);
- Paint 2/2, after its colour measure was changed from the whole window to the canvas (section 8 of the comparison report).

## Round 11 (31 Dec): the last Skydive features, as shared modules

Report: `docs/ROUND11_UNIVERSAL_PARITY.md`.

**New REA evidence, read only:**
- Skydive auto-pauses a task when the app crashes or the user quits, and resumes it only on request (`ev_d107cf52…`);
- its store tracks the writing process (`writer_pid`, `writer_epoch`; `ev_3167f980…`);
- it checks the display layout before resuming (offset 11459424).

How it detects a crash is UNKNOWN (REA `unk_94add3f8…`).

**Built (universal, any app or task):**
- `agent/progress.ts`: a task cut off by a crash or quit is marked interrupted at startup, and Continue resumes it. The progress notes come from the event log and go to the model's notes, never to the person's words. Resume is refused when the display layout changed.
- `ink`, `underline` and `erase` annotations (`shared/marks.ts`).
- `recorder.ts`: screen recordings on request only, with no audio, the panel left out, written every 2 s, 30 min at most.
- Session search by words, date and state (`shared/session-search.ts`, Sessions page).

**Tests:**
- tsc clean; unit 554 passed, 1 skipped (+26); native and app built; line endings identical.
- **Owner-approved live runs:**
  - new `round11-live.test.ts` 3/3: real recording, ink and erase on the overlay, crash then Continue (8.2 s, Calculator 408);
  - browser 8/8, qwen 6/6 (after the GB-39 fix), Paint 2/2, apps 10/10;
  - real input 33/35 unelevated (the Task Manager test left an elevated window, GB-41); rerun elevated **35/35**.
- Real bug fixed: GB-39, keys refused by `own_window` are now refocused and resent.

**Open:**
- GB-40: recordings have no WebM duration;
- GB-28: picture quality;
- canvas files and selection copy/paste.

## Round 12 (1 Jan 2027): voice and microphone, the last parity round

Full comparison: `docs/archive/VOICE_COMPARISON.md`. It uses Skydive.exe strings only (REA `ev_3739be83…`, `ev_959912d2…`, `ev_a662efa1…`, `ev_6f0bbcb7…`). Skydive's audio was not instrumented (the owner's rule).

**What Skydive does (CONFIRMED BY REA):**
- Esc Esc stops actions, listening and seeing at once.
- It refuses to listen when Windows microphone access is off, and says "or type your request".
- It waits for the microphone after it disconnects or stops sending audio.
- New words interrupt the running command.

**Built:**
- V4 `voice/stop-policy.ts`: Esc Esc, the stop shortcut, the Stop button and closing the session also end a spoken-command session. Esc Esc now works while SPIDY is only listening. A spoken "stop" keeps listening.
- V1 `voice/mic-access.ts`: the three Windows microphone switches (device, user, desktop apps) are checked before listening. In the sidecar, exact digital silence for 4 s while not muted gives one warning.
- V2 `spidy_stt_service.py`: a lost microphone is looked for again for up to 10 s, with the device list re-read, in the same session; the panel says "The microphone is back". Only after that does the sidecar give up.

**Kept different by design:**
- local Parakeet, not a remote model;
- the wake word;
- steering that lets the running step finish;
- the chosen microphone, rather than following the Windows default;
- no microphone in recordings.

**Tests:**
- tsc clean; unit 566 passed, 1 skipped.
- New `stt-mic-recovery.test.ts` runs the real sidecar code with a fake `sounddevice`, so no microphone is opened. First run 3/4: after giving up on a lost device the sidecar did not report `stopped`, a real bug in the new code, now fixed. Then 4/4.
- Real Parakeet replay and wake-dey: 14/14. App built.
- Not run, because they need the owner: the live microphone, Esc Esc, unplugging a microphone, the Windows privacy switch, and the Phase 6 voice steps.
