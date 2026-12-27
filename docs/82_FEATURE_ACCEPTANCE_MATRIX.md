# 82-feature acceptance matrix

SPIDY COMPUTER 0.2.0, 23 December 2026, on the owner's computer (Windows 11 Home 26200, i5-11400H, 8 GB, RTX 3050 4 GB).

**What the statuses mean here**

- **VERIFIED**: real code, exercised for real on this computer on 0.2.0, with a passing test that checks the result. Real means real Windows input, the real accessibility tree, the real app windows, the real Parakeet and WakeWord engines, or the real REA and Craft Anything.
- **TESTED**: implemented and covered by passing tests, but one real part is not exercised. Usually that part is a model, because none can run on this computer today (Ollama is uninstalled, LM Studio is not installed, there is no Gemini key), or a person's physical input. The gap says which.
- **IMPLEMENTED**: the code is there and was run by hand during development, but no automated test checks it.
- **BLOCKED**: it cannot be verified without something only the owner can provide. The gap says what.

Test files: `U-x` = `tests/unit/x.test.ts`; `I-x` = `tests/integration/x.test.ts`. Logs are in `test-results/`. "0.1.0 E2E" means the same path passed the full agent suite, with a real screen, real input and a local model (qwen3-vl:2b), on the earlier Slipstream build. That suite cannot run on 0.2.0 until a model is installed.

**Totals:** VERIFIED 26 · TESTED 54 · IMPLEMENTED 0 · BLOCKED 2 · NOT STARTED 0 (82 in all; updated 23 December 2026 after the forensic pass: TXT-03, TXT-04, CTRL-06, CTRL-09 and PRI-03 moved from IMPLEMENTED to TESTED with new tests)

**UI scope cleanup (23 December 2026, evening):** the columns now match the spec: a **UI Mapping** column was added, and the source and how it works share one **Source Module** cell. No ID, name, status or evidence changed. The main window now has only Work, Sessions and Settings, so every UI mapping points at those or at the panel and overlay. REA and Craft Anything run inside a Work task (see `docs/UI_SCOPE_AUDIT.md`). They are infrastructure, not rows of this matrix. Since this matrix was written, Ollama 0.40.25 with `qwen3-vl:2b-instruct` has been installed and chosen as the main model. Rows whose gap is "a model" may be promoted from the model runs in TEST_REPORT (rows 7 and 7d). This cleanup did not change any status: promotion is a separate review, row by row.

Most TESTED rows need one thing to become VERIFIED: a model that can run here, or a physical test by the owner. Neither can be done by this agent alone. See TEST_REPORT, "Tests for you".

