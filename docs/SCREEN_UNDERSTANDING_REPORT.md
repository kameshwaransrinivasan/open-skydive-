# Screen understanding and overlay report (Agent 4, 28 December 2026)

Scope: capture (`src/ui/capture.ts`), observation (`src/main/agent/desktop-live.ts`, `src/main/agent/observer.ts`), UI Automation (UIA) grounding (`native/Helper.cs`) and the overlay (`src/ui/overlay.tsx`).
Only measured numbers appear here. Anything not run is marked **NOT VERIFIED**.

## Machine and displays

- **One monitor.** Multiple monitors could not be tested on this laptop: **NOT VERIFIED**. Rotation other than 0° was not tested either: **NOT VERIFIED**.
- **Helper view** (new `monitors` method): `\\.\DISPLAY1`, 1920×1080 physical, 144 Hz, **96 DPI (scale 1.0)**, rotation 0°.
- **Electron view:** **scale factor 1.07** for the same display. The difference is the Windows *Text size* setting (107%): Chromium folds it into its device scale factor, while the per-monitor DPI stays 96. So this machine does test a fractional overlay scale.
- **Bug found and fixed:** at 1.07, Electron's DIP→physical conversion gave the display as 1921×1081. Observation regions now snap to the helper's monitor rectangle when the two agree within 3 px. Measured after the fix: 1920×1080.

## Observation during actions

| Item | Status |
|---|---|
| Settle detection after every action | **Live.** The orchestrator calls `desk.settle(...)`: 2500 ms for `open`, 1200 ms otherwise. It waits for two calm 96×54 signatures under 0.4% change, 80 ms apart. |
| Timestamp on each observation for the model | **Live.** `Frame.at` is set in the capture window at grab time. `prompt.ts` prints `Screen seen at hh:mm:ss, N s into the task`. |
| Timestamped frame ring, adaptive sampling, before/after frames (`VisualObserver`) | **Implemented and unit-tested, but NOT wired into the app.** Nothing in `src/` creates a `VisualObserver`; only its `ObserverSource` type is referenced. Wiring it needs `main.ts` and `orchestrator.ts`, which belong to the lead (snippet below). Behaviour covered by `tests/unit/observer.test.ts` (9 tests): 4 Hz sampling while acting and 1 Hz while waiting, window list at 2 Hz, before/after frames, at most 24 frames and 60 s, timestamps on every frame, and a timeline of the form `[-2.0s] before "Open chrome" …`. |
| Background UIA reads by the observer | **Turned on** (`backgroundUia = true`). The helper now keeps element ids for the last 8 snapshots of each lane, so a background read no longer voids the plan's ids. Verified in `uia-watchdog.test.ts`. |

## Measured costs

Two runs of `tests/integration/screen-overlay.test.ts`, with the person using the computer in between (so these are figures under load). Run 1 / run 2:

| Measurement | Result |
|---|---|
| UIA read in `observe()`, Notepad, fresh (10 reads) | p50 57 / 199 ms; p95 115 / 272 ms |
| Same, served from the new read cache (5 of 5 reads hit it) | p50 23 / 41 ms; max 28 / 43 ms. This is mostly the 96×54 peek that confirms the screen has not changed. |
| Frame grab (`capture:grab`: 1366×768, JPEG q0.82, mask and marks) | p50 63 / 96 ms; p95 139 / 275 ms |
| JPEG size per frame (base64) | 182-230 KB |
| Frame ring with 24 real frames from the live stream (JPEG strings + signatures + per-frame fixed cost) | **4.29 / 5.39 MB** |
| Chrome, YouTube home in a new window: UIA snapshot, default budget (1500 ms) | first read 179-509 ms; then 48-270 ms. 19-39 elements; never truncated or timed out. |
| Chrome, `youtube.com/@YouTube/videos`, the page the acceptance test needs | first 323 ms; then 150-356 ms. 73 elements; never truncated. The newest videos come first, with their titles as hyperlinks and their age as text ("10 days ago"), so "last video" can be grounded from UIA. |
| Chrome, YouTube home, tight budget (400 ms budget, 600 ms deadline) | 146-188 ms; all 39 elements read every time |
| `observe()` on Chrome/YouTube: first, then cached | UIA 106 ms first, then 15-40 ms cached; grab 44-75 ms |

