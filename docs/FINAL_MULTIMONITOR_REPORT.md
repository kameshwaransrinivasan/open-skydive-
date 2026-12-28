# Multi-monitor: final report (28 December 2026)

**Status: NOT VERIFIED.** This laptop has one display: `\\.\DISPLAY1`, 1920×1080, scale 1.0, primary. That is what Windows reports (helper `monitors`, `test-results/window-capture.json`). No virtual display driver was installed: that needs the owner's authorization.

## What is implemented

| Part | Where | Tested |
|---|---|---|
| Monitor enumeration: physical rect, work area, DPI (`GetDpiForMonitor`), scale, rotation, refresh, primary | `native/Helper.cs` `Monitors()`, helper `monitors` | Live on the one display |
| Per-Monitor-V2 DPI awareness (rects, UIA, input in physical px) | `Helper.cs` `SetProcessDpiAwarenessContext(-4)` | Live, one display |
| Each window's monitor (`MonitorFromWindow` → device), fullscreen against its own monitor | `Helper.cs` `Describe` | Live: every window was on a reported monitor (window-capture suite); F11 fullscreen detected |
| Geometry: virtual desktop with negative origins, point → monitor, rect → monitor by largest overlap, picture ↔ desktop, normalized rects, clipping, physical → DIP per monitor scale, arrangement change | `src/main/windows/monitors.ts` | **Unit tests only** (8): 3-monitor arrangement with a 150 % monitor at x −2560 and a portrait one at y −1920 |
| Capture display for the active window: the monitor it overlaps most, matched to Electron's display by physical rect | `desktop-live.ts` `displayOf` | Live only with one display |
| Overlay origin and scale per display; DIP ↔ physical rounding correction from the helper's rect | `desktop-live.ts` `physical()`, overlay | `screen-overlay.test.ts` on one display (within 2 px) |
| Monitor change of a window detected | `windows/locate.ts` `windowDiff` ("monitor changed") | Unit test |

## Physical test still required (second display)

1. **Connect a second monitor** (any resolution). Ideally:
   - set it to a different scale (e.g. 150 %) in Settings › Display;
   - place it **left of** the laptop panel, so it has negative x.
2. Leave the computer alone and run:
   - `$env:SPIDY_WINDOWS='1'; npx vitest run tests/integration/window-capture.test.ts --no-file-parallelism`. Its monitors case is skipped today because only one display is connected. With two, it moves a window onto the second display, expects "monitor changed", and captures it there.
   - `npx vitest run tests/integration/screen-overlay.test.ts --no-file-parallelism`: overlay geometry against UI Automation rects. Its results list both displays' scale and rotation.
   - `$env:SPIDY_APPS='1'; $env:SPIDY_APPS_ONLY='notepad,chrome'; npx vitest run tests/integration/supported-applications.test.ts --no-file-parallelism` with the test windows placed on the second display.
3. **Manual check in the app** (Example 5 of the spec):
   - drag a window from monitor 1 to monitor 2;
   - ask SPIDY to "click File";
   - confirm the click lands, the marker overlay is drawn on the right monitor at the control, and the panel's capture follows to the second display.

Multi-monitor stays unverified until these pass on real hardware.