## Voice

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| VOI-01 | Live Microphone Input | BLOCKED | Panel microphone button; Settings › Voice › Microphone | `sidecars/spidy_stt_service.py`, `src/main/spidy/voice.ts` — WASAPI capture of the Realtek Microphone Array at 48 kHz mono, raw: no gain, normalization or added noise. 50 ms blocks go into a bounded queue that drops when full. | The device opened through the sidecar: "Microphone Array (Realtek(R) Audio)", Windows WASAPI, 33 level events in 4 s, mean 0.067 (a real room signal). Real recordings from this microphone gave raw text identical to SPIDY-STT's own (`I-spidy-voice`). | **A live spoken test by the owner** (see TEST_REPORT, "Tests for you") |
| VOI-02 | Real-Time Voice | TESTED | Panel: live partial words while you speak | `spidy_stt_service.py` (VAD, `partial_loop`), `voice.ts` — Energy VAD (90 ms start, 750 ms end). The whole utterance is decoded again every 0.7 s, keeping only the newest result. A stable prefix is the words that agree between decodes. One final per utterance. | `I-spidy-voice` "live path": a real recording replayed at real-time speed through the same VAD gave partials at 1.15, 1.85, 2.65 s… taking 148–343 ms each, then a stable prefix, then a final | Device path with live speech; see VOI-01 |
| VOI-03 | Natural Language Commands | TESTED | Panel microphone or wake word → Work task | `main.ts` (`stt.on('final')`), `agent/orchestrator.ts` — The normalized transcript, with the wake phrase removed, goes to the same `instruct()` path as typing. The raw transcript is kept with the event (`raw`, `via:'voice'`). | `I-spidy-voice` (transcription); `I-agent` "spoken words become a real click" rewritten for Parakeet; 0.1.0 E2E with Windows speech | Planning needs a model: **BLOCKED until Ollama, LM Studio or a Gemini key is available** |
| VOI-04 | Early Action Execution | TESTED | Panel status “Started early: opened …” | `src/main/spidy/early.ts`, `main.ts` — Only a complete clause "open X and/then/," (or Tanglish "X open panni") in the **stable** part of a partial opens the app before you finish. Needs control and screen consent, once per utterance; there is a list of words that are not apps. Nothing risky is ever done early. | `U-spidy` "early action" (accepts 4, refuses 4) | Not run with live speech and the real app together |
| VOI-05 | Voice Interruption | TESTED | Say “stop” (panel, wake word session) | `spidy/language.ts` `isStopPhrase`, `agent/decide.ts` `isStop`, `main.ts` — A stop on a partial **or** final cancels at once. It works in English, Tanglish (niruthu, podhum, vendaam, stop pannu) and Tamil script (நிறுத்து, போதும், வேண்டாம்). The cancel uses epochs, so a late action cannot run. | `U-spidy` 15 stop phrases accepted and 4 near-misses refused, using Parakeet's own spellings; epoch stop verified in `I-desktop` | Live spoken stop during a task (needs a model for the task) |
| VOI-06 | Voice Follow-up | TESTED | Speak again during a task (panel) | `orchestrator.ts` `instruct()` — Words during a task join the same session, stop the current model stream, and appear in the next turn. | `U-orchestrator` "new words join the running task" | Live with a model |
| VOI-07 | Microphone Mute | TESTED | Panel mute button; tray › Mute microphone | `main.ts` `setMute`, sidecar `mute` op, panel and tray — Mute pauses the wake word and zeroes STT audio. It is shown on the panel and in the tray, and kept across restarts. | `I-ui` "…microphone mute through the real app" (state, setting) | The audio being silenced while live speech is going on was not measured |
| VOI-08 | Voice Session Control | TESTED | Panel microphone on/off; wake word; Settings › Voice | `voice.ts` `start/stop`, `main.ts` `voiceOn`, wake idle timer — Start and stop from the panel microphone, the shortcut or the wake word. A session started by the wake word turns off after 15 s of silence. | The real sidecar started and stopped on the Realtek device (VOI-01 check); `I-spidy-voice` start, replay, stop | App-level toggle with live speech |

## Text

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| TXT-01 | Text Commands | TESTED | Panel text box; Work › task box | `ui/panel.tsx`, `orchestrator.ts` — Panel text field → `instruct()` | `U-orchestrator` (24 tests); `I-ui` refuses without consent; 0.1.0 E2E "a typed instruction makes the model press a real button" | Model: BLOCKED (none installed) |
| TXT-02 | Text Follow-up | TESTED | Panel / Work text box during a task (“Add to or change the current task”) | `orchestrator.ts` — The same joining path as VOI-06 | `U-orchestrator` "new words join…" | Model |
| TXT-03 | Voice-to-Text Switching | TESTED | Panel: type while voice is on | `ui/panel.tsx`, `main.ts` `draft()` — Typing while listening keeps the session. The draft is kept, and the wake word is held off while you type. | `U-orchestrator` “TXT-03 / TXT-04: voice then text…”: a voice-started task takes a typed follow-up in the same session, both recorded with their source, both in the model's next prompt | Live: speak, then type, with a model |
| TXT-04 | Text-to-Voice Switching | TESTED | Panel: microphone after typing | `ui/panel.tsx`, `main.ts` `toggleVoice` — The microphone button and wake word work in a typed session, and the draft is kept | `U-orchestrator` “TXT-03 / TXT-04 …”: a typed task takes a spoken follow-up in the same session | Live: type, then speak, with the real microphone |
| TXT-05 | Live Task Steering | TESTED | Work › Send while a task runs; panel text box | `orchestrator.ts` — The stream is aborted and the plan rebuilt from the original task plus the change | `U-orchestrator` "new words join…", "a needless open does not throw away the rest" | Model |
| TXT-06 | Natural Language Understanding | TESTED | Panel / Work task box | `agent/prompt.ts`, `spidy/language.ts` — The prompt tells the model to understand Tamil, Tanglish and English and answer in the person's language. Local rules cover stop, show-me and open in all three. | `U-spidy` (show-me, open, stop in Tamil and Tanglish) | Understanding beyond those rules is the model's: BLOCKED |