The Phase 0 figure of up to 5 s for a Chromium page was not reproduced on these pages. The improvements below cap it regardless:
- **Partial results on the deadline.** A snapshot that runs past its deadline (budget + 700 ms) now returns the elements read so far, marked `timedOut`. Before, the timeout threw everything away.
- **Read cache in `observe()`.** A read is reused for up to 3 s when all of these hold: same window, title and rectangle; same capture stream; no action since (every `act`, `open`, `navigate` and `cancel` clears it); the live signature changed by under 0.4%.

**NOT VERIFIED:** a signed-in YouTube session with a long, fully loaded page, and a deliberately slow page that hits the deadline (`timedOut: true` is tested only through the helper's simulated slow path).

## Overlay

Measured in `tests/integration/screen-overlay.test.ts`: the real app, real Notepad, and the overlay's own DOM converted to physical pixels as origin + CSS px × scale.

| Check | Result |
|---|---|
| Box drawn on Notepad's **File** menu vs its UIA rect [210, 192, 43, 33], at Electron scale 1.07 | **error 0 px** on x, y, width and height (allowed 2 px), both runs |
| Pointer kind: its tip lands on the element's centre | **0 px** error, both runs |
| Drawings follow their element when the window moves (Notepad moved by +220, +110 px) | box and pointer caught up within **172 / 33 ms**, 0 px error. New: `DrawStyle.el` was set by the orchestrator but nothing followed it. `LiveDesktop` now re-reads the element's rect every 250 ms on the background lane while a drawing is tied to it. It stops following when the element is gone or the drawing's time is up. |
| Clear all drawings | overlay empty; following stops |
| Each kind, custom colours, and clearing drawings / pointers / notes separately | covered by the existing `ui.test.ts` (not re-run in this session: **NOT VERIFIED** today) |
| `clearOverlay('pointers')` removes the **pointer** kind | **FAILS: bug in `main.ts`**. It removes arrows only. Kept as `test.fails` so the suite stays green until the lead fixes it. |
| Multiple monitors, negative-origin monitors, rotation 90°/270° | **NOT VERIFIED** (one monitor). The code path is per-display windows with origin + scale, and the helper's `monitors` reports rotation. |

## Changes the lead needs to make

1. **Wire the observer** (main.ts and orchestrator.ts). Without this, before/after frames and the timeline are not live:
   ```ts
   // main.ts, after `const live = new LiveDesktop(...)`
   const observer = new VisualObserver(live.observerSource());
   // pass `observer` to the Orchestrator; on stopAll: observer.reset(); observer.setMode('idle');
   // orchestrator.ts, around each executed action (where desk.settle is called now):
   const aid = randomUUID(); await this.observer?.beginAction(aid, describe(c));
   /* ...run the action..., then after desk.settle(...): */ await this.observer?.endAction(aid);
   // prompt: add this.observer?.timeline(6) lines under the step header (already timestamped, e.g. "[-1.2s] after ...").
   ```
2. **Drawings must follow from main's list**, so a drawing cleared from the panel is never brought back:
   ```ts
   live.drawingsNow = () => drawings; // main.ts, right after creating `live`
   ```
3. **Bug fix in `clearOverlay`**: `'pointers'` must also remove the pointer kind:
   ```ts
   what === 'pointers' ? !['arrow', 'pointer'].includes(d.kind) : ...
   ```
   Then change `test.fails` to `test` in `tests/integration/screen-overlay.test.ts`.
4. Optional: show the helper's new `uia_hung` and `lane_restarted` events in the log or status (`helper.on('uia_hung', ...)`).
