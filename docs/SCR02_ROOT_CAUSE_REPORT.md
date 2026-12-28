# SCR-02 point 5: root cause of the 6/10 failure (28 December 2026)

Point 5 checks: *Qwen3.5-2B interprets a screen change using the earlier frame.* The probe sent an earlier and a current
frame of a real window move and asked about the move. It scored **6/10**, with replies such as "NO, left", "NO" and
"NO, down". The model was always `qwen3.5:2b-q4_K_M` on the local Ollama, and the frames came from the production observer ring.

## What was wrong: four causes, three of them not the model

| # | Cause | Evidence | Where |
|---|---|---|---|
| 1 | **The probe told Qwen to ignore the earlier frame.** It reused the planner's frame lead: *"The picture in this message is frame 2/2: the screen now … **Act only on this one.**"*, then asked about the change since the earlier frame. | The lead text recorded in each trial, in the run of 28 Dec (`scratchpad/scr02-run6.log`) | old point 5 in `tests/integration/scr02-live.test.ts` |
| 2 | **The two pictures were in two separate messages.** Message 1 held the earlier frame and message 2 the current frame plus the question, never IMAGE 1 and IMAGE 2 of one comparison. | `sent[].messages = 2, images = 2` | same |
| 3 | **The scorer was lenient.** A trial passed with "YES" and **either** axis right, so "YES, right" and "YES, down" passed for diagonal moves. The "direction right 9/10" figure was the same either-axis check. Scored per field, both axes, the 6/10 was really much lower. | `dirOk = horizontalOk \|\| verticalOk` in the old scorer | same |
| 4 | **The task suited the model badly.** Asked to *judge* a move between two full-screen frames, Qwen3.5-2B mostly answered "same position" (visual only) or "left, up" whatever the move (when the Windows bounds were given). | Benchmark below: 1–4/30 visual, 9–14/30 assisted | the model |

Two further findings came out of the benchmark:

- **Two pictures in one request are handled very badly by this model.** Asked to locate the window in IMAGE 1 and IMAGE 2 within one request, it scored **0/30** at both temperatures.
- **Resolution and the definition of "position" mattered.** At 768 px the window boxes overlapped the real window by only IoU ≈ 0.45. Deriving direction from the box *centre* also used the box's least precise edges, the right and bottom. Windows defines a window's position as its top-left corner. Using the corner and production's 1024-px frames raised box IoU to 0.65–0.83.

## What was changed

1. **New `src/main/agent/compare.ts`: locate, then compare.**
   - Qwen is asked, once per frame, for the box of the window titled X on the 0–1000 grid. It gets one image per request, Ollama structured output (`format` = JSON schema), and **no** measurement.
   - Each frame is located 3 times and the median box is kept (self-consistency over Qwen's own answers).
   - The change and directions are computed from **Qwen's** boxes: top-left corner, 12-unit tolerance.
   - The result is the required JSON (`change_detected`, `object_identified`, `object`, `horizontal_direction`, `vertical_direction`, `evidence`), validated strictly.
   - The Windows-measured bounds are used only for scoring, and for **one** corrective request when the answer disagrees (spec §8). That request says only that the answer was rejected, never the direction, and a second miss is a failure. Qwen's answer is never replaced by the measurement.
2. **The first method is kept for the record:** `compareFrames`, "judge", with strict JSON, a contradiction check, per-field scoring and one corrective request.
3. **Opt-in, per-request `schema` and `seed` in `providers/ollama.ts`.**
   - `schema` had been ignored before; now it is sent as Ollama's `format`, only when a request asks for it.
   - Planning requests set neither, and the global `SAMPLING` (temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5) is **unchanged**.
   - Comparisons use temperature 0.2 per request (`COMPARE_SETTINGS`).
4. **Window moves are described in words** in the change notes: "moved 233 px left and 120 px up, by (-233, -120) px". The earlier signed-number-only note confused the planner as well.
5. **Test fixes:**
   - password-box masking now follows the window as it moves (it had blanked every frame after a move);
   - pipes and unconnected sockets are no longer counted as network destinations;
   - the test capture uses production's 1024-px long edge (Default speed);
   - the ten cases are frozen (fixed start position, so case 0 is the small move into the screen corner);
   - scoring is per field.

## Limits that remain

- In Fastest mode (640-px pictures) the comparison was not measured.
- Unaided, Qwen's first answer was right in 28 of 30 frozen trials. The other 2 needed the corrective request, and both corrections were right.
- Only a moved window was tested, not scrolling, menus or app switches. Those are covered by the computed change notes (`video.ts`), not by this comparison.
