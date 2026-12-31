# Skydive: architecture, features and implementation (REA report), mapped to SPIDY COMPUTER

Date: 31 Dec 2026. Subject: the real Skydive that ships inside the installed ChatGPT desktop app (package `OpenAI.Codex`
26.1218.14179.0, `app\resources\skydive\Skydive.exe`, SHA-256 `ece36075…09f60ee`).

**What was done.** Everything here was read-only:
- REA static analysis: PE imports and exports, file strings, Ghidra decompilation of the input path;
- a read-only keyword scan of the binary's strings (657 distinct model- and user-facing sentences at offsets 11.0M–11.8M);
- live black-box runs, in which Skydive was driven only through its own composer with harmless typed tasks.

**What was not done.** Nothing was patched, injected or decrypted. No tokens, cookies, chat content or account data were read.
No OpenAI code, prompts or assets were copied. SPIDY's versions are its own implementations of the *observed behaviour*.

Earlier detail lives in:
- `docs/rea/STAGE1_STATIC_FINDINGS.md` (S-01…S-08);
- `docs/rea/STAGE1_DECOMPILE_FINDINGS.md` (D-01…D-12);
- the evidence bundles in `docs/rea/evidence/`;
- the live runs in `docs/rea/live/`.

Offsets below are file offsets in Skydive.exe.

**Labels:**
- **CONFIRMED BY REA**: a fact about the shipped binary.
- **OBSERVED IN LIVE APPLICATION**: seen while Skydive ran.
- **CONFIRMED FROM SOURCE** or **CONFIRMED BY TEST**: SPIDY facts.
- **INFERRED**, **UNKNOWN**, **NOT ACCESSIBLE**, **NOT TESTED**: what they say.

A string in the binary proves the feature ships, not that every session uses it.

---

## 1. Architecture

```
ChatGPT.exe (Electron host)
  │  named pipe \\.\pipe\codex-skydive-<hex>, newline-delimited JSON
  ▼
Skydive.exe (Swift on Windows, WinUI 3, UIAccess)
  ├─ capture:  Windows.Graphics.Capture + DXGI duplication ─► hardware H.264 (Media Foundation)
  ├─ audio:    WASAPI microphone ─► Opus
  ├─ SkydiveRTC.dll: WebRTC peer ─► chatgpt.com/realtime/sd (video track, audio track, data channel)
  │       remote model route "sd-fast" (the model itself is NOT ACCESSIBLE)
  ├─ command interpreter: line-oriented text commands from the model (move, click, drag, type, scroll, draw…)
  ├─ input:    SendInput through one wrapper, each event tagged; low-level mouse/keyboard hooks
  ├─ overlays: cursor, annotation canvas, glass panels, all excluded from capture
  └─ state:    SQLite task store and history, memory.md / preferences.md, recordings folder
```

