# SCR-02 point 5: parameter benchmark (28 December 2026)

All runs used the real local `qwen3.5:2b-q4_K_M`, real screen captures from the production observer ring, and the real
"SPIDY test window" moved with `SetWindowPos`. There were ten cases per run: the window moved left and up, then right and
down, alternating (−233/+247 px, ∓120 px). Each run captured its own ten pairs. Scoring is per field: change, object,
horizontal **and** vertical, plus valid JSON; a trial is correct only if every field is right. Raw data:
`test-results/scr02-judge-bench.json`, `scr02-locate-bench.json`, `scr02-median-bench.json`, `scr02-frozen-run.json` and
`scr02-final-acceptance.json` (git-ignored; frame pairs in `test-results/scr02-pairs/`).

The global sampling was unchanged throughout: temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5. Only the
per-request temperature, and a seed in the seed runs, were varied.

## 1. "Judge the move" (`compareFrames`), 768-px frames, both images in one request, strict JSON

| Temperature | Visual only: correct / 30 | Assisted (Windows bounds in the prompt): correct / 30 | first try | median latency |
|---|---|---|---|---|
| 0.7 (baseline) | 1 | 9 | 7 | 1.50 / 1.59 s |
| 0.6 | 4 | 13 | 7 | 1.54 / 1.59 s |
| 0.4 | 2 | 14 | 11 | 1.51 / 1.57 s |
| 0.2 | 4 | 14 | 13 | 1.50 / 1.55 s |

Field accuracy over all temperatures, valid replies only:

| Mode | Valid replies | Change | Horizontal | Vertical |
|---|---|---|---|---|
| Visual | 120 | 60 | 20 | 23 |
| Assisted | 113 | 85 | 52 | 64 |

JSON validity: 3–5 malformed first replies per 30 at most; the schema was mostly respected. Typical visual reply: *"present in
both images at the same position"*. Typical assisted reply: "left, up" whatever the move. **Rejected as a method.**

## 2. "Locate, then compare" (`locateAndCompare`), 768-px frames

| Layout | Temperature | Correct / 30 | First try | Box IoU (median) | Median latency |
|---|---|---|---|---|---|
| pair (both images, one request) | 0.7 | 0 | 0 | 0.30 | 1.47 s |
| pair | 0.2 | 0 | 0 | 0.42 | 1.36 s |
| single (one image per request) | 0.7 | 23 | 21 | 0.43 | 1.45 s |
| single | **0.2** | **25** | 25 | 0.48 | 1.24 s |

## 3. Single layout, median of 3 locates per frame, 768-px frames

| Temperature | Correct per repeat (/10) | Misses | Median latency |
|---|---|---|---|
| 0.2 | 9, 9, 9 (+ 9 in the acceptance run) | case 0 every time (move −80, −80 into the screen corner) | 2.7–3.2 s |
| 0.4 | 9, 9, 9 | case 0 every time | 2.7 s |

**Offline check on every recorded box, with no new runs: top-left corner versus centre.** Windows' `x, y` is the top-left corner.

| Recorded runs | Pairs | Centre correct | Top-left correct |
|---|---|---|---|
| single, 0.2 | 60 | 48 | 54 |
| single, 0.7 | 30 | 23 | 23 |
| median-of-3, 0.2 | 40 | 36 | 37 |
| median-of-3, 0.4 | 30 | 27 | 30 |

The top-left corner was never worse, so it was adopted. It was then confirmed on fresh captures (section 4).

## 4. Production settings, 1024-px frames (production's Default edge), top-left corner, median of 3, temperature 0.2

| Run | Case set | Correct per repeat | Unaided first answer | Corrections | IoU | Latency per comparison |
|---|---|---|---|---|---|---|
| A | not frozen (case 0 was −233, −120) | 10, 10, 10 | 10, 10, 10 | 0 | 0.83 | 3.0 s |
| B | frozen (case 0 = −87, −80 into the corner), no correction | **10, 10, 9** | 10, 10, 9 | — | 0.66 | 2.8 s |
| C (acceptance) | frozen, one corrective request allowed (§8) | **10, 10, 10** | 9, 9, 10 | 2 (both case 8, both corrected) | 0.65 | 3.0 s |

## 5. Seed

A fixed seed (1234) gave **identical replies** in two runs: 10/10 identical in each tested configuration ("judge" at 0.7
and 0.2, locate-single at 0.2). Runs are repeatable, but no more accurate, so no seed is set in production.

## Selection

- **Method:** locate, then compare, one image per request, median of 3, top-left corner.
- **Temperature:** 0.2, per request only. It had the best first-try accuracy and lowest latency in sections 2 and 3, and 0.4 was no better.
- **Validation:** one corrective request when the result disagrees with the Windows bounds.
- **Cost:** about 3.0 s per comparison (6 requests). VRAM 3.19 GB of 4 GB, free RAM 0.76–0.85 GB during the runs.
- **Not measured:** Fastest mode (640 px).
