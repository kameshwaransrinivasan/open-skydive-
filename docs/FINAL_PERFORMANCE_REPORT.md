# SPIDY COMPUTER: performance and resource limits on the target laptop

Date: 28 Dec 2026. Machine: 7,915 MB RAM, an RTX 3050 Laptop GPU with 4,096 MiB, Windows 11, and a 24,572 MB page file (commit limit 32,488 MB).

Every number below was measured on this laptop. Nothing is estimated.

Other agents' test processes were often running at the same time: node/vitest, extra Electron instances, Excel and Chrome. So free-RAM figures are lower than a clean desktop would show. Each table says which run it comes from.

Raw evidence (scratchpad, not in the repository): `…/scratchpad/team/agent4-out/{b3,b4,b5}/` and `…/agent4-out/*.json|log`.

## 1. What each part costs

| Part | Measured | How |
|---|---|---|
| **Qwen3.5-2B, loaded** (`qwen3.5:2b-q4_K_M`, num_ctx 8192, 100% GPU) | VRAM 853 → 3,226 MiB (+2,373 MiB)<br>llama-server working set 870 MB, private 3,813 MB<br>commit charge +4,000 MB<br>cold load 7.6–8.0 s | Isolated Ollama load/unload under the qwen lock, 20:0x |
| **Qwen after 3 vision requests** (1024×576 JPEG, 40 tokens) | VRAM 3,250 MiB<br>working set 1,206 MB, private 4,085 MB<br>request 1: 8,855 ms (includes the load)<br>requests 2 and 3: 488 ms and 502 ms | Same session |
| **Qwen unloaded** (keep_alive 0, the Default setting) | VRAM returns to 857 MiB<br>commit −4,000 MB | Same session |
| `num_batch 128` instead of the default | VRAM 3,125 MiB (−101)<br>private 3,674 MB (−139) | Same session. Too small a saving to change the production settings. |
| **Parakeet STT sidecar** (C:\SPIDY-STT, never modified) | load 5.8–7.1 s<br>RSS 967–1,047 MB after load<br>1,062–1,169 MB after a replay | `resource-load.test.ts`, 3 runs |
| **SPIDY Electron**, all processes | peak working set 597–671 MB (tasklist, summed)<br>`app.getAppMetrics` private: Browser 136, GPU 242, Utility 12, renderers 26–44 MB | `resource-load.test.ts` |
| **spidy-helper.exe** | 43–80 MB working set | same |
| **Frame ring**, real frames | 24 frames = 4.26 MB (JPEG mean 180 KB)<br>under load, 2 frames = 0.31 MB | `screen-overlay.test.ts` (b3), `resource-load.test.ts` (b4) |

## 2. Together: STT replay + Qwen + screen observation

Run b4, the one that passed. Free RAM at the start was 1,608 MB.

| Phase | Free RAM min / mean | VRAM max | STT step p50 / p95 | STT lag p50 / p95 / max | Final decode |
|---|---|---|---|---|---|
| Idle | 1,155 / 1,207 MB | 875 MiB | – | – | – |
| STT alone | 487 / 938 MB | 871 MiB | 384 / 541 ms | 384 / 547 / 547 ms | 592 ms |
| STT + Qwen + observer acting | **423 / 559 MB** | 3,345 MiB | 668 / 1,070 ms | **665 / 1,125 / 1,125 ms** | 1,149 ms |
| After | 413 / 1,064 MB | 3,272 MiB | – | – | – |

Under load:
- The observer peeked at 3.06 Hz instead of 4 Hz: 51 ticks, 12 skipped. Peek p50/p95 was 31/90 ms, and keeping a change frame took p50/p95 600/862 ms.
- A cold Qwen vision request took 16,571 ms, against 8,855 ms on a quiet machine.

### Failures seen under memory pressure (not hidden)

- **b3:** the STT sidecar died while loading: `OpenBLAS error: Memory allocation still failed after 10 retries`. At that moment, free RAM was **232 MB**. Another agent's node processes held 782 MB and another llama-server was loaded.
- **b2:**
  - Qwen returned **empty answers** in the load loop in both b2 runs (plain and 150 s hold). llama-server's working set had been paged down to 141–147 MB of its ~3.8 GB private memory.
  - The loop now records empty answers and errors instead of aborting. In b4 there were 0 empty answers and 0 errors.

