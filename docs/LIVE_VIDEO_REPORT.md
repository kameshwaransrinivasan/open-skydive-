# Live screen "video" on Qwen3.5-2B: frame segments (28 December 2026)

**What the model receives is still images, not video.** Ollama's `qwen3.5:2b-q4_K_M` reports no video capability, and its chat API has no video field (`docs/QWEN_RUNTIME_REPORT.md`). `src/main/agent/video.ts` therefore sends an ordered segment of timestamped JPEG frames:

- it keeps only frames that changed (luma signature)
- it sets a token budget
- it captions each frame with "t-Xs" and the window title
- with `facts` on, it adds a short computed note on what changed (window moved, page scrolled, app switched)

**SCR-02 stays BLOCKED** for true video input.

Run: `npx vitest run tests/integration/qwen-video.test.ts`. It passed (6 tests, 1 skipped) at 13:40 on 28 Dec, with nothing else on the GPU. Source: `test-results/qwen-video.json`. Model loaded: 1629 MB, all in VRAM, ctx 8192. Free RAM during the run: 660–900 MB.

## 1. Cost per request (median of 3, cache defeated each time)

| Long edge | Frames | Prompt tokens | Prompt eval | Whole reply |
|---|---|---|---|---|
| 1024 | 1 / 2 / 3 / 4 / 6 | 706 / 1399 / 2081 / 2762 / 4119 | 612 / 1183 / 1718 / 2278 / 3403 ms | 790 / 1516 / 1944 / 2634 / 3854 ms |
| 768 | 1 / 2 / 3 / 4 / 6 | 465 / 921 / 1360 / 1800 / 2680 | 369 / 681 / 1010 / 1327 / 1986 ms | 572 / 968 / 1222 / 1633 / 2351 ms |
| 512 | 1 / 2 / 3 / 4 / 6 | 274 / 535 / 786 / 1033 / 1527 | 218 / 387 / 557 / 929 / 1045 ms | 646 / 542 / 747 / 1126 / 1256 ms |

VRAM stayed at 2.72–2.74 GB used (of 4 GB) in every case. The defaults (`SEGMENT_DEFAULTS`) are 3 frames at 768 px with a 1600-token budget, which costs about 1.2 s per request.

## 2. Does the model understand the order of changes?

The test used rendered desktop scenes whose true sequence is known: window moved, page scrolled, app switched. There were 3 sequences, each run 3 times.

| Mode | Sequences fully right | Steps right | Median time |
|---|---|---|---|
| Pictures only, interleaved with captions | 0/9 | 4/24 | 1528 ms |
| Pictures only, one message | 0/9 | 3/24 | 1572 ms |
| Pictures + computed change notes (`facts`) | 6/9 | 16/24 | 1692 ms |

From the pictures alone, Qwen3.5-2B does not reliably tell what changed between frames. With the change notes that `video.ts` computes, it gets most steps right. In free-form answers, 3 of 6 named every change in the right order.

## 3. Real screen, 60 seconds

The real screen was captured at about 1.6 frames per second into a temp folder, which was deleted afterwards. Unchanged frames were skipped, and the adaptive sampler paced the requests.

- 58 requests in 60.2 s, all answered: median 528 ms, p95 1057 ms.
- The newest frame was a median 377 ms old when sent.
- The answers are not recorded, because they may show the owner's windows.

## 4. Repeated requests and cancellation

- **Repeated requests:** 20 segments in a row (sliding window). 18/20 answers were right, median 1196 ms, max 1231 ms. VRAM held at 2719–2728 MB with no growth.
- **Cancel during prefill:** the stream ended 2–31 ms after the abort.
- **Cancel during generation:** the stream ended 2–42 ms after the abort.
- **After a cancel:** the next request took 162–265 ms, against a 259 ms baseline, so it was not delayed.

## 5. Fixed in this round

- **Electron render helper** (`tests/integration/helpers/render.cjs`). After the laptop restarted, the GPU-composited offscreen paint returned an empty 0×0 image, so every test picture was a 0-byte file. The helper now uses software painting at scale factor 1 and ignores empty paints. The same helper feeds `qwen-runtime.test.ts` and `screen-overlay.test.ts`.
- **Low-memory errors.** The earlier failures in this suite were either that empty image or llama-server's `std::bad_alloc` while other heavy jobs ran. Free RAM was under 1 GB and the commit charge was near its limit (`docs/PRIVACY_REPORT.md`).

## 6. Not verified

- `video.ts` segments are not yet used by the running agent. The observer still sends one frame per planner turn. Wiring them in needs a decision on when the extra ~0.5–1 s per turn is worth it.
- True video input (SCR-02): blocked by the runtime, as above.
- The vLLM video proof of concept (`scripts/vllm-poc/`) needs WSL2, which is not installed. Installing it needs the owner's admin rights and a reboot.
- The run beside the STT sidecar (`SPIDY_VIDEO_STT=1`) was not run.