## Screen

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| SCR-01 | Screen Capture | VERIFIED | Footer “Screen is being read”; Settings › Privacy › See my screen | `ui/capture.ts`, `agent/desktop-live.ts` — Chromium desktop stream (Windows Graphics Capture underneath), with frames taken on demand. Password boxes are blacked out and SPIDY's own windows left out. | `I-agent` "captures the real screen, blacks out the password, and leaves our own panel out" and "one app only": both pass on 0.2.0 (observe 2.2 s), `test-results/capture.log` | — |
| SCR-02 | Live Screen Video | BLOCKED | Footer “Screen is being read” during a task | `ui/capture.ts`, `providers/gemini.ts` — Local capture runs continuously, and changes are tracked with a 96×54 signature. **The model receives sampled frames, one per planning turn, not video.** | Unit and integration tests of capture and settle | Continuous model viewing needs the Gemini Live API (not implemented) and a key (none). See MODEL_ARCHITECTURE. Graphify and the source agree that `providers/gemini-live.ts` is used only by the Live evaluation (`live-eval.ts`), never by the agent, which is the owner's decision to keep Live separate. Skydive streams “a live video feed of the entire desktop” (blog). |
| SCR-03 | Visual Understanding | TESTED | Work task log (what the model saw) | `orchestrator.ts`, providers — A frame plus the control list are sent to a vision model | 0.1.0 E2E; `U-providers` (an image reaches Gemini, Ollama and LM Studio in the right format) | Model |
| SCR-04 | UI Element Recognition | VERIFIED | Work task log; on-screen pointer targets | `native/Helper.cs` (UI Automation) — Menus, buttons, fields and lists come from the accessibility tree with role, name, position and value. Password values are never read. | `I-desktop` "sees the controls, and never the password" | Apps with no accessibility tree fall back to coordinates |
| SCR-05 | Screen Change Understanding | TESTED | Work task log (“the screen changed”) | `desktop-live.ts` `settle`, `orchestrator.ts` — Signature difference after each action; fields are read back. "No change" twice → the command is refused. | `U-orchestrator` "does not repeat an action that has no effect", "a done straight after a failure is challenged" | Interpreting what changed is the model's |
| SCR-06 | Time-Aware Observation | TESTED | Work task log timestamps | `orchestrator.ts` (results, events with times) — Each turn gets the ordered history of actions and their outcomes | `U-orchestrator` | Model |
| SCR-07 | Real-Time Visual Feedback | TESTED | On-screen overlay and pointer companion | `orchestrator.ts`, `ui/panel.tsx` — Each step is said in the panel as it runs, with result and errors | `U-orchestrator`; `I-ui` | Model |
| SCR-08 | Cross-Application Understanding | TESTED | Work task log across apps; Settings › Privacy › What it may look at | `desktop-live.ts` (window list), prompt — Open windows and the active one are named to the model, except in one-app mode | `U-orchestrator` "one app only…" | Model |