**Conclusion.** On this 8 GB laptop, STT (~1.05 GB) + Qwen (~3.8–4.1 GB committed, 0.9–1.2 GB resident) + SPIDY (~0.65 GB) fit only when little else runs. Two test runners or a second model push it into paging, and then STT can fail to load. This is a real limit of the hardware, not a SPIDY bug, but the owner should know it.

## 3. Stop never waits on heavy work

Stop latency was measured with `stop-latency.test.ts`: 20 runs each, trigger → last injected input.

| Trigger | Idle p50 / p95 / max | Under STT + Qwen + observer load p50 / p95 / max |
|---|---|---|
| Stop | 0.13 / 1.70 / 2.09 ms | 1.53 / 4.36 / 4.38 ms |
| The person presses a key | 1.51 / 3.37 / 1,269 ms (one outlier) | 2.39 / 9.23 / 15.84 ms |
| Stop during a long mouse move | 0.34 / 0.75 / 0.88 ms | 1.00 / 2.12 / 4.42 ms |

`stop-e2e.test.ts` used the real Qwen and STT (b2). In every case: 0 helper calls and 0 injected inputs after Stop.

| Case | Runs | Trigger → last inject p95 | Other measurements |
|---|---|---|---|
| Qwen streaming its plan | 3 | 1.22 ms | Stop resolved p95 16.8 ms<br>next request's first token 144 ms |
| 3-frame Qwen request | 3 | – | abort → request closed p95 7.16 ms |
| STT listening (file replay) | 5 | 9.82 ms | Stop resolved p95 17.3 ms<br>STT RSS 1,044 MB |

The Esc-Esc case failed once in b2: the ledger was not closed within 2 s while Qwen and STT were loaded. It passed in b3 (5 runs, ledger final p95 173 ms) and in b2's earlier recorded run (20 runs, p95 157 ms). It is listed as an intermittent failure.

## 4. Limits put in place (unit-tested)

| Limit | Where | Test |
|---|---|---|
| **Frame-ring byte cap.** 8 MB by default, besides 24 frames / 60 s. The oldest frames go first; the newest two (before and current) are always kept. | `src/main/agent/observer.ts` `maxBytes` | `observer.test.ts` "a byte cap drops the oldest frames…" |
| **A change frame is kept even if the screen never settles** (for example, a playing video). It is kept after 700 ms, at once for a new window, and at most once every 5 s for the same window. Before this, the observer waited for calm forever and missed app switches next to a video. | `observer.ts` `maxPendingMs`, `unsettledEveryMs` | `observer.test.ts` "a change next to a playing video…" |
| **Keeping a change frame no longer blocks sampling.** The keep includes a UI Automation read of 600–900 ms. Sampling now keeps going while it runs, and only one change keep runs at a time. | `observer.ts` `changeKeeping` | All observer unit tests. Live: the SCR-02 capture-rate check passed in b4 after failing in b3 (1.79 Hz). |
| **The window list is read beside the sampling.** Before this, a tick waited for the helper's window list, which could queue behind a UI Automation read, so ticks were skipped. Stale answers are dropped by sequence number. | `observer.ts` `windowsReading`, `winSeq` | All observer unit tests. Live, acting mode: before, 2.85 Hz with 11 of 28 ticks skipped (b6); after, 3.86–3.92 Hz with 0 skipped (b7–b10). |
| **A window switch is kept at the first check that sees it**, without waiting for the screen to settle. | `observer.ts` `switched` | `observer.test.ts` "another window in front is kept at the first check…" |
| **A sudden large change (a scroll) during video motion is kept within about 1 s.** Any change of 10% or more between two checks lifts the 5 s limit for unsettled screens to 1 s. | `observer.ts` `burstAt` | `observer.test.ts` "a scroll while a small video plays…". Live: the scroll was seen in b10, where b8 had missed it while a hover preview played. |
| **A frame whose window changed during its UI Automation read is dropped.** Otherwise the picture could show the new window under the old window's name and password mask. The next check keeps it properly. | `observer.ts` `dropped` | `observer.test.ts` "a window that comes to the front during the UI Automation read…" |
| **The STT sidecar runs at ABOVE_NORMAL priority**, because STT lag doubled under load (section 2). | `src/main/spidy/sidecar.ts` `priority`, `src/main/spidy/voice.ts` | `spidy.test.ts` "a sidecar can run at a set OS priority…". Its live effect under load is **not yet measured**. |
| **Model retries are bounded.** At most 2 attempts, abort-aware, retried only on rate_limit/server/network/timeout. Out-of-memory becomes `resources`: no retry, one context-shrink attempt. | `src/main/providers/*` (existing) | `providers.test.ts`, `ollama.test.ts` (existing) |
| **Qwen is unloaded when idle under Default** (keep_alive 0). Fastest keeps it loaded for 15 min (SET-05). Measured above: unloading frees ~2.4 GB VRAM and ~4 GB commit. | `providers/speed.ts` (existing) | `ollama.test.ts` SET-05 |

