# Complete gap register (28 December 2026)

The matrix (`82_FEATURE_ACCEPTANCE_MATRIX.md`) has **0 VERIFIED · 78 TESTED · 3 IN PROGRESS · 1 BLOCKED**.
A row becomes VERIFIED only when it has been exercised for real on this laptop with the current model and code. No row
was promoted in this round. The table lists what stands between today and 82/82 VERIFIED, and who can close each gap.

## A. Needs the owner at the laptop (cannot be done by Claude)

| Gap | Rows | What to run |
|---|---|---|
| Live microphone with the new `C:\SPIDY-STT` environment: capture, partials, early start, stop by voice | VOI-01…07, TXT-03/04, COL-05, CTRL-08 | `REALTIME_VOICE_TEST_REPORT.md` V1–V8 |
| Wake mode on the live microphone: false wakes, missed wakes, time to open, whether 15 s quiet is right | VOI-08 | Leave wake word on for a while with normal room sound; say "Hey Spidy …" 20 times |
| Real-world Test A: "Hey Spidy, Chrome open pannu" → YouTube → "AI with Thiru channel open pannu" → "Last video play pannu" → "Spidy stop" | VOI-*, COL-*, CMP-06/07, CTRL-01 | Live, with Chrome. **Known risk:** in text-only tests Qwen chose wrongly 0/15 for the channel and "last video" steps (`QWEN_RUNTIME_REPORT.md`) |
| Stop latency during a long mouse move and person-key takeover (the typing series passed: p95 1.21 ms) | CTRL-01…04, SAF-08 | `npm run test:stop` while nobody touches the computer |
| Desktop tests "scrolls the list" and "refuses password" (interrupted by real input) | CMP-05, SAF-02 | `npm run test:desktop` while idle |

## B. Missing components (not on this computer)

| Component | Effect | Status |
|---|---|---|
| SPIDY Brain (`C:\SPIDY-BRAIN`) | No Brain ↔ SPIDY COMPUTER link can be shown | Brain code exists only archived in SPIDY-TRAINING with a simulated desktop. See `SPIDY_BRAIN_INTEGRATION_REPORT.md` |
| Dedicated wake-word engine (`C:\SPIDY-WakeWord`) | Wake works by spotting the phrase in the STT transcript instead | Working replacement, documented as transcript-based |
| Text-to-speech | No spoken replies (the owner said not to rebuild TTS) | Not in the STT repo; nothing was built |

## C. Engineering gaps that remain

| Gap | Row | Note |
|---|---|---|
| Voice start from the keyboard shortcut | VOI-08 | Not built |
| Live screen video | SCR-02 BLOCKED | Qwen3.5-2B via Ollama takes images only (measured). SPIDY sends timestamped frames, and since this round the observer keeps a frame ring with before/after frames. This is not native video and is never called that |
| Model speed setting | SET-05 IN PROGRESS | Unchanged |
| No training on app data, as a provable property | PRI-03 IN PROGRESS | Unchanged |
| Planner accuracy on channel/video choices | — | Line protocol 49% correct over 15 cases, against 40% for JSON and tools. Needs the screenshot-grounded test of Test A |
| Multi-monitor, rotation, a real hung app | CMP-*, VIS-* | One monitor only; the UIA hang was simulated |
| Confidence calibration, STT accuracy against human references | VOI-02 | The dataset has no verified references yet |

## D. Done in this round (evidence in the named reports)

- STT repository audit: no LFS pointers, checksums match, CPU inference correct. Isolated venv; `C:\SPIDY-STT` is the default (`STT_REPOSITORY_AUDIT.md`, `STT_INTEGRATION_REPORT.md`).
- STT interface: pause/resume, health, cancel, confidence (uncalibrated), script estimate, wake mode.
- Wake session, owner-flow rules, corrections, task memory with verification (`WAKEWORD_INTEGRATION_REPORT.md`, `TASK_MEMORY_REPORT.md`).
- Qwen runtime measured. Truncated-line protection, reply feedback, stop on repeated plans (`QWEN_RUNTIME_REPORT.md`).
- Helper UIA timeouts and watchdog. Stop is not delayed by a stuck UIA call. Overlay is exact and follows its element (`WINDOWS_AUTOMATION_REPORT.md`, `SCREEN_UNDERSTANDING_REPORT.md`).
- The visual observer is wired into the agent. REA and Craft removed (`REA_CRAFT_REMOVAL.md`). Hardware measured (`HARDWARE_PROFILE.md`). Graphify refreshed (`GRAPHIFY_REPORT.md`).
