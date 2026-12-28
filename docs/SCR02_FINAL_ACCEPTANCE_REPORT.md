# SCR-02 live screen video: final acceptance (28 December 2026)

**Method:** timestamped screenshot-based temporal observation through the local Ollama (Qwen3.5-2B, still images with
capture times). **Not native video input.**

**Command:**

```
$env:SPIDY_SCR02='1'; $env:SPIDY_SCR02_P5_REPEATS='3'; npx vitest run tests/integration/scr02-live.test.ts --no-file-parallelism
```

**Evidence:** `test-results/scr02-agent-run1.json`, `-run2.json` and `-run3.json`, with frames in `test-results/scr02-pairs/`. All are git-ignored.

## Final run (run 3, final code): 8/8 pass, 4 tests passed, 0 failed, 1 skipped (the benchmark test, which runs only with `SPIDY_SCR02_BENCH`)

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Continuous screen capture | PASS | the observer kept frames mid-task while the capture wrote frames |
| 2 | Frames reach Qwen3.5-2B | PASS | forwarded planning requests carried 2 images (earlier + current) |
| 3 | Timestamp ordering | PASS | t-X strictly decreasing; earlier → current → planning request in every point-5 case |
| 4 | Real screen-change detection | PASS | "window … moved 87 px left and 80 px up, by (-87, -80) px" |
| 5 | Qwen previous/current understanding **through the production agent** | PASS | 10/10 in each of 3 repeats (first answer 9, 10, 10; one corrected); the forwarded plan request carried Qwen's answer; two different pictures in every case |
| 6 | Next action uses the updated screen | PASS | the look after the move saw the moved rect; clicks inside it; "hello" typed |
| 7 | Stop interrupts processing | PASS | Stop 3 ms, stream closed 2 ms after, request aborted, 0 actions after, ledger closed, ring emptied, observer idle |
| 8 | Frames remain local | PASS | destinations: `127.0.0.1:11434` only; IPC and pipes not counted |

## All runs, honestly

| Run | Point 5 per repeat | Overall |
|---|---|---|
| 1 (3-sample retry) | 9, 10, 10 | 7/8: FAIL |
| 2 (5-sample retry; the comparison code is the same as run 3) | 8, 10, 10 | 7/8: FAIL |
| 3 (final code) | 10, 10, 10 | 8/8: PASS |

Every point-5 miss was at one position: the window flush in the screen's top-left corner (see `SCR02_PRODUCTION_INTEGRATION_REPORT.md`).

## Acceptance conditions

| Condition | Status |
|---|---|
| All eight checks pass | Yes in run 3; no in runs 1 and 2 |
| Check 5 uses the production agent's comparison pipeline | Yes (`Orchestrator.plan → video() → compare() → compare.ts`); the test never calls `compare.ts` |
| The full planner benchmark completes | Yes: 32/32 cases executed, 11/32 passed (`PLANNER_BENCHMARK_FINAL_REPORT.md`) |
| The agent uses updated visual context | Yes (point 6, and the comparison line in the forwarded plan) |
| Local-only processing | Yes (point 8; the comparison is refused for a non-local model, unit-tested) |
| Stop remains functional | Yes (point 7; Stop during a comparison is unit-tested) |

## Regression

| Suite | Result |
|---|---|
| `npx tsc -p . --noEmit` | clean |
| Unit tests | 21 files, **339/339** passed |
| SCR-02 live (final code) | 4 passed, 1 skipped (benchmark only), 0 failed |
| Planner benchmark | 32/32 executed: 11 passed, 21 failed, 0 skipped, 0 not executed |
| Window suite (`window-capture.test.ts`) | 3 passed, 1 skipped (multi-monitor: one display connected) |

## Status

**Not marked VERIFIED.** The final run met every condition. However, the same comparison code failed point 5 in run 2, at
a reproducible corner position, so a pass is not yet repeatable. The matrix row is unchanged and nothing was committed
or pushed. Whether one passing run is enough is the owner's decision.
