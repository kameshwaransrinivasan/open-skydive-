# SCR-02: earlier vs current frame, visual accuracy (28 December 2026)

Acceptance run C (`test-results/scr02-final-acceptance.json`) on the real local `qwen3.5:2b-q4_K_M`:

- **Frames:** real 1024×576 frames from the production observer ring.
- **Window:** the real "SPIDY test window", moved with `SetWindowPos`.
- **Measurement:** the bounds Windows reports, in physical px, used only for scoring and for the §8 corrective check.
- **Settings:** production (`COMPARE_SETTINGS`): locate, one image per request, median of 3, top-left corner, temperature 0.2.

## Two modes, recorded separately

| Mode | What Qwen gets | Fully correct / 30 |
|---|---|---|
| **Visual only**: Qwen's unaided first answer | the two frames, one per request, and the window title; **no** position data | **28** (9, 9, 10) |
| **Production-assisted**: after at most one corrective request (§8) | the same, plus "your answer was rejected, look again" when it disagreed with the Windows bounds; the direction is never given | **30** (10, 10, 10) |

The two first answers that were wrong were both case 8, in repeats 1 and 2. Each was corrected by its one corrective request.

## The ten frozen cases (repeat 1 shown; repeats 2 and 3 were the same except for case 8 in repeat 2)

| Case | Earlier bounds (x, y, w, h) | Current bounds | Measured move (px) | Expected | Qwen's derived answer | First answer | Final | Box IoU earlier / current |
|---|---|---|---|---|---|---|---|---|
| 0 | 94, 80, 562, 462 | 7, 0, 562, 462 | −87, −80 | left / up | left / up | correct | correct | 0.63 / 0.77 |
| 1 | 7, 0 | 254, 120 | +247, +120 | right / down | right / down | correct | correct | 0.77 / 0.61 |
| 2 | 254, 120 | 21, 0 | −233, −120 | left / up | left / up | correct | correct | 0.51 / 0.58 |
| 3 | 21, 0 | 268, 120 | +247, +120 | right / down | right / down | correct | correct | 0.59 / 0.76 |
| 4 | 268, 120 | 35, 0 | −233, −120 | left / up | left / up | correct | correct | 0.68 / 0.67 |
| 5 | 35, 0 | 282, 120 | +247, +120 | right / down | right / down | correct | correct | 0.76 / 0.86 |
| 6 | 282, 120 | 49, 0 | −233, −120 | left / up | left / up | correct | correct | 0.54 / 0.57 |
| 7 | 49, 0 | 296, 120 | +247, +120 | right / down | right / down | correct | correct | 0.51 / 0.65 |
| 8 | 296, 120 | 63, 0 | −233, −120 | left / up | left / up | **incorrect** | correct (corrected) | 0.73 / 0.51 |
| 9 | 63, 0 | 310, 120 | +247, +120 | right / down | right / down | correct | correct | 0.51 / 0.67 |

The window size was 562×462 in every case. Frames were 1.65–2.06 s apart. Each earlier/current pair was checked to be two
different pictures, with the current frame taken after the earlier one. The pairs are saved in `test-results/scr02-pairs/`
(git-ignored).

## Per-field results of the earlier methods (for comparison)

See `SCR02_PARAMETER_BENCHMARK.md`. Asking Qwen to judge the move directly gave 1–4/30 visual-only and 9–14/30 with the
bounds in the prompt. Locating both windows in one request gave 0/30.

## What this does and does not show

- **It does show** that Qwen3.5-2B finds the same named window in an earlier and a current real frame, and that its own
  positions give the correct direction on both axes in 28/30 unaided trials, and 30/30 with one corrective request.
- **It does not show:** accuracy at Fastest speed (640 px); windows with similar titles; scrolling, menus or app switches
  (handled by the computed change notes); several monitors.
