# Window capture: final report (28 December 2026, Agent 2)

## Two kinds of capture, kept separate (`src/main/agent/desktop-live.ts`)

- **Full desktop:** Electron's capture stream of one display. The display is chosen in Settings, or it is the display the active window overlaps most.
- **Individual window (one-app mode):** the stream of `window:<hwnd>` only.
  - **If the window is gone:** a handle that is no longer listed, or whose process or class changed (a reused handle), raises an error ("The app you limited me to is closed…"). There is **no fallback** to another window or to the desktop.

The two are chosen by `ensure()` from the same `observe()` call. The supported-apps test checks both for every app, and they give different regions: the window rect vs `0,0,1920,1080`.

## Reliability added this round (`observe`)

| What | How |
|---|---|
| Revalidation | After the picture is grabbed, the window is read again by handle (`checkWindow`). If it closed, was reused, was minimized, moved or resized while its controls were being read, the look is taken again once, so a picture of one place is never paired with the controls of another. |
| Blank-picture rejection | `src/main/windows/frames.ts` `isBlankSignature` (≤ 2 grey levels and std < 1.5 on the 96×54 signature). A blank picture is grabbed once more; if still blank, it is **not** given to the model (jpeg dropped; controls are still read). A dark screen with text is not blank (unit-tested). |
| Monitor selection | `displayOf` now uses `monitorOfRect` (largest overlap, as Windows' `MonitorFromWindow` decides) on the helper's physical monitor list, matched to Electron's display by its physical rect. Fallback: the window's centre. |
| Coordinates | Physical pixels throughout (helper is Per-Monitor-V2). `src/main/windows/monitors.ts` holds the mapping: picture ↔ desktop, normalized rects, clipping, physical → DIP per monitor. It is unit-tested with negative origins and 125 % / 150 % scales (`tests/unit/window-monitors.test.ts`, 8 tests). |
| Typed errors, retries, cancel, timeouts | `waitForWindow` (`not_found` / `ambiguous` / `timeout` / `cancelled`); `checkWindow` (`closed` / `reused` / `hidden` / `minimized`); capture requests time out (6 s; 12 s to start a stream). |

## Consumers: one capture path

| Consumer | Path |
|---|---|
| Qwen screen understanding (each planning look) | `LiveDesktop.observe` |
| Screen observer | `LiveDesktop.observerSource()`: the same stream (never a second one), `frontWindow` |
| SCR-02 (earlier/current frames) | The observer's ring of `observe` / `still` frames |
| Action verification | `settle()` signatures from the same stream; the next `observe` |
| Visual overlays | Element rects from the `observe` read; `followTick` re-reads `elementRect` |
| Desktop automation | `live.act` → helper, bound to the handle (`bound`) |
| Planner benchmark capture | The helper's `elements` and `windows` (same helper), `waitForWindow` + `checkWindow` |

## Evidence (real, this laptop: one 1920×1080 display at 100 %)

- **`supported-applications.test.ts`:** all 10 apps captured through the real app's `observe`. Each picture was non-blank and its region equalled the window rect. Each capture followed the window after a move to (240, 150) and a resize to 1000×700. `test-results/supported-applications.json`, `-run1.json`.
- **`window-capture.test.ts`:** 3 passed. Capture validation, refusal while minimized, re-check after.

## Limits

- **Pictures are taken in Electron's renderer.** A window covered by another is captured as Windows composes it (Windows Graphics Capture shows the window's own surface); the region is the window rect.
- **Multi-monitor capture on a real second display is not verified.** See `FINAL_MULTIMONITOR_REPORT.md`.