| # | Component | How Skydive does it | Evidence |
|---|---|---|---|
| A1 | Host and process | The Electron host starts Skydive.exe and talks JSON over a named pipe. Skydive is native Swift with a WinUI 3 interface and runs with UIAccess. | CONFIRMED BY REA (S-02) |
| A2 | Brain | A **remote** realtime model behind a WebRTC session (`https+skydive-v1://chatgpt.com/realtime/sd`, route `sd-fast`). Planning and prompts run on the server. | CONFIRMED BY REA (S-03); the model is NOT ACCESSIBLE |
| A3 | Seeing | A continuous hardware-encoded **H.264 video track** of the display under the pointer, with per-frame timestamps and a model-side queue ("The model has fallen too far behind the video"). Not periodic screenshots. | CONFIRMED BY REA (S-05) |
| A4 | Hearing | WASAPI microphone, Opus-encoded, streamed to the model. No local speech recognition ships. | CONFIRMED BY REA (S-04) |
| A5 | Acting | The model writes text commands. The client interprets them line by line through one `SendInput` wrapper that tags every event in `dwExtraInfo`, so injected input can be told apart from the person's. | CONFIRMED BY REA (S-06, D-01…D-03) |
| A6 | Guarding | Before and during each command, the client checks Windows state (foreground, focus, keyboard layout, elevation, mouse capture, the pointer's window) and stops on anything unexpected. | CONFIRMED BY REA (section 2.3) |
| A7 | Showing | Own cursor overlay, an annotation canvas and glass panels. All are excluded from capture with `SetWindowDisplayAffinity`, so the model never sees its own drawings. | CONFIRMED BY REA (S-05, S-07) |
| A8 | Remembering | A local SQLite store: tasks, history sessions and entries, context windows, typed requests, input media. Plus `memory.md` and `preferences.md`. | CONFIRMED BY REA (S-08) |

**SPIDY's architecture by contrast** (CONFIRMED FROM SOURCE):
- **Host and helper.** An Electron/React/TS app (`src/main`) with a C# helper (`native/Helper.cs`) for Windows input, UI Automation, capture and guards.
- **Brain.** The brain is **local**: Qwen3.5-2B (`qwen3.5:2b-q4_K_M`) on Ollama, with a 4,096-token context.
- **Seeing.** A 2B model cannot follow a live video track, so SPIDY sees in three ways:
  - the UI Automation control list (names, roles, rectangles, values) of the window in front;
  - one current JPEG;
  - a short "earlier frames" video of what changed (`video.ts`).
- **Deciding.** Most steps are decided by deterministic checked plans (`resolve.ts`, `drawing.ts`); the model only picks among them (`choose.ts`). It plans freely only when no checked plan fits.

This is the main design difference. It is why SPIDY is faster on known tasks and Skydive is more flexible on unknown ones.

---

## 2. Feature inventory: Skydive vs SPIDY

The Status column says what SPIDY has today:
- **Equal or better**: same behaviour or measurably better.
- **Different by design**: the same goal reached another way.
- **Partial**: some of the behaviour.
- **Missing**: not built.

### 2.1 Seeing, understanding the screen

| Skydive feature | Evidence | SPIDY | Status |
|---|---|---|---|
| Live H.264 screen video to the model | S-05 | Current picture plus a short earlier-frames video; capture stream started at the same time as the UIA read (`desktop-live.ts`) | Different by design |
| Shares the display under the pointer; display-change notice | S-05 | Multi-monitor with a display picker and display-change and lock watchers (`main.ts` powerMonitor/screen) | Equal |
| "Waiting for a fresh picture after user input" | string scan | Takeover detection with a fresh observation after the person's input (`orchestrator.ts`) | Equal |
| Own overlays excluded from capture | S-05/S-07 | Panel `setContentProtection(true)` (`main.ts:60`) | Equal |
| Screen understanding | the model reads video | UI Automation controls, plus the picture; browser page address read from the screen on every look (`pageAddress`, new this round) | Different by design |

### 2.2 Acting: mouse, keyboard, apps, browser

| Skydive feature | Evidence | SPIDY | Status |
|---|---|---|---|
| Single tagged SendInput path; injected vs physical input told apart | D-01…D-03 | Helper tags injected events; low-level hooks tell the person's input apart (`Helper.cs`) | Equal (round 3) |
| Glide timing (≈53·ln(1+d/90) ms), drag as hold, timed move, release; clicks held 33–36 ms | live L05b | Same curve and timings (`Helper.cs`, round 4) | Equal (round 4) |
| Relative moves, `wait`/`sleep`, cursor speed presets | string scan | `wait` command, cursor speed setting | Equal |
| Typing only characters the current keyboard layout can produce; "The foreground keyboard layout changed. Retry" (offset 11626128) | string scan | `GetKeyboardLayout` guard during typing (`Helper.cs`, this round) | Equal |
| Scroll only over a window; "Place the pointer over a window before scrolling" | S-06 | Scroll targets a control or window | Equal |
| Browser work | only generic screen and input; no browser-specific strings beyond sign-in | Browser discovery, address bar, tabs, back and forward, find in page, site search box, Google fallback (`resolve.ts`, round 8); YouTube channel and latest-video flow (this round) | **SPIDY better** (more checked behaviour, CONFIRMED BY TEST 8/8, set 2) |
| Opening apps | generic (Start menu or launcher by sight) | Known-app launcher plus window module (`windows/locate.ts`) | Equal or better (apps 10/10) |

### 2.3 Guards, safety, interruption

| Skydive feature | Evidence | SPIDY | Status |
|---|---|---|---|
| Foreground window changed or focused control changed: stop | 11610336, 11613696 | `focus_changed` error stops the plan. **New this round:** for keys, the work window is brought forward and the keys sent again once | Equal or better |
| Elevated window blocks input | S-06 | Elevation check before input (GB-12) | Equal |
| "Skydive cannot control its own window" | 11613200 | `own_window` guard; the panel moves aside and the step is retried | Equal |
| Held keys released on failure; later lines skipped; "earlier commands may already have taken effect" | S-06 | `stopTurn` on failure; ledger keeps what ran; keys released | Equal |
| Auto-review before actions ("Checking this action for safety", "Action blocked by auto-review") | 11339248–11339328 | Local safety gate `decide.ts` (confirm or refuse). **New this round:** clicking Close / Close Tab or Ctrl+W / Alt+F4 in any app needs the person's own "close"; browser Ctrl+S/P/O refused unless asked | Different by design (local rules, not a server classifier); equal or better on these cases |
| Stop: double-tap Esc, stop shortcut | string scan | Esc twice, stop button, voice "stop" (`execution.ts`) | Equal |
| Lock screen, sleep and display monitors pause the task | S-08, string scan | `pauseForHold` for lock, sleep and display changes (`orchestrator.ts:283`) | Equal |
| Request size limit 8192 bytes | string scan | Request limits in `prompt.ts`/`ollama.ts` | Equal |

### 2.4 Verifying and correcting mistakes

The owner asked how each one identifies and corrects its own mistakes.

| Skydive behaviour | Evidence | SPIDY | Status |
|---|---|---|---|
| Looks at a fresh frame after each step and replans when the screen does not match | S-05, live runs | Every step is verified against Windows facts: typed text read back, window title, calculator display, Explorer path, tab count, browser title, document text, and now the watch page for videos. Failure goes back to the planner with the reason | Equal |
| After a failed command, it is told not to repeat blindly | S-06 | Repeat counters; the same plan three times with no change on screen stops the task | Equal |
| Self-correction of edits (live, 31 Dec spelling task: it fixed all five typos and saved) | live set 2 | **New this round** (`editText`): read the text, ask the model for the edit, check it (spelling only: same word count, each change a small edit distance), then select all, type and save. If the document does not read as expected, it retries once; then it says plainly what the corrected text would be | Equal (3 of 3 correct runs, see the comparison report) |
| Does not declare done early (the model judges) | live | **New this round:** multi-step tasks cannot be declared done while a step is unfinished; "done" checks the task's own result first | Equal or better |

### 2.5 Memory, context, tasks

| Skydive feature | Evidence | SPIDY | Status |
|---|---|---|---|
| Permanent memory (limit, sign-in, clear); `memory.md` and `preferences.md` | 11294432, S-08 | Memory store with add, edit and delete, the `remember` command, Settings page (`main.ts`, `settings.tsx`) | Equal |
| Context-window reset with saved progress notes (goal, decisions, progress, next steps) | 11349648–11349728 | Each turn is rebuilt from the ledger and task context; **round 11:** `progressNotes` (goal, follow-ups, done steps, last problem) from the event log, used on resume (`agent/progress.ts`) | Equal (no separate file; the session log is the store) |
| VFS notes with apply-patch (`notes.md`, `task1/notes.md`) | 11638112 | Not built | Missing |
| History search by date or item id | string scan | **Round 11:** Sessions page search by words, date and state (`shared/session-search.ts`) | Equal |
| Task store: pause and resume; auto-pause when the app crashes or quits, resumable later | 11256272, 11256368 | **Round 11:** a task cut off by a crash or quit is marked interrupted at startup and resumed by Continue; refused if the display layout changed (`agent/progress.ts`) | Equal (unit-tested; real crash NOT TESTED) |

### 2.6 Annotations and drawing

| Skydive feature | Evidence | SPIDY | Status |
|---|---|---|---|
| Overlay annotations: circle, line, rect, text, ink, erase, clear, ids, close button | S-07, string scan | `box`, `circle`, `arrow`, `label`, `step`, `pointer`, `clear`; **round 11:** `ink`, `underline`, `erase` | Equal except selection copy/paste |
| Selection copy, cut and paste; `.skydivecanvas` files | 11636384, 11657392 | Not built | Missing |
| Drawing in Paint | live L05b, set 2 | Composed scenes: house, house with a car and people, landscapes (`drawing.ts`) | Faster; Skydive's pictures are more polished (section 3) |

### 2.7 Recording, diagnostics, other

| Skydive feature | Evidence | SPIDY | Status |
|---|---|---|---|
| Screen recordings (H.264, recordings folder, include microphone) | 11138832–11139104 | **Round 11:** `recorder.ts`, on request, WebM, no microphone (owner's rule) | Equal by design (real encoder NOT TESTED) |
| Drawing diagnostics and traces | 11000080–11000608 | Event log with timings per turn (`perf`: look, video, choose, after-action) | Different by design |
| Free trial, feedback, sign-in in browser | string scan | Not applicable: local, no account | Not applicable |
| Voice: wake, dictation, voice steering | S-04, S-08 | Parakeet Tamil Kili STT plus Tanglish normalizer, wake "Spidy" / "Hey Spidy" | Voice tests last, with the owner (Dey Spidy retest pending) |

---

## 3. What this means

- **Where SPIDY matches or beats Skydive** (CONFIRMED BY TEST; numbers in `docs/HEAD_TO_HEAD_COMPARISON.md`):
  - speed on every common task in both sets except Notepad typing and Chrome search, where Skydive is 1–1.3 s faster;
  - browser work;
  - self-checks before "done";
  - safety confirmations on closing;
  - spelling correction.
- **Where Skydive is ahead:**
  1. **Flexibility on unknown tasks.** A strong remote model with live video; SPIDY's 2B model is weak when no checked plan fits.
  2. **Picture quality in Paint.** Skydive drew larger, more detailed scenes: smiling people, a styled car, cloud, flowers.
  3. **Features SPIDY does not have yet:** screen recordings, resume after crash, notes and VFS patch, ink and selection annotations, canvas files.
- **What is not copied, and why:**
  - the remote model and live video: the owner's rule is local Qwen3.5-2B only;
  - the account, trial and feedback flows: not applicable to a local assistant.