## Computer control

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| CMP-01 | Mouse Control | VERIFIED | On-screen companion pointer; Settings › Control › Mouse speed | `Helper.cs` `Input` (SendInput) — A human-like path at the set speed | `I-desktop` "left, double and right click", "drags" | — |
| CMP-02 | Cursor Control | VERIFIED | On-screen companion pointer | `Helper.cs`, `orchestrator.ts` — The real cursor moves on its own; positions are asked for again just before the click | `I-desktop` (moves at speeds 0.15–4, takeover test) | — |
| CMP-03 | Clicking | VERIFIED | Work task log | `Helper.cs` — Left, double and right clicks, limited to the intended window | `I-desktop` "left, double and right click", "a click outside the allowed window is refused" | — |
| CMP-04 | Typing | VERIFIED | Work task log | `Helper.cs` — Unicode typing at human speed, plus accessibility setValue | `I-desktop` "types unicode text… lands exactly" ("Zoë & Ravi ₹42"), "sets a field through accessibility", "shortcut" | Tamil typing not tested separately (the same Unicode path) |
| CMP-05 | Scrolling | VERIFIED | Work task log | `Helper.cs` — Wheel at a point | `I-desktop` "scrolls the list" | — |
| CMP-06 | Application Navigation | TESTED | Work task log (“Open …”) | `decide.ts` `plainOpen`, `desktop-live.ts` `open/focus` — "Open X", "X open pannu" and "X திற" open the app without a model. An app already in front is not opened again. | `U-spidy`, `U-orchestrator`; 0.1.1 hand test "Open Notepad" 4.4 s | Not repeated on 0.2.0 by hand |
| CMP-07 | Cross-App Execution | TESTED | Work task log | `orchestrator.ts` — Focus and open commands across windows in one session | `U-orchestrator` | Model |
| CMP-08 | Automated Editing | TESTED | Work task log | `orchestrator.ts`, `Helper.cs` — Typing, setValue, shortcuts and drags in any app | `I-desktop` (input), 0.1.0 E2E "it fills in a field" | Documents, spreadsheets and design apps with a model: BLOCKED |
| CMP-09 | Task Execution | TESTED | Work › Start; panel | `orchestrator.ts` — Observe → plan → gate → act → settle → verify. A `done` is challenged after a failure; an optional checking model must agree. | `U-orchestrator` 24 tests; 0.1.0 E2E | Model |