### Not done

- Image-buffer reuse in the capture path was not changed. Frames are JPEG-encoded per grab, and per-grab cost was already small: still 28–40 ms, peek 10–31 ms.
- Compare retries belong to AGENT 3 (compare.ts) and were not touched.

## 5. Change-frame latency: cause found and fixed (Lead decision: keep the mask, keep the 1.5 s limit)

A kept change frame is masked from password fields, so it waited for a full UI Automation read of the window (all controls with names, roles and patterns) and for the full window list. Both were slow on big windows and on a busy machine. Measured before the fix:

| Measure | Before |
|---|---|
| Keep p50 / p95 | 1,310 / 1,446 ms (b10)<br>1,451 / 1,862 ms (b13) |
| "pre" step (window list read inside the keep) | p50 400 ms, p95 0.9–1.4 s (b14, b17 run 1) |

The fix:
- **Helper `passwords {hwnd}`** (`native/Helper.cs`, `Uia.Passwords`): one `FindAll(TreeScope.Descendants, IsPasswordProperty = true)`, with a CacheRequest holding only `BoundingRectangle` (AutomationElementMode.None). The observer uses it for every change frame's mask. The full read still runs, after the picture, to fill in the frame's element summary, one at a time. The planner's own full read is unchanged. If the quick search fails, the observer uses the full read before the picture, as before: a frame is never left unmasked.
- **Helper `foreground`:** one `GetForegroundWindow` call, never queued behind a slow read. With the existing `window {hwnd}` command, the observer tells which window is in front, and confirms it after the picture, without reading the whole window list. The list is still read at 2 Hz in the background and is the fallback.

**Before the picture, the quick password search against the full read** (median of 6 each, same window, same run, from `screen-overlay.test.ts` "SCR-01 mask"):

| Window | Quick search, busy machine (b13 run 2) | Full read, busy | Quick search, quiet machine (b18 runs 1 and 2) | Full read, quiet |
|---|---|---|---|---|
| File Explorer | 486 ms | 1,491 ms | 82 / 86 ms | 286 / 307 ms |
| Chrome (YouTube) | 69 ms | 762 ms | 24 / 25 ms | 145 / 157 ms |
| Excel | 439 ms | 1,028 ms | 72 / 84 ms | 165 / 182 ms |
| Notepad | 92 ms | 200 ms | 23 / 22 ms | 41 / 37 ms |
| Window with a password field | 221 ms | 356 ms | 49 / 46 ms | 70 / 75 ms |

**After the fix** (b18, the final code, two full overlay runs):

| Run | Keep p50 / p95 | Window step ("pre") p95 | Mask search p50 / p95 | Dropped | Switch seen after (move / Chrome / scroll / Explorer / Excel) |
|---|---|---|---|---|---|
| 1 | 80 / 177 ms | 17 ms | 23 / 120 ms | 0 | 802 / 560 / 1,159 / 477 / 539 ms |
| 2 | 152 / 179 ms | 1 ms | 103 / 120 ms | 0 | 894 / 559 / 1,207 / 443 / 515 ms |

All switches are within the 1.5 s limit in both runs.

**The mask still holds after a switch** (live, the window with a password field brought to the front):

| Run | Frame kept after | Password field mean brightness | Plain field beside it |
|---|---|---|---|
| b14 run 1 | 1,263 ms | 0 (black) | 255 |
| b14 run 2 | 836 ms | 0 (black) | 255 |
| b17 run 2 | 595 ms | 0 (black) | 255 |
| b18 run 1 | 669 ms | 0 (black) | 255 |
| b18 run 2 | 692 ms | 0 (black) | 255 |

Unit tests in `observer.test.ts`:
- the picture waits only for the quick search, and the full read comes after;
- a failed quick search falls back to the full read before the picture;
- a switch is told without one window-list read;
- a frame whose window changed during the read is dropped.
