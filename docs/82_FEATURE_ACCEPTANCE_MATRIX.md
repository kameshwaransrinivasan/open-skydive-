# 82-feature acceptance matrix

> **Status review, 28 December 2026 (owner directive of 27 Dec, night).** The "no speech-to-text" rule below is **reversed**: the owner's existing Parakeet Tamil Kili INT8 STT is kept and improved (incremental voice). Qwen3.5-2B is still the only model. The voice rows were re-assessed against the new code and tests; see "Status changes in this review (28 December 2026)" at the end. Live microphone checks have not been run, so no voice row is VERIFIED.

> **Status review, 27 December 2026 (owner directive).** **Qwen3.5-2B** (`qwen3.5:2b-q4_K_M` through local Ollama) is now the only runtime model. Speech-to-text is prohibited. Gemini, LM Studio, the fallback model and the checking (decider) model are removed. Evidence gathered with Gemini, qwen3-vl or Parakeet no longer counts: it is shown ~~struck~~ as historic, not deleted.
>
> - Every row that was VERIFIED is now TESTED. Its integration logs (23 Dec, 08:40–09:42) predate the current `Helper.cs` and helper binary (11:51), `main.ts` (19:47) and `orchestrator.ts` (23:42). It is promoted again only after the real re-run.
> - On 27 Dec, `npx tsc -p . --noEmit` passes and `npx vitest run tests/unit` passes, 132 of 132 (`U-orchestrator` has 38 tests, not 24).
> - Corrections. The 23 Dec text below says "Ollama is uninstalled"; that was already out of date. On 27 Dec, `ollama --version` reports 0.40.26, and `ollama list` shows no model pulled yet. `C:\SPIDY-STT` and `C:\SPIDY-WakeWord` no longer exist on this computer.
> - Every TESTED row now names its remaining gap (SET-04, SAF-07 and PRI-05 had none).
> - The definitions, IDs, names, UI mappings and source modules are unchanged.

SPIDY COMPUTER 0.2.0, 23 December 2026, on the owner's computer (Windows 11 Home 26200, i5-11400H, 8 GB, RTX 3050 4 GB).

**What the statuses mean here**

- **VERIFIED**: real code, exercised for real on this computer on 0.2.0, with a passing test that checks the result. Real means real Windows input, the real accessibility tree, the real app windows, the real Parakeet and WakeWord engines, or the real REA and Craft Anything.
- **TESTED**: implemented and covered by passing tests, but one real part is not exercised. Usually that part is a model, because none can run on this computer today (Ollama is uninstalled, LM Studio is not installed, there is no Gemini key), or a person's physical input. The gap says which.
- **IMPLEMENTED**: the code is there and was run by hand during development, but no automated test checks it.
- **BLOCKED**: it cannot be verified without something only the owner can provide. The gap says what.

Test files: `U-x` = `tests/unit/x.test.ts`; `I-x` = `tests/integration/x.test.ts`. Logs are in `test-results/`. "0.1.0 E2E" means the same path passed the full agent suite, with a real screen, real input and a local model (qwen3-vl:2b), on the earlier Slipstream build. That suite cannot run on 0.2.0 until a model is installed.

**Totals (28 December 2026, release round):** VERIFIED 0 · TESTED 80 · IMPLEMENTED 0 · IN PROGRESS 1 · BLOCKED 1 · NOT STARTED 0 (82 in all). SET-05 and PRI-03 moved IN PROGRESS → TESTED (see the round notes at the end).

_Before this round (28 December 2026 review): TESTED 78 · IN PROGRESS 3 · BLOCKED 1._

_27 December 2026: VERIFIED 0 · TESTED 67 · IMPLEMENTED 0 · IN PROGRESS 2 · BLOCKED 13 · NOT STARTED 0._

_Historic: the totals of 23 December 2026 were VERIFIED 26 · TESTED 54 · IMPLEMENTED 0 · BLOCKED 2 · NOT STARTED 0 (82 in all; updated 23 December 2026 after the forensic pass: TXT-03, TXT-04, CTRL-06, CTRL-09 and PRI-03 moved from IMPLEMENTED to TESTED with new tests)_

**UI scope cleanup (23 December 2026, evening):** the columns now match the spec: a **UI Mapping** column was added, and the source and how it works share one **Source Module** cell. No ID, name, status or evidence changed. The main window now has only Work, Sessions and Settings, so every UI mapping points at those or at the panel and overlay. REA and Craft Anything run inside a Work task (see `docs/UI_SCOPE_AUDIT.md`). They are infrastructure, not rows of this matrix. Since this matrix was written, Ollama 0.40.25 with `qwen3-vl:2b-instruct` has been installed and chosen as the main model. Rows whose gap is "a model" may be promoted from the model runs in TEST_REPORT (rows 7 and 7d). This cleanup did not change any status: promotion is a separate review, row by row.

Most TESTED rows need one thing to become VERIFIED: a model that can run here, or a physical test by the owner. Neither can be done by this agent alone. See TEST_REPORT, "Tests for you".