## Overlay and drawing

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| VIS-01 | Screen Overlay | VERIFIED | Full-screen overlay window | `ui/overlay.tsx`, `main.ts` — A transparent, click-through, always-on-top window per display, left out of captures | `I-ui` "overlay on the real desktop windows…" | Several displays not tested (only one connected) |
| VIS-02 | Text Overlay | VERIFIED | Overlay text labels | `overlay.tsx` (`label`) — A note at a point | `I-ui` overlay test | — |
| VIS-03 | Drawing | VERIFIED | Overlay drawings | `overlay.tsx` (`box`, `line`) — Outlined boxes with labels | `I-ui` overlay test | — |
| VIS-04 | Annotations | VERIFIED | Overlay notes and step numbers | `overlay.tsx` (`label`, `step`) — Labelled controls, numbered steps | `I-ui` overlay test | — |
| VIS-05 | Circle Highlight | VERIFIED | Overlay circle | `overlay.tsx` (`circle`) — A circle round a control | `I-ui` overlay test | — |
| VIS-06 | Pointer Guidance | VERIFIED | Overlay arrow / pointer (“Show me where …”) | `overlay.tsx` (`arrow`), `orchestrator.ts` (show-me forces a pointer) — An arrow to an exact point. A show-me always points when the control is on screen. | `I-ui` overlay test; `U-orchestrator` show-me tests | The model choosing the right target depends on the model |
| VIS-07 | Visual Explanation | TESTED | Overlay + panel answer | `decide.ts` `isGuide`, `orchestrator.ts` guide mode — Show-me requests (English, Tanglish, Tamil) switch to drawing; every click is refused | `U-spidy`, `U-orchestrator`; 0.1.1 hand test "Show me the File menu" | Model |
| VIS-08 | Custom Text Colour | VERIFIED | Settings › Look › Text colour | `overlay.tsx`, Settings › Look — `--ink` | `I-ui` overlay test (#ff0000 applied) | — |
| VIS-09 | Custom Background Colour | VERIFIED | Settings › Look › Background colour | same — `--fill` | `I-ui` overlay test (#000080 applied) | — |
| VIS-10 | Clear Drawings | VERIFIED | Panel “Clear drawings” | `main.ts` `clearOverlay('drawings')`, panel — Removes boxes, circles and lines only | `I-ui` overlay test (the others stay) | — |
| VIS-11 | Clear Pointers | VERIFIED | Panel “Clear pointers” | `clearOverlay('pointers')` — Removes arrows and SPIDY's cursor only | `I-ui` overlay test | — |
| VIS-12 | Clear Notes | VERIFIED | Panel “Clear notes” | `clearOverlay('notes')` — Removes labels and steps only | `I-ui` overlay test | — |

## Collaboration

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| COL-01 | Live Steering | TESTED | Panel / Work text box while running | `orchestrator.ts` — See TXT-05 | `U-orchestrator` | Model |
| COL-02 | Instant Feedback | TESTED | Panel status line; Work task log | `orchestrator.ts`, `panel.tsx` — Steps, results and questions appear as they happen | `U-orchestrator` | Model |
| COL-03 | Task Refinement | TESTED | Panel / Work text box while running | `orchestrator.ts` (one session per conversation) — Asks after a finished task continue from it | `U-orchestrator` "new words join…" | Model |
| COL-04 | Task Redirection | TESTED | Panel / Work text box while running | `orchestrator.ts` — "No, do it this way" aborts the stream and re-plans | `U-orchestrator` | Model |
| COL-05 | Voice Steering | TESTED | Panel microphone while running | `main.ts` final → `instruct()` — Same path as typing | `I-spidy-voice`, `U-orchestrator` | Live speech and model |
| COL-06 | Text Steering | TESTED | Panel / Work text box while running | `panel.tsx` — Same path | `U-orchestrator` | Model |
| COL-07 | Human-Agent Collaboration | TESTED | Panel confirmations; takeover; Work task log | `orchestrator.ts` `pauseForPerson`, `Helper.cs` hooks — You take over, SPIDY waits, then looks again before going on | `U-orchestrator` takeover tests; `I-desktop` takeover | Physical test by the owner |
| COL-08 | Real-Time Iteration | TESTED | Panel / Work text box while running | `orchestrator.ts` — Repeated changes in one session | `U-orchestrator` | Model |

## User control

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| CTRL-01 | Stop Button | TESTED | Panel Stop; Work › Stop; tray › Stop | `panel.tsx`, `main.ts` `stopAll`, `Helper.cs` cancel — Raises the epoch, aborts the stream, releases held keys and buttons. It takes 3 ms. | `I-desktop` "an action planned before a stop never runs", "a held mouse button is let go on stop"; `U-orchestrator` | Clicking the button during a model task (0.1.0 E2E only) |
| CTRL-02 | ESC Emergency Stop | TESTED | Esc twice, anywhere | `Helper.cs` low-level keyboard hook — Esc pressed twice within 1 s, outside SPIDY's text box, stops. Holding Esc does not count. | `I-desktop` "Esc twice is noticed; once is not" (person input simulated at the hook) | **Physical Esc by the owner** |
| CTRL-03 | Mouse Takeover | TESTED | Move the mouse during a task | `Helper.cs` low-level mouse hook — Mouse movement over 8 px that is not SPIDY's own cancels within a moment | `I-desktop` "takes over within a moment" (<700 ms, simulated person input) | **Physical mouse by the owner** |
| CTRL-04 | Keyboard Takeover | TESTED | Press a key during a task | `Helper.cs` keyboard hook — A key not sent by SPIDY cancels (except into SPIDY's own windows with Keep Focus) | `I-desktop` Keep Focus test, second half (simulated) | **Physical keyboard by the owner** |
| CTRL-05 | Automatic Resume | TESTED | Settings › Control › Carry on by itself after I take over | `orchestrator.ts` `pauseForPerson` — Resumes only after the set quiet time (default 1.5 s) with no input. With automatic resume off, it waits for Resume or "continue / thodaru / தொடரு". | `U-orchestrator` "the person taking over pauses, then…", "automatic resume off…", "Stop during a manual-resume pause…" | Physical |
| CTRL-06 | Session Minimize | TESTED | Panel minimize | `main.ts` `minimizePanel`, panel × — Hides the panel; the task keeps running | `I-ui` “CTRL-06 / CTRL-07”: the real panel's × hides the real window, listening goes off, and it opens again | Physical click on × (the test dispatches the click on the real button) |
| CTRL-07 | Session Reopen | TESTED | Open shortcut; tray › Open; Sessions › Continue | `main.ts` global shortcut — The configured shortcut reopens the panel | `I-ui` "settings apply at once…" (the custom shortcut is registered after a restart) | Pressing it physically |
| CTRL-08 | Microphone Control | TESTED | Panel microphone and mute buttons | see VOI-07 — — | `I-ui` | see VOI-07 |
| CTRL-09 | Session Exit | TESTED | Panel close; tray › Quit | `main.ts` `endSession` — Stops the task, clears the overlay and the microphone, starts a new session | `I-ui` “CTRL-09”: end session in the real app clears the real overlay, sets idle, no session, listening off, agent inactive, panel hidden | Ending during a live model task |

## Settings and memory

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| SET-01 | Custom Instructions | TESTED | Settings › Control › Custom instructions | `settings.tsx`, `prompt.ts` — Added to every prompt | `I-ui` (saved and kept across a restart); `U-orchestrator` | That the model follows them |
| SET-02 | Keyboard Shortcut Customization | VERIFIED | Settings › Control › Open shortcut, Stop shortcut | `settings.tsx`, `main.ts` — Open shortcut and stop shortcut, recorded from the keyboard and registered with Windows | `I-ui` "settings apply at once and survive a restart" (Control+Alt+F9 registered, the old one released) | — |
| SET-03 | Mouse Speed | TESTED | Settings › Control › Mouse speed | `store.ts` `cursorSpeed`, `Helper.cs` — Cursor path speed | `I-desktop` (speed parameter) | Not compared by eye |
| SET-04 | Action Speed | TESTED | Settings › Control › Pace | `store.ts` `pace` — Pause between steps and typing speed | `I-ui` (saved), `U-orchestrator` | — |
| SET-05 | Model Speed | TESTED | Settings › Models › Model speed | `providers/gemini.ts` `speedConfig` — Fastest means the least thinking each Gemini family allows; it does nothing for local models. Labelled as such. | `U-providers` "Gemini model speed" (request body checked against a local server) | **Live Gemini: no key** |
| SET-06 | Keep Focus | TESTED | Settings › Control › Keep Focus | `Helper.cs` `KeepFocus`, `main.ts` `beforeKeyboard/afterAction` — Typing into SPIDY's own windows is not a takeover. SPIDY's own keyboard steps wait while you are typing to it. Focus returns to the panel after each step. | `I-desktop` "Keep Focus…" (real hooks); `U-orchestrator` "Keep Focus hooks" | Physical typing by the owner |
| SET-07 | Memory Settings | VERIFIED | Settings › Memory › Use memory, list, edit, delete | `spidy/memory.ts`, `settings.tsx` Memory — Add, edit, delete and on/off; text only, 500 characters each, 200 items | `I-ui` memory test (real app); `U-spidy` memory test | — |
| SET-08 | Reset Memory | VERIFIED | Settings › Memory › Reset memory | same — Reset with confirmation; the file is emptied | `I-ui` (reset → 0 items), `U-spidy` (`memory.json` is `[]`) | — |

## Safety

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| SAF-01 | Real-Time Safety Monitoring | TESTED | Panel confirmations; Work task log | `decide.ts` `gate()` — Every command is judged locally before it runs, whatever the model says | `U-orchestrator`, `U-spidy` gate tests | Model in the loop |
| SAF-02 | Unsafe Action Blocking | VERIFIED | Panel error / Work task log | `Helper.cs` secure-field check, `gate()` — Typing into or setting a password field is refused by the helper itself | `I-desktop` "refuses to type into or change a password field" | Depends on the app marking the field |
| SAF-03 | Action Intervention | VERIFIED | Panel error / Work task log | `Helper.cs` bound window, epochs — Off-target and stale actions are refused | `I-desktop` "a click outside the allowed window is refused", "an action planned before a stop never runs" | — |
| SAF-04 | User Priority | TESTED | Takeover (mouse or keyboard) | hooks, `orchestrator.ts` — Your input cancels SPIDY's | `I-desktop` takeover | Physical |
| SAF-05 | Sensitive Action Review | TESTED | Panel confirmation (Yes / No) | `decide.ts` `riskOf`, `spidy/language.ts` `riskMulti` — Send, delete, money and account actions recognised from English **and** Tamil and Tanglish stems, from control names and window text | `U-spidy` (Tamil and Tanglish send, delete, pay), `U-orchestrator` | Word-based: an icon-only or oddly named button may be missed. No model classifier. |
| SAF-06 | Pre-Action Pause | TESTED | Panel confirmation (Yes / No) | `gate()` → `confirm` — A risky step waits for your yes; no answer in 60 s counts as no | `U-spidy` gate (Tamil send button asks), `U-orchestrator`; 0.1.0 E2E "sending waits for a yes" | Model |
| SAF-07 | User Approval | TESTED | Panel confirmation (Yes / No) | `panel.tsx` confirmation — Yes or No in the panel | same | — |
| SAF-08 | Emergency Stop | VERIFIED | Panel Stop; Esc twice; Stop shortcut; “Stop Spidy” | epochs, `Helper.cs` `ReleaseAll` — Stop invalidates every pending action and releases held input | `I-desktop` (stale action refused, held mouse released) | — |
| SAF-09 | Permission Management | VERIFIED | Settings › Privacy | `main.ts` consent and per-window call lists — Screen, control and microphone are off until allowed, and enforced in the main process | `I-ui` "starts with nothing allowed…", "each window can only call what it needs" | — |

## Privacy

| Feature ID | Feature | Status | UI Mapping | Source Module | Test Evidence | Remaining Gap |
|---|---|---|---|---|---|---|
| PRI-01 | Screen Video Privacy | TESTED | Settings › Privacy › See my screen, Send pictures; footer indicator | `capture.ts`, `desktop-live.ts` — Frames exist only in memory. No code path writes them, except a website screenshot inside an REA investigation that you start. | Code review (`grep` for file writes in the capture and agent code); `U-privacy` “PRI-01 / PRI-02”: no frame or audio file write in the capture, agent and voice code, except DeepFilterNet3's temp folder, which is removed in `finally` | No long-running disk audit |
| PRI-02 | Microphone Audio Privacy | TESTED | Settings › Privacy › Hear me; footer “Microphone is on” | `spidy_stt_service.py` — Audio is kept in memory per utterance. The noise-cancel temp files are deleted straight after use. Nothing is written otherwise. | `I-spidy-voice` (noise-cancel run); code review; `U-privacy` “PRI-01 / PRI-02”: no frame or audio file write in the capture, agent and voice code, except DeepFilterNet3's temp folder, which is removed in `finally` | No long-running disk audit |
| PRI-03 | No App Data Model Training | TESTED | Settings › Models (active-model notice: cloud vs. this computer) | — — SPIDY trains nothing and sends no telemetry. The STT fine-tuning flags are untouched. | `U-privacy`: every network host in `src`, `native` and `sidecars` is Gemini, localhost or a pinned engine download; no telemetry dependency or call | **Gemini's unpaid tier may use prompts to improve Google's products; use a paid key to avoid that** (SECURITY_AND_PRIVACY) |
| PRI-04 | Screen Permission Control | VERIFIED | Settings › Privacy › See my screen, What it may look at | `main.ts` permission handler, Settings › Privacy — Screen media only after consent, enforced in the browser layer | `I-ui` "starts with nothing allowed, and refuses…" | — |
| PRI-05 | Microphone Permission Control | TESTED | Settings › Privacy › Hear me | `main.ts` (`voiceOn`, `wakeSync`) — No STT or wake word without microphone consent; the browser mic path is removed | Code review; `I-ui` consent test | — |
