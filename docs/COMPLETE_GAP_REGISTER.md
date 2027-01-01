# Complete gap register (28 December 2026)

The matrix (`82_FEATURE_ACCEPTANCE_MATRIX.md`) has **0 VERIFIED · 80 TESTED · 1 IN PROGRESS · 1 BLOCKED** (release round:
SET-05 and PRI-03 moved to TESTED). A row becomes VERIFIED only when it has been exercised for real on this laptop with the
current model and code. 32 rows still have no current real-device evidence file (`ACCEPTANCE_REPORT_82.md`). The table lists what stands between today and 82/82 VERIFIED, and who can close each gap.

## A. Needs the owner at the laptop (cannot be done by Claude)

| Gap | Rows | What to run |
|---|---|---|
| Live microphone with the new `C:\SPIDY-STT` environment: capture, partials, early start, stop by voice | VOI-01…07, TXT-03/04, COL-05, CTRL-08 | `archive/REALTIME_VOICE_TEST_REPORT.md` V1–V8 |
| Wake mode on the live microphone: false wakes, missed wakes, time to open, whether 15 s quiet is right | VOI-08 | Leave wake word on for a while with normal room sound; say "Hey Spidy …" 20 times |
| Real-world Test A: "Hey Spidy, Chrome open pannu" → YouTube → "AI with Thiru channel open pannu" → "Last video play pannu" → "Spidy stop" | VOI-*, COL-*, CMP-06/07, CTRL-01 | Live, with Chrome. **Known risk:** in text-only tests Qwen chose wrongly 0/15 for the channel and "last video" steps (`QWEN_RUNTIME_REPORT.md`) |
| Stop while Qwen is thinking and while the STT is listening, end to end (the scripted states passed, `SAFETY_REPORT.md`) | CTRL-01…04, SAF-08 | `SPIDY_E2E_QWEN=1 SPIDY_E2E_STT=1 npx vitest run tests/integration/stop-e2e.test.ts` while nobody touches the computer |
| Planner trials on real captured windows (measures the new `resolve.ts` hints) | COL-*, CMP-06/07 | `SPIDY_CAPTURE=1 npx vitest run tests/integration/planner-trials-capture.test.ts`, then `SPIDY_TRIALS=1` trials in `before` and `after` mode, while idle (it opens Chrome, Notepad, Explorer windows) |
| Desktop tests "scrolls the list" and "refuses password" (interrupted by real input) | CMP-05, SAF-02 | `npm run test:desktop` while idle |

## B. Components not on this computer

SPIDY Brain is deferred to a separate, future project and is not part of this release or this register. Text-to-Speech is intentionally excluded.

| Component | Effect | Status |
|---|---|---|
| Dedicated wake-word engine (`C:\SPIDY-WakeWord`) | Wake works by spotting the phrase in the STT transcript instead | Working replacement, documented as transcript-based |

## C. Engineering gaps that remain

| Gap | Row | Note |
|---|---|---|
| Voice start from the keyboard shortcut | VOI-08 | Not built |
| Live screen video | SCR-02 BLOCKED | Qwen3.5-2B via Ollama takes images only (measured). SPIDY sends timestamped frames, and since this round the observer keeps a frame ring with before/after frames. This is not native video and is never called that |
| Frame segments (`agent/video.ts`) not used by the running agent | SCR-02 | Measured (`LIVE_VIDEO_REPORT.md`); wiring costs ~0.5–1 s per turn |
| Planner accuracy | — | With a screenshot: 14/30 (Default) and 13/30 (Fastest) first commands correct. `resolve.ts` hints are now in the turn prompt; their effect is not yet measured (planner trials, section A) |
| Multi-monitor, rotation, a real hung app | CMP-*, VIS-* | One monitor only; the UIA hang was simulated |
| Confidence calibration, STT accuracy against human references | VOI-02 | The dataset has no verified references yet |

## D. Done in this round (evidence in the named reports)

Release round (28 Dec afternoon):
- Stop measured at the helper (p95 ≤ 1.72 ms to last input, all cases) and end to end through the orchestrator for queued mouse, pending keyboard, voice transcript and Esc Esc, with no input after Stop (`SAFETY_REPORT.md`).
- Wake accuracy on 90 real recordings through the real sidecar and spotter (`archive/VOICE_TEST_REPORT.md`).
- SET-05 built and measured; `resolve.ts` hints wired into the orchestrator; frame segments measured on the real model (`QWEN_RUNTIME_REPORT.md` §3a, `LIVE_VIDEO_REPORT.md`).
- Live network audit of the built app: no non-local traffic (`PRIVACY_REPORT.md`). Notepad, Calculator cross-app and scroll on real apps (`desktop-apps.json`).
- Evidence index (`ACCEPTANCE_REPORT_82.md`); the collector no longer counts its own index files as evidence.

Earlier:

- STT repository audit: no LFS pointers, checksums match, CPU inference correct. Isolated venv; `C:\SPIDY-STT` is the default (`archive/STT_REPOSITORY_AUDIT.md`, `archive/STT_INTEGRATION_REPORT.md`).
- STT interface: pause/resume, health, cancel, confidence (uncalibrated), script estimate, wake mode.
- Wake session, owner-flow rules, corrections, task memory with verification (`archive/WAKEWORD_INTEGRATION_REPORT.md`, `TASK_MEMORY_REPORT.md`).
- Qwen runtime measured. Truncated-line protection, reply feedback, stop on repeated plans (`QWEN_RUNTIME_REPORT.md`).
- Helper UIA timeouts and watchdog. Stop is not delayed by a stuck UIA call. Overlay is exact and follows its element (`WINDOWS_AUTOMATION_REPORT.md`, `SCREEN_UNDERSTANDING_REPORT.md`).
- The visual observer is wired into the agent. REA and Craft removed (`REA_CRAFT_REMOVAL.md`). Hardware measured (`HARDWARE_PROFILE.md`). Graphify refreshed (`GRAPHIFY_REPORT.md`).
