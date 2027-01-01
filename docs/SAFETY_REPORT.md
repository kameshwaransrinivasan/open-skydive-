# Safety report: Stop, takeover and the action ledger (28 December 2026)

Every number here was measured on this laptop (i5-11400H, 8 GB RAM, RTX 3050 4 GB, one 1920×1080 monitor at 96 DPI) with the real native helper (`resources/bin/spidy-helper.exe`), real mouse and keyboard input, and SPIDY's own fixture window. Nothing below is synthetic. The raw files are in `test-results/`.

## 1. Stop latency at the helper (`tests/integration/stop-latency.test.ts`)

20 runs of each. Limit: p95 under 100 ms. Source: `test-results/stop-latency.json` (05:45 UTC).

| Case | Trigger → last injected input, p95 | Trigger → cancel effect, p95 | Stop call round trip, p95 |
|---|---|---|---|
| Stop while typing | 1.06 ms | 0.28 ms | 0.88 ms |
| A person presses a key (takeover) | 1.72 ms | 0.97 ms | 29.78 ms |
| Stop during a long mouse move | 0.49 ms | 0.28 ms | 0.64 ms |

All three pass the 100 ms limit by a wide margin. The older gap "stop during a long mouse move" (CTRL-01…04, SAF-08) is now measured.

## 2. Stop end to end through the orchestrator (`tests/integration/stop-e2e.test.ts`)

Path: real `Orchestrator` → `Ledger` → native helper → fixture window, with a scripted planner so each state can be hit at an exact moment. Source: `test-results/stop-e2e.json`, 20 runs each.

| State when Stop arrives | Last injected input, p95 | All ledger records final, p95 | `stop()` resolved, p95 | Helper calls / inputs after Stop |
|---|---|---|---|---|
| Mouse move running, more actions queued | 0.02 ms | 0.02 ms | 16.33 ms | 0 / 0 |
| Keyboard action pending | 1.25 ms | 0.05 ms | 16.28 ms | 0 / 0 |
| Voice "stop" (from the transcript event) | 0.81 ms | 0.72 ms | 16.26 ms | 0 / 0 |
| Esc Esc (first Esc cancels as a takeover, second stops) | 1.23 ms | 157.44 ms | 173.34 ms | 0 / 0 |

- The voice row starts at the transcript event. How long the STT takes to recognise the spoken word "stop" is NOT part of this number.
- Takeover with auto-resume: the task paused when the person moved the mouse and went on 796 ms later (quiet period 600 ms). For keys it went on after 764 ms.
- With auto-resume off, nothing was done in the 2.5 s after the takeover, which is the expected result.
- NOT RUN: the "Qwen thinking" and "STT listening" states (`SPIDY_E2E_QWEN=1`, `SPIDY_E2E_STT=1`). The team round stopped before they ran. See section 5.

## 3. UI Automation watchdog (`tests/integration/uia-watchdog.test.ts`)

Source: `test-results/uia-watchdog.json`.

- Cancelling with the helper cold took 3.51 ms. During a slow UI Automation read it took 1.08 ms.
- After Stop, the running action ended within p50 16.18 ms (max 20.27 ms, 10 runs).
- A hung read times out at 810 ms. The next read then answers in 0.31 ms, and cancel still works (0.56 ms) while a read lane is hung.

## 4. Desktop apps (`tests/integration/desktop-apps.test.ts`)

Source: `test-results/desktop-apps.json`.

- **Notepad, document.** It typed `ALPHA beta gamma done` into a temporary file, read the file back, then deleted it. Time: 2.4 s.
- **Scroll.** The first line in view went from line 1 to line 36.
- **Cross-app.** It opened Calculator (2.3 s), entered the sum, and read back "Display is 36". Time: 4.0 s in total.
- **Spreadsheet.** Excel 2016 is installed but not activated; it opens the Office Activation Wizard. No spreadsheet workflow is claimed. LibreOffice Calc is not installed.

## 5. Not verified, and why

| Item | Reason |
|---|---|
| Stop while Qwen is thinking, and while the STT is listening (end to end) | Not run. It needs the GPU and the STT sidecar alone on the machine, plus an idle computer. |
| Stop with the spoken word "stop" from the live microphone | Needs the owner at the microphone (`archive/REALTIME_VOICE_TEST_REPORT.md`, V-rows) |
| Desktop tests "scrolls the list" and "refuses password" in the full suite | Real input from the person interrupted them earlier. Rerun `npm run test:desktop` while the computer is idle. |