## Voice

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| VOI-01 | Live Microphone Input | TESTED | Panel microphone button; Settings › Voice › Microphone | `sidecars/spidy_stt_service.py` (WASAPI capture, energy VAD), `spidy/voice.ts` `SpidyStt`, `main.ts` `listen` — The owner's Parakeet Tamil Kili INT8 engine in its own sidecar process. The microphone is open only between start and stop. | `U-stt-client` (start, device, end of speech, mute, stop, crash restart); `I-stt-replay` (real Parakeet engine, owner's recordings at real-time pace, microphone not opened) runs the same audio path as the microphone | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md`, row V1. The device was not opened this session. |
| VOI-02 | Real-Time Voice | TESTED | Panel: live partial words while you speak | `spidy_stt_service.py` chunked rolling window (1 s chunk, 6 s back, 2 s ahead; not native streaming), `voice/session.ts` `heard`, `ui/panel.tsx` live text — Committed words, then the tentative tail dimmed. | `I-stt-replay` (real Parakeet engine, owner's recordings at real-time pace, microphone not opened): first partial 735–922 ms after speech starts, step 201–444 ms mean, committed text only grows, final 184–729 ms | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md`, rows V1, V6 |
| VOI-03 | Natural Language Commands | TESTED | Panel microphone or wake word → Work task | `voice/intent.ts` (stable clauses, rule classifier), `voice/session.ts` → `orchestrator.ts` `instruct/update` — Rules decide the type; Qwen3.5-2B plans from the person's raw and normalized words. | `I-stt-replay` (real Parakeet engine, owner's recordings at real-time pace, microphone not opened) "real STT events become one task through the voice session"; `U-voice-session` (9 tests) | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md`; the real orchestrator with Qwen3.5-2B on spoken input not run |
| VOI-04 | Early Action Execution | TESTED | Panel status “Started early: opened …” | `voice/intent.ts` `earlyAction`, `orchestrator.ts` `early()` — Only opening a known app or going to a site the person named, through `gate()` and the ledger. Risky words wait for the final. Settings › Voice › Start safe steps. | `U-voice-session` "step by step…", "risk … waits for the final", "early start can be turned off" | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md`, rows V1, V5 |
| VOI-05 | Voice Interruption | TESTED | Say “stop” (panel, wake word session) | `voice/intent.ts` `SegmentTracker` stop check on every partial, commit and final; `voice/session.ts` → `stopAll`; `spidy/language.ts` `isStopPhrase` — Only explicit stop phrases stop; "vendam" is a correction. | `U-voice-session` "stop in a partial stops at once"; `U-spidy` stop phrases; epoch stop in `I-desktop` (CTRL-01, SAF-08) | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md`, row V4 (spoken stop latency not measured) |
| VOI-06 | Voice Follow-up | TESTED | Speak again during a task (panel) | `voice/session.ts` → `orchestrator.ts` `update('append')` — A follow-up joins the running task; the running step finishes first. The ledger stops repeats. | `U-voice-session` "the next joins it as a follow-up"; `U-orchestrator` "new words join the running task" | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md`, rows V2, V3 |
| VOI-07 | Microphone Mute | TESTED | Panel mute button; tray › Mute microphone | `main.ts` `setMute`, `spidy/voice.ts` `mute` — Mute sends silence to the STT sidecar (the stream stays open, so unmuting is instant) and pauses the wake word. Panel and tray; kept across restarts. | `U-stt-client` "load, start, typed events, mute and stop" | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md`, row V7. The wake-word half needs its engine, which is absent. |
| VOI-08 | Voice Session Control | IN PROGRESS | Panel microphone on/off; wake word; Settings › Voice | `main.ts` `listen`/`wakeSync`, panel microphone button, `spidy/voice.ts` `start({mode})`/`setListenMode`, `voice/session.ts` wake session — Start and stop from the panel microphone. With the wake word on, “Spidy” / “Hey Spidy” is spotted in the owner's STT transcripts (wake mode, VAD-gated, one microphone owner); the words after the wake phrase are kept, and the session closes 15 s after the last speech or SPIDY action. Not built: starting voice from the keyboard shortcut. | `U-voice-session` wake tests (wake phrases, ignored phrases, post-wake words, quiet timer, stop always works); `I-stt-replay` wake-mode replay and wake→command handoff on the owner's recordings | Shortcut start not built. Wake spotting is transcript-based (no separate wake engine on this computer); false-wake and miss rates on the live microphone not measured (needs the person) |

## Text

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| TXT-01 | Text Commands | TESTED | Panel text box; Work › task box | `ui/panel.tsx`, `orchestrator.ts` — Panel text field → `instruct()` | `U-orchestrator` (38 tests, scripted model); `I-ui` refuses without consent; ~~0.1.0 E2E "a typed instruction makes the model press a real button" (qwen3-vl)~~ (historic: no longer counts under the 27 Dec directive) | Qwen3.5-2B end-to-end run |
| TXT-02 | Text Follow-up | TESTED | Panel / Work text box during a task (“Add to or change the current task”) | `orchestrator.ts` — The same joining path as VOI-06 | `U-orchestrator` "new words join…" | Qwen3.5-2B end-to-end run |
| TXT-03 | Voice-to-Text Switching | TESTED | Panel: type while voice is on | `voice/session.ts` `typed` — Typed words take the same path as spoken ones from the classifier on, in the same task and context. | `U-voice-session` "typed words go the same way"; `U-orchestrator` "TXT-03 / TXT-04" | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md` |
| TXT-04 | Text-to-Voice Switching | TESTED | Panel: microphone after typing | `voice/session.ts`, panel microphone button — Speaking after typing continues the same task context. | `U-voice-session`; `U-orchestrator` "TXT-03 / TXT-04" | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md` |
| TXT-05 | Live Task Steering | TESTED | Work › Send while a task runs; panel text box | `orchestrator.ts` — The stream is aborted and the plan rebuilt from the original task plus the change | `U-orchestrator` "new words join…", "a needless open does not throw away the rest" | Qwen3.5-2B end-to-end run |
| TXT-06 | Natural Language Understanding | TESTED | Panel / Work task box | `agent/prompt.ts`, `spidy/language.ts` — The prompt tells the model to understand Tamil, Tanglish and English and answer in the person's language. Local rules cover stop, show-me and open in all three. | `U-spidy` (show-me, open, stop in Tamil and Tanglish) | Understanding beyond the local rules: Qwen3.5-2B end-to-end run (Tamil and Tanglish not yet shown with Qwen3.5-2B) |

## Screen

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| SCR-01 | Screen Capture | TESTED | Footer “Screen is being read”; Settings › Privacy › See my screen | `ui/capture.ts`, `agent/desktop-live.ts` — Chromium desktop stream (Windows Graphics Capture underneath), with frames taken on demand. Password boxes are blacked out and SPIDY's own windows left out. | `I-agent` "captures the real screen, blacks out the password, and leaves our own panel out" and "one app only": both pass on 0.2.0 (observe 2.2 s), `test-results/capture.log` | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| SCR-02 | Live Screen Video | BLOCKED | Footer “Screen is being read” during a task | `ui/capture.ts`, `agent/desktop-live.ts`, `providers/ollama.ts` — Local capture runs continuously, and changes are tracked with a 96×54 signature. **The model receives sampled frames, one JPEG per planning turn, as Ollama `images`, not video.** `agent/video.ts` builds ordered, timestamped frame segments with computed change notes, measured on Qwen3.5-2B (`docs/LIVE_VIDEO_REPORT.md`) but not yet used by the running agent. | Unit and integration tests of capture and settle; `U-video`; `I-qwen-video` (frames as images: 58 requests in 60 s on the real screen, median 528 ms; change order 16/24 steps with change notes, 4/24 from pictures alone) | Qwen3.5-2B through Ollama takes images, not a video stream. "Video" can only be sampled frames sent as images, which is what SPIDY does today: one frame per planning turn. Continuous viewing is not implemented. ~~Gemini Live API path and key~~ (historic: no longer counts under the 27 Dec directive). Skydive streams “a live video feed of the entire desktop” (blog). |
| SCR-03 | Visual Understanding | TESTED | Work task log (what the model saw) | `orchestrator.ts`, providers — A frame plus the control list are sent to a vision model | `U-providers`: an image reaches Ollama in the right format (scripted server); ~~the Gemini and LM Studio image cases, and 0.1.0 E2E (qwen3-vl)~~ (historic: no longer counts under the 27 Dec directive) | Qwen3.5-2B end-to-end run with screen pictures (vision) |
| SCR-04 | UI Element Recognition | TESTED | Work task log; on-screen pointer targets | `native/Helper.cs` (UI Automation) — Menus, buttons, fields and lists come from the accessibility tree with role, name, position and value. Password values are never read. | `I-desktop` "sees the controls, and never the password" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. Also: Apps with no accessibility tree fall back to coordinates |
| SCR-05 | Screen Change Understanding | TESTED | Work task log (“the screen changed”) | `desktop-live.ts` `settle`, `orchestrator.ts` — Signature difference after each action; fields are read back. "No change" twice → the command is refused. | `U-orchestrator` "does not repeat an action that has no effect", "a done straight after a failure is challenged" | Qwen3.5-2B end-to-end run |
| SCR-06 | Time-Aware Observation | TESTED | Work task log timestamps | `orchestrator.ts` (results, events with times) — Each turn gets the ordered history of actions and their outcomes | `U-orchestrator` | Qwen3.5-2B end-to-end run |
| SCR-07 | Real-Time Visual Feedback | TESTED | On-screen overlay and pointer companion | `orchestrator.ts`, `ui/panel.tsx` — Each step is said in the panel as it runs, with result and errors | `U-orchestrator`; `I-ui` | Qwen3.5-2B end-to-end run |
| SCR-08 | Cross-Application Understanding | TESTED | Work task log across apps; Settings › Privacy › What it may look at | `desktop-live.ts` (window list), prompt — Open windows and the active one are named to the model, except in one-app mode | `U-orchestrator` "one app only…" | Qwen3.5-2B end-to-end run |

## Computer control

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| CMP-01 | Mouse Control | TESTED | On-screen companion pointer; Settings › Control › Mouse speed | `Helper.cs` `Input` (SendInput) — A human-like path at the set speed | `I-desktop` "left, double and right click", "drags" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| CMP-02 | Cursor Control | TESTED | On-screen companion pointer | `Helper.cs`, `orchestrator.ts` — The real cursor moves on its own; positions are asked for again just before the click | `I-desktop` (moves at speeds 0.15–4, takeover test) | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| CMP-03 | Clicking | TESTED | Work task log | `Helper.cs` — Left, double and right clicks, limited to the intended window | `I-desktop` "left, double and right click", "a click outside the allowed window is refused" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| CMP-04 | Typing | TESTED | Work task log | `Helper.cs` — Unicode typing at human speed, plus accessibility setValue | `I-desktop` "types unicode text… lands exactly" ("Zoë & Ravi ₹42"), "sets a field through accessibility", "shortcut" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. Also: Tamil typing not tested separately (the same Unicode path) |
| CMP-05 | Scrolling | TESTED | Work task log | `Helper.cs` — Wheel at a point | `I-desktop` "scrolls the list" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| CMP-06 | Application Navigation | TESTED | Work task log (“Open …”) | `desktop-live.ts` `open`/`focus`, `agent/prompt.ts` (`open "Name"`) — The model asks for an app by name with `open "Name"`; there is no model-free shortcut any more (`plainOpen` was removed in 0.3.0). An app already open is focused, not opened again. | `U-spidy`, `U-orchestrator`; 0.1.1 hand test "Open Notepad" 4.4 s | Not repeated on 0.2.0 by hand |
| CMP-07 | Cross-App Execution | TESTED | Work task log | `orchestrator.ts` — Focus and open commands across windows in one session | `U-orchestrator` | Qwen3.5-2B end-to-end run |
| CMP-08 | Automated Editing | TESTED | Work task log | `orchestrator.ts`, `Helper.cs` — Typing, setValue, shortcuts and drags in any app | `I-desktop` (input); ~~0.1.0 E2E "it fills in a field" (qwen3-vl)~~ (historic: no longer counts under the 27 Dec directive) | Documents, spreadsheets and design apps: Qwen3.5-2B end-to-end run |
| CMP-09 | Task Execution | TESTED | Work › Start; panel | `orchestrator.ts` — Observe → plan → gate → act → settle → verify. A `done` is challenged after a failure. When actions were taken, Qwen3.5-2B itself checks the final screen against the task (YES / NO); without a YES the answer says it could not be confirmed. | `U-orchestrator` 38 tests (scripted model); ~~0.1.0 E2E (qwen3-vl)~~ (historic: no longer counts under the 27 Dec directive) | Qwen3.5-2B end-to-end run. (The separate checking model and the fallback model were removed in 0.3.0; Qwen3.5-2B does the check itself.) |

## Overlay and drawing

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| VIS-01 | Screen Overlay | TESTED | Full-screen overlay window | `ui/overlay.tsx`, `main.ts` — A transparent, click-through, always-on-top window per display, left out of captures | `I-ui` "overlay on the real desktop windows…" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. Also: Several displays not tested (only one connected) |
| VIS-02 | Text Overlay | TESTED | Overlay text labels | `overlay.tsx` (`label`) — A note at a point | `I-ui` overlay test | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| VIS-03 | Drawing | TESTED | Overlay drawings | `overlay.tsx` (`box`, `line`) — Outlined boxes with labels | `I-ui` overlay test | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| VIS-04 | Annotations | TESTED | Overlay notes and step numbers | `overlay.tsx` (`label`, `step`) — Labelled controls, numbered steps | `I-ui` overlay test | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| VIS-05 | Circle Highlight | TESTED | Overlay circle | `overlay.tsx` (`circle`) — A circle round a control | `I-ui` overlay test | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| VIS-06 | Pointer Guidance | TESTED | Overlay arrow / pointer (“Show me where …”) | `overlay.tsx` (`arrow`), `orchestrator.ts` (show-me forces a pointer) — An arrow to an exact point. A show-me always points when the control is on screen. | `I-ui` overlay test; `U-orchestrator` show-me tests | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. Also: The model choosing the right target depends on the model |
| VIS-07 | Visual Explanation | TESTED | Overlay + panel answer | `decide.ts` `isGuide`, `orchestrator.ts` guide mode — Show-me requests (English, Tanglish, Tamil) switch to drawing; every click is refused | `U-spidy`, `U-orchestrator`; ~~0.1.1 hand test "Show me the File menu" (earlier build and model)~~ (historic: no longer counts under the 27 Dec directive) | Qwen3.5-2B end-to-end run |
| VIS-08 | Custom Text Colour | TESTED | Settings › Look › Text colour | `overlay.tsx`, Settings › Look — `--ink` | `I-ui` overlay test (#ff0000 applied) | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| VIS-09 | Custom Background Colour | TESTED | Settings › Look › Background colour | same — `--fill` | `I-ui` overlay test (#000080 applied) | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| VIS-10 | Clear Drawings | TESTED | Panel “Clear drawings” | `main.ts` `clearOverlay('drawings')`, panel — Removes boxes, circles and lines only | `I-ui` overlay test (the others stay) | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. The panel has one **Clear** button (clears everything, `clearOverlay('all')`) and no separate “Clear drawings” button; this category is reached only through the API (as the test calls it) and the × on one drawing. |
| VIS-11 | Clear Pointers | TESTED | Panel “Clear pointers” | `clearOverlay('pointers')` — Removes arrows and SPIDY's cursor only | `I-ui` overlay test | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. The panel has one **Clear** button (clears everything) and no separate “Clear pointers” button; this category is reached only through the API (as the test calls it). |
| VIS-12 | Clear Notes | TESTED | Panel “Clear notes” | `clearOverlay('notes')` — Removes labels and steps only | `I-ui` overlay test | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. The panel has one **Clear** button (clears everything) and no separate “Clear notes” button; this category is reached only through the API (as the test calls it). |

## Collaboration

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| COL-01 | Live Steering | TESTED | Panel / Work text box while running | `orchestrator.ts` — See TXT-05 | `U-orchestrator` | Qwen3.5-2B end-to-end run |
| COL-02 | Instant Feedback | TESTED | Panel status line; Work task log | `orchestrator.ts`, `panel.tsx` — Steps, results and questions appear as they happen | `U-orchestrator` | Qwen3.5-2B end-to-end run |
| COL-03 | Task Refinement | TESTED | Panel / Work text box while running | `orchestrator.ts` (one session per conversation) — Asks after a finished task continue from it | `U-orchestrator` "new words join…" | Qwen3.5-2B end-to-end run |
| COL-04 | Task Redirection | TESTED | Panel / Work text box while running | `orchestrator.ts` — "No, do it this way" aborts the stream and re-plans | `U-orchestrator` | Qwen3.5-2B end-to-end run |
| COL-05 | Voice Steering | TESTED | Panel microphone while running | `voice/session.ts` → `orchestrator.ts` `update` — Same path as typing; corrections cancel only what they negate. | `U-voice-session` follow-up and correction tests | Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md`, rows V2, V3 |
| COL-06 | Text Steering | TESTED | Panel / Work text box while running | `panel.tsx` — Same path | `U-orchestrator` | Qwen3.5-2B end-to-end run |
| COL-07 | Human-Agent Collaboration | TESTED | Panel confirmations; takeover; Work task log | `orchestrator.ts` `pauseForPerson`, `Helper.cs` hooks — You take over, SPIDY waits, then looks again before going on | `U-orchestrator` takeover tests; `I-desktop` takeover | Physical test by the owner |
| COL-08 | Real-Time Iteration | TESTED | Panel / Work text box while running | `orchestrator.ts` — Repeated changes in one session | `U-orchestrator` | Qwen3.5-2B end-to-end run |

