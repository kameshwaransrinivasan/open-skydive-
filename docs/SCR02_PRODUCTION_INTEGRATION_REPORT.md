# SCR-02: earlier/current frame comparison in the production agent (28 December 2026)

**What SCR-02 is:** timestamped, screenshot-based temporal observation through the local Ollama. It is **not native video
input**: Ollama and Qwen3.5-2B accept still images only. The agent sends an earlier frame and the current frame as stills,
each with its capture time.

## 1. Production path

```
screen capture (desktop-live.ts, Electron desktopCapturer stream)
 → timestamped frame ring (observer.ts VisualObserver: frames before/after each action, password boxes masked)
 → change detection (video.ts turnVideo: signature difference, window handle/title, measured change note)
 → earlier + current frame selection (orchestrator.ts compare())
 → agent/compare.ts locateAndCompare
 → local Qwen3.5-2B (Ollama 127.0.0.1:11434; per-request temperature 0.2 + JSON schema)
 → structured interpretation (change_detected, object_identified, object, horizontal/vertical direction, evidence)
 → the planning request (one line in the turn message)
 → safe action (decide.ts gate, ledger)
 → screen verification (actionChange from the before/after frames)
```

## 2. Source changes (uncommitted)

| File | Change |
|---|---|
| `src/main/agent/orchestrator.ts` | `plan()` passes the planner to `video()`. `video()` now calls a new private `compare()` when the turn's video segment reports a change. `compare()` runs only when **the window in front is the same window and moved** more than 8 px since the previous look; the model is Ollama on 127.0.0.1/localhost/::1; and the speed setting is Default (Fastest was not measured). **Earlier frame:** the newest kept frame at or before the previous look, else the first later frame that still shows the window at its old place (the action's before-frame). **Current frame:** the newest kept frame with the window at its new place, taken after the last action finished (stale-frame rule); else the frame this turn plans on. Qwen's answer goes into the turn message ("Your comparison of the earlier frame (t-Xs) with the screen now: window "T" moved left and up (located at [..] then [..] …)"). If the answer is rejected even after the one corrective request, the planner is told the comparison "did not give a reliable answer … rely on the measured change above". The measurement is **never** presented as Qwen's answer. Stop aborts the requests through the turn's AbortSignal and a race. New public `comparisons` (in memory, no pictures) records each comparison for tests and reports. `isWindowOf` and `pick` moved to `windows/locate.ts` and are re-exported. |
| `src/main/agent/compare.ts` | `retrySamples`: the corrective request locates each frame 5 times instead of 3. `COMPARE_SETTINGS = { method: 'locate', layout: 'single', samples: 3, retrySamples: 5, temperature: 0.2, checkAgainst: true }`. |
| `src/main/providers/ollama.ts`, `types.ts` | Per-request `seed` and `schema` (sent as Ollama `format`), opt-in. Planning requests set neither; the global `SAMPLING` is unchanged. |
| `src/main/agent/video.ts` | The window-move change note in plain words: "moved 87 px left and 80 px up, by (-87, -80) px". |
| `src/main/agent/prompt.ts` | Link addresses (now read by the helper, see the window report) are not printed in the prompt, so prompts are the same length as before. |
| `tests/unit/orchestrator.test.ts` | 5 new tests:<br>• comparison runs on a move, earlier frame first, 6 requests at 0.2 with the schema, no measurement in the prompt, answer in the plan;<br>• a disagreeing answer gets exactly one 5-sample retry, and then "unreliable" (never the measurement);<br>• no comparison when nothing moved;<br>• never for a non-local model or in Fastest;<br>• Stop during the comparison aborts it, with nothing planned or done after. |
| `tests/integration/scr02-live.test.ts` | Point 5 now runs **through the agent**: ten agent tasks per repeat. In each, the window is moved (SetWindowPos) while the first plan is being asked for, and the task is steered once. The test reads `agent.comparisons` and the **forwarded planning request**, and never calls `compare.ts`. The direct-call benchmark is kept as a separate test that runs only with `SPIDY_SCR02_BENCH`. The fixture window is found with `windows/locate.ts` (pid + image + title). |

## 3. Results through the running agent (`SPIDY_SCR02=1 SPIDY_SCR02_P5_REPEATS=3`)

| Run | Code | Points 1–4, 6, 7, 8 | Point 5 per repeat | Result |
|---|---|---|---|---|
| 1 | retry with 3 samples | all pass | 9, 10, 10 | FAIL (corner case 0) |
| 2 | retry with 5 samples | all pass | 8, 10, 10 | FAIL (corner cases 0 and 1) |
| 3 (final code) | retry with 5 samples, link values read | all pass | **10, 10, 10** (first answer 9, 10, 10; 1 corrected) | **8/8 PASS** |

- **Over all three runs:** 87 of 90 agent comparisons were correct after at most one retry; 85 of 90 were correct on the first answer.
- **Where it failed:** all 3 failures involve **one position**, the window flush in the screen's top-left corner (rect 7, 0). That position occurs only in repeat 1 of each run. Qwen placed the window's top edge 170–240 grid units too low there. Everywhere else it scored 87/87.
- **Replay of recorded samples** (160 comparisons): plain median 154/160 > median of size-consistent samples 152 > closest size 147. A size filter against Windows' measured size gave 5–24/30. None of these beat the median, so the median stays.
- **Cost:** about 3.8–4.1 s per comparison (6 requests); 10.6 s when the 5-sample retry runs. It happens only on turns after a window moved.
- **Run 3 evidence:** Stop resolved in 3 ms and the stream closed in 2 ms; 0 actions after Stop; the ring was cleared. The only network destination was 127.0.0.1:11434. Masking covered at most 0.30% of the screen (the password box). VRAM 3.2 GB; free RAM fell to 526 MB.

## 4. Limits

- Only window **moves** are compared by Qwen. Scrolling, app switches and title changes still reach the planner only as computed change notes.
- The corner position is reproducible only half the time with the final code (run 2 failed it, run 3 passed it).
- Fastest speed is not covered.