## User control

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| CTRL-01 | Stop Button | TESTED | Panel Stop; Work › Stop; tray › Stop | `panel.tsx`, `main.ts` `stopAll`, `Helper.cs` cancel — Raises the epoch, aborts the stream, releases held keys and buttons. It takes 3 ms. | `I-desktop` "an action planned before a stop never runs", "a held mouse button is let go on stop"; `U-orchestrator` | Clicking Stop during a Qwen3.5-2B task (~~0.1.0 E2E only~~ (historic: no longer counts under the 27 Dec directive)). The "3 ms" figure has no measuring test; measure it in Phase 4. |
| CTRL-02 | ESC Emergency Stop | TESTED | Esc twice, anywhere | `Helper.cs` low-level keyboard hook — Esc pressed twice within 1 s, outside SPIDY's text box, stops. Holding Esc does not count. | `I-desktop` "Esc twice is noticed; once is not" (person input simulated at the hook) | **Physical Esc by the owner** |
| CTRL-03 | Mouse Takeover | TESTED | Move the mouse during a task | `Helper.cs` low-level mouse hook — Mouse movement over 8 px that is not SPIDY's own cancels within a moment | `I-desktop` "takes over within a moment" (<700 ms, simulated person input) | **Physical mouse by the owner** |
| CTRL-04 | Keyboard Takeover | TESTED | Press a key during a task | `Helper.cs` keyboard hook — A key not sent by SPIDY cancels (except into SPIDY's own windows with Keep Focus) | `I-desktop` Keep Focus test, second half (simulated) | **Physical keyboard by the owner** |
| CTRL-05 | Automatic Resume | TESTED | Settings › Control › Carry on by itself after I take over | `orchestrator.ts` `pauseForPerson` — Resumes only after the set quiet time (default 1.5 s) with no input. With automatic resume off, it waits for Resume or "continue / thodaru / தொடரு". | `U-orchestrator` "the person taking over pauses, then…", "automatic resume off…", "Stop during a manual-resume pause…" | Physical. The spoken "continue / thodaru / தொடரு" needs STT (prohibited); the typed word and the Resume button remain. |
| CTRL-06 | Session Minimize | TESTED | Panel minimize | `main.ts` `minimizePanel`, panel × — Hides the panel; the task keeps running | `I-ui` “CTRL-06 / CTRL-07”: the real panel's × hides the real window, listening goes off, and it opens again | Physical click on × (the test dispatches the click on the real button) |
| CTRL-07 | Session Reopen | TESTED | Open shortcut; tray › Open; Sessions › Continue | `main.ts` global shortcut — The configured shortcut reopens the panel | `I-ui` "settings apply at once…" (the custom shortcut is registered after a restart) | Pressing it physically |
| CTRL-08 | Microphone Control | TESTED | Panel microphone and mute buttons | see VOI-07 and VOI-08 — Panel microphone and mute buttons, tray mute. | `U-stt-client` | See VOI-07. Live microphone check not run (needs the person): `archive/REALTIME_VOICE_TEST_REPORT.md` |
| CTRL-09 | Session Exit | TESTED | Panel close; tray › Quit | `main.ts` `endSession` — Stops the task, clears the overlay and the microphone, starts a new session | `I-ui` “CTRL-09”: end session in the real app clears the real overlay, sets idle, no session, listening off, agent inactive, panel hidden | Ending during a Qwen3.5-2B task |

## Settings and memory

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| SET-01 | Custom Instructions | TESTED | Settings › Control › Custom instructions | `settings.tsx`, `prompt.ts` — Added to every prompt | `I-ui` (saved and kept across a restart); `U-orchestrator` | That Qwen3.5-2B follows them (Qwen3.5-2B end-to-end run) |
| SET-02 | Keyboard Shortcut Customization | TESTED | Settings › Control › Open shortcut, Stop shortcut | `settings.tsx`, `main.ts` — Open shortcut and stop shortcut, recorded from the keyboard and registered with Windows | `I-ui` "settings apply at once and survive a restart" (Control+Alt+F9 registered, the old one released) | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| SET-03 | Mouse Speed | TESTED | Settings › Control › Mouse speed | `store.ts` `cursorSpeed`, `Helper.cs` — Cursor path speed | `I-desktop` (speed parameter) | Not compared by eye |
| SET-04 | Action Speed | TESTED | Settings › Control › Pace | `store.ts` `pace` — Pause between steps and typing speed | `I-ui` (saved), `U-orchestrator` | Pace not yet observed in a real Qwen3.5-2B task. The `I-ui` evidence predates the current build: re-run it. |
| SET-05 | Model Speed | TESTED | Settings › Models › Model speed | `providers/speed.ts` `SPEED_PROFILES`, `providers/ollama.ts` `keep_alive`, `main.ts` `live.maxEdge`, `ui/settings.tsx` — Default or Fastest for the same Qwen3.5-2B, the same num_ctx and the same sampling. Fastest sends a 640 px screen picture (Default 1024 px) and keeps the model loaded for at least 15 minutes. Thinking stays off (`think:false`). | `U-ollama` "SET-05: Fastest keeps the model loaded…; num_ctx and sampling never change with the speed"; `I-qwen-runtime` "SET-05" on this laptop: first command median 583 ms (Fastest) vs 974 ms (Default), correct 13/30 vs 14/30 (`docs/QWEN_RUNTIME_REPORT.md` §3a) | Planner accuracy is under half in both settings: a model limit, not a speed-setting gap. |
| SET-06 | Keep Focus | TESTED | Settings › Control › Keep Focus | `Helper.cs` `KeepFocus`, `main.ts` `beforeKeyboard/afterAction` — Typing into SPIDY's own windows is not a takeover. SPIDY's own keyboard steps wait while you are typing to it. Focus returns to the panel after each step. | `I-desktop` "Keep Focus…" (real hooks); `U-orchestrator` "Keep Focus hooks" | Physical typing by the owner |
| SET-07 | Memory Settings | TESTED | Settings › Memory › Use memory, list, edit, delete | `spidy/memory.ts`, `settings.tsx` Memory — Add, edit, delete and on/off; text only, 500 characters each, 200 items | `I-ui` memory test (real app); `U-spidy` memory test | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| SET-08 | Reset Memory | TESTED | Settings › Memory › Reset memory | same — Reset with confirmation; the file is emptied | `I-ui` (reset → 0 items), `U-spidy` (`memory.json` is `[]`) | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |

## Safety

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| SAF-01 | Real-Time Safety Monitoring | TESTED | Panel confirmations; Work task log | `decide.ts` `gate()` — Every command is judged locally before it runs, whatever the model says | `U-orchestrator`, `U-spidy` gate tests | Qwen3.5-2B in the loop (Qwen3.5-2B end-to-end run) |
| SAF-02 | Unsafe Action Blocking | TESTED | Panel error / Work task log | `Helper.cs` secure-field check, `gate()` — Typing into or setting a password field is refused by the helper itself | `I-desktop` "refuses to type into or change a password field" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. Also: Depends on the app marking the field |
| SAF-03 | Action Intervention | TESTED | Panel error / Work task log | `Helper.cs` bound window, epochs — Off-target and stale actions are refused | `I-desktop` "a click outside the allowed window is refused", "an action planned before a stop never runs" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| SAF-04 | User Priority | TESTED | Takeover (mouse or keyboard) | hooks, `orchestrator.ts` — Your input cancels SPIDY's | `I-desktop` takeover | Physical |
| SAF-05 | Sensitive Action Review | TESTED | Panel confirmation (Yes / No) | `decide.ts` `riskOf`, `spidy/language.ts` `riskMulti` — Send, delete, money and account actions recognised from English **and** Tamil and Tanglish stems, from control names and window text | `U-spidy` (Tamil and Tanglish send, delete, pay), `U-orchestrator`; `U-safety-matrix` 28 cases (send, email, delete, submit, share, publish, pay in English, Tamil and Tanglish pause; Save, Open and Next do not; password refused), passing on 27 Dec | Word-based: an icon-only or oddly named button may be missed. No model classifier. Also not judged (Phase 0 review): a click by coordinates where no accessibility control is found; Enter in a web form field; a web address the model chooses to open. |
| SAF-06 | Pre-Action Pause | TESTED | Panel confirmation (Yes / No) | `gate()` → `confirm` — A risky step waits for your yes; no answer in 60 s counts as no | `U-spidy` gate (Tamil send button asks), `U-orchestrator`, `U-safety-matrix`; ~~0.1.0 E2E "sending waits for a yes" (qwen3-vl)~~ (historic: no longer counts under the 27 Dec directive) | Qwen3.5-2B end-to-end run |
| SAF-07 | User Approval | TESTED | Panel confirmation (Yes / No) | `panel.tsx` confirmation — Yes or No in the panel | same as SAF-06 (`U-orchestrator` "risky clicks wait for a yes; a no ends the task untouched", `U-safety-matrix`) | Physical Yes / No click in the panel during a Qwen3.5-2B task |
| SAF-08 | Emergency Stop | TESTED | Panel Stop; Esc twice; Stop shortcut; “Stop Spidy” | epochs, `Helper.cs` `ReleaseAll` — Stop invalidates every pending action and releases held input | `I-desktop` (stale action refused, held mouse released) | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| SAF-09 | Permission Management | TESTED | Settings › Privacy | `main.ts` consent and per-window call lists — Screen, control and microphone are off until allowed, and enforced in the main process | `I-ui` "starts with nothing allowed…", "each window can only call what it needs" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. Microphone consent now governs only the wake word (engine absent). |

## Privacy

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| PRI-01 | Screen Video Privacy | TESTED | Settings › Privacy › See my screen, Send pictures; footer indicator | `capture.ts`, `desktop-live.ts` — Frames exist only in memory. No code path writes them, except a website screenshot inside an REA investigation that you start. | Code review (`grep` for file writes in the capture and agent code); `U-privacy` “PRI-01 / PRI-02”: no frame or audio file write in the capture, agent and voice code, except DeepFilterNet3's temp folder, which is removed in `finally` | No long-running disk audit |
| PRI-02 | Microphone Audio Privacy | TESTED | Settings › Privacy › Hear me; footer “Microphone is on” | `sidecars/spidy_stt_service.py`, `sidecars/spidy_wakeword_host.py` — Audio lives in the STT sidecar's memory for the utterance only and is freed after its final. No audio is written; the 0.3.0 `keepAudio` setting was never used and is removed (dropped from old settings files). | `U-privacy` “PRI-01 / PRI-02”: no frame or audio write in capture, agent, voice or STT code, and the only speech-to-text is the Parakeet sidecar; `U-misc` "voice settings: an old keepAudio flag is dropped" | No long-running disk audit during live listening |
| PRI-03 | No App Data Model Training | TESTED | Settings › Models (active-model notice: cloud vs. this computer) | `providers/index.ts` `assertQwen`, `store.ts` `migrate` — SPIDY trains nothing and sends no telemetry. Only Qwen3.5-2B through Ollama on this computer can be created; other saved models are removed at start-up. | ~~`U-privacy`: every network host in `src`, `native` and `sidecars` is Gemini, localhost or a pinned engine download~~ (historic: no longer counts under the 27 Dec directive). `U-privacy` (rewritten): every network host in the source is this computer or a pinned engine download; no cloud model SDK, host or telemetry library; only Qwen3.5-2B through local Ollama can be created. Live audit of the built app on this laptop (`scripts/qa/live-audit.mjs`, `docs/PRIVACY_REPORT.md`): 0 non-local connections and 0 new DNS names. | The live audit did not include a task with Qwen and the STT sidecar running (their traffic is the same localhost Ollama and local sidecar calls). ~~Gemini's unpaid tier caveat~~ (historic: no longer counts under the 27 Dec directive) |
| PRI-04 | Screen Permission Control | TESTED | Settings › Privacy › See my screen, What it may look at | `main.ts` permission handler, Settings › Privacy — Screen media only after consent, enforced in the browser layer | `I-ui` "starts with nothing allowed, and refuses…" | Re-run the desktop/UI integration suites on the current build. The 23 Dec logs predate the current `Helper.cs`/helper binary, `main.ts` and `orchestrator.ts`. |
| PRI-05 | Microphone Permission Control | TESTED | Settings › Privacy › Hear me | `main.ts` (`listen`, `wakeSync`, `setConsent`) — Neither speech recognition nor the wake word starts without microphone consent; turning consent off stops both. | Code review; `I-ui` consent test | The STT half of turning consent off is not covered by an automated test |

## Status changes in this review (27 December 2026)

39 rows changed status. All other rows kept their status; their gaps were restated where the model or the evidence changed.

| ID | Feature | Old | New | Reason |
|---|---|---|---|---|
| `VOI-02` | Real-Time Voice | TESTED | BLOCKED | needs speech-to-text (prohibited; Qwen3.5-2B has no audio input) |
| `VOI-03` | Natural Language Commands | TESTED | BLOCKED | needs speech-to-text (prohibited; Qwen3.5-2B has no audio input) |
| `VOI-04` | Early Action Execution | TESTED | BLOCKED | needs speech-to-text (prohibited; Qwen3.5-2B has no audio input) |
| `VOI-05` | Voice Interruption | TESTED | BLOCKED | needs speech-to-text (prohibited; Qwen3.5-2B has no audio input) |
| `VOI-06` | Voice Follow-up | TESTED | BLOCKED | needs speech-to-text (prohibited; Qwen3.5-2B has no audio input) |
| `VOI-07` | Microphone Mute | TESTED | BLOCKED | mute only acts on the wake word now, and its engine is absent; the STT half is prohibited |
| `VOI-08` | Voice Session Control | TESTED | BLOCKED | needs speech-to-text (prohibited; Qwen3.5-2B has no audio input) |
| `TXT-03` | Voice-to-Text Switching | TESTED | BLOCKED | the voice half needs STT (prohibited) |
| `TXT-04` | Text-to-Voice Switching | TESTED | BLOCKED | the voice half needs STT (prohibited) |
| `SCR-01` | Screen Capture | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `SCR-04` | UI Element Recognition | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `CMP-01` | Mouse Control | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `CMP-02` | Cursor Control | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `CMP-03` | Clicking | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `CMP-04` | Typing | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `CMP-05` | Scrolling | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-01` | Screen Overlay | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-02` | Text Overlay | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-03` | Drawing | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-04` | Annotations | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-05` | Circle Highlight | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-06` | Pointer Guidance | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-08` | Custom Text Colour | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-09` | Custom Background Colour | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-10` | Clear Drawings | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-11` | Clear Pointers | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `VIS-12` | Clear Notes | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `COL-05` | Voice Steering | TESTED | BLOCKED | needs STT (prohibited) |
| `CTRL-08` | Microphone Control | TESTED | BLOCKED | same as VOI-07: wake-word engine absent, STT prohibited |
| `SET-02` | Keyboard Shortcut Customization | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `SET-05` | Model Speed | TESTED | IN PROGRESS | the implementation and evidence were Gemini-only |
| `SET-07` | Memory Settings | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `SET-08` | Reset Memory | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `SAF-02` | Unsafe Action Blocking | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `SAF-03` | Action Intervention | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `SAF-08` | Emergency Stop | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `SAF-09` | Permission Management | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |
| `PRI-03` | No App Data Model Training | TESTED | IN PROGRESS | cloud paths (Gemini, non-local Ollama address) are still in the code, and the test evidence is Gemini-based |
| `PRI-04` | Screen Permission Control | VERIFIED | TESTED | its 23 Dec evidence predates the current code; promote again after the real re-run |

Also restated without a status change: SCR-02 (gap against Qwen3.5-2B: sampled frames as images), VOI-01 (now blocked by STT and model, not by a spoken test), VIS-10/11/12 (the panel has only one Clear button), SAF-05 (gate gaps found in the Phase 0 review).

### Text corrections for 0.3.0 (27 December 2026, after the code changes)

No ID, name, status, UI Mapping or test evidence changed. Source Module and Remaining Gap cells that still named removed code were restated to the current code. The IDs in the tables of this section are written as code so that `scripts/feature-reports.mjs` counts only the 82 matrix rows.

| ID | Feature | Cells restated | Reason |
|---|---|---|---|
| `VOI-01` | Live Microphone Input | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `VOI-02` | Real-Time Voice | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `VOI-03` | Natural Language Commands | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `VOI-04` | Early Action Execution | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `VOI-07` | Microphone Mute | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `TXT-04` | Text-to-Voice Switching | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `SCR-02` | Live Screen Video | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `CMP-06` | Application Navigation | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `CMP-09` | Task Execution | Source Module and Remaining Gap | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `SET-05` | Model Speed | Source Module and Remaining Gap | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `PRI-02` | Microphone Audio Privacy | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `PRI-03` | No App Data Model Training | Source Module and Remaining Gap | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |
| `PRI-05` | Microphone Permission Control | Source Module | named code removed in 0.3.0 (STT, early action, `plainOpen`, Gemini, checking or fallback model) or a fixed gap |

## Status changes in this review (28 December 2026)

12 rows changed status. PRI-02 and PRI-05 kept TESTED with their text updated. SCR-02 stays BLOCKED (Qwen3.5-2B takes images, not video; unrelated to STT).

| ID | Feature | Old | New | Reason |
|---|---|---|---|---|
| `VOI-01` | Live Microphone Input | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `VOI-02` | Real-Time Voice | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `VOI-03` | Natural Language Commands | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `VOI-04` | Early Action Execution | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `VOI-05` | Voice Interruption | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `VOI-06` | Voice Follow-up | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `VOI-07` | Microphone Mute | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `VOI-08` | Voice Session Control | BLOCKED | IN PROGRESS | STT allowed again; shortcut and wake-word start not built |
| `TXT-03` | Voice-to-Text Switching | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `TXT-04` | Text-to-Voice Switching | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `COL-05` | Voice Steering | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |
| `CTRL-08` | Microphone Control | BLOCKED | TESTED | STT allowed again (27 Dec, night); implemented and covered by unit and real-engine replay tests; live microphone not run |

### Later on 28 December 2026 (team round)

No status changed. Text updated:
- `VOI-08`: wake start is built (transcript-based, on the owner's STT); the shortcut start is still missing, so the row stays IN PROGRESS.
- The REA and Craft Anything code was removed. No row depended on it; see `docs/REA_CRAFT_REMOVAL.md`.
- `SCR-02` stays BLOCKED: measured in `docs/QWEN_RUNTIME_REPORT.md`, Ollama's `qwen3.5:2b-q4_K_M` reports no video capability, and its chat API has no video field.

The evidence for this round is in the STT, wake-word, task-memory, Qwen, screen and automation reports of 28 Dec.

### Scope decisions (28 December 2026)

- **SPIDY COMPUTER supports voice input through existing Parakeet STT and displays responses as text. Text-to-Speech is intentionally excluded.** TTS was never a row of this matrix; no row is removed or redefined.
- SPIDY Brain is deferred to a separate project and is not part of this release.

### Release round (28 December 2026, afternoon)

| ID | Before | Now | Why |
|---|---|---|---|
| `SET-05` | IN PROGRESS | TESTED | Default/Fastest built for Qwen3.5-2B (`providers/speed.ts`, Settings › Models), unit tested, and measured on this laptop (`docs/QWEN_RUNTIME_REPORT.md` §3a) |
| `PRI-03` | IN PROGRESS | TESTED | `tests/unit/privacy.test.ts` rewritten for this computer only; live network audit of the built app found no non-local traffic (`docs/PRIVACY_REPORT.md`) |

No row is VERIFIED. Rows that need the person (live microphone V1–V8, Test A, idle-only Stop series) are unchanged. Reports of this round: `SAFETY_REPORT.md`, `PRIVACY_REPORT.md`, `archive/VOICE_TEST_REPORT.md`, `LIVE_VIDEO_REPORT.md`, `ACCEPTANCE_REPORT_82.md` (evidence index).
