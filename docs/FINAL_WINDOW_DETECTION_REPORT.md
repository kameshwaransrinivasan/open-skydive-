# Window detection: final report (28 December 2026, Agent 2)

## One implementation

All window lookups in the app go through `src/main/windows/locate.ts`.

**Audit:** `grep` for `windows()`, `foreground`, `.find((w)` and title matching across `src/`.

**Migrated this round:**

| Where | Before | Now |
|---|---|---|
| `main.ts` `prepare()` (keyboard back to the person's app) | own `find(!minimized && !own)` | `frontWindow(list, own)` |
| `main.ts` `echoGuard()` (media in front) | `find(foreground)`, which could be SPIDY's own panel | `frontWindow(list, own)` |
| `main.ts` `openApps` | own pid filter | `otherWindows(list, own)` |
| `desktop-live.ts` `open()` "already open" | `before.find(isWindowOf)`, first in z-order | `windowOfApp(list, name, own)`: ranked (front, not minimized, most recent), own excluded |
| `desktop-live.ts` `navigate()` title wait | `find(hwnd)` in the list | `checkWindow` on the handle: a closed or reused handle fails the step |
| `desktop-live.ts` one-app capture | `find(hwnd)` only | `WindowHandle`: handle **and** process + class identity on every look |
| `desktop-live.ts` observe → `windows` | own pid filter | `otherWindows` |
| `tests/integration/desktop-apps.test.ts` | own `find` by title | `waitForWindow({ where })` |

**Already on the module:**
- `observer.ts` and `desktop-live.ts observe`: `frontWindow`;
- `orchestrator.ts`: `isWindowOf`, `pick`;
- `main.ts` one-app setting: `pick`;
- the planner capture, SCR-02 and window-capture tests: `waitForWindow`.

**Not migrated (not my files):** `screen-overlay.test.ts` and `youtube-flow.test.ts` still use small `find` lookups by process and newness. Each is listed for its owner in `scratchpad/team/reports/requests.md`.

## The module

| Function | Covers |
|---|---|
| `chooseWindow` | Matching by handle, pid, process, image path, class, "opened since", excluded pids, minimized policy, size, monitor and a condition. The title only ranks candidates unless `titleRequired`. Supports `pick: 'only'` (fails as `ambiguous`) and preference tiers. Failures are typed (`not_found` / `ambiguous`) and list the closest windows with why each was rejected. |
| `waitForWindow` | Retries, timeout, `stableMs`, `titleWaitMs`, AbortSignal cancel (`cancelled`), `timeout`. |
| `checkWindow` | `closed`, `reused` (Windows reuses handles: different pid or class), `hidden`, `minimized`, plus what changed. |
| `windowDiff` / `windowEvents` | Moved, resized, minimized/restored, maximized, fullscreen, title changed, monitor changed, front/back; opened/closed/foreground events. A reused handle is reported as closed + opened. |
| `frontWindow`, `otherWindows`, `windowOfApp`, `isWindowOf`, `pick` | The window in front (SPIDY's own skipped), other windows, an app's window by name. |
| `WindowHandle` (new) | A remembered window that is trusted only while it is the same process and class; never switches silently. |
| `browserPage` | Address bar, error-page title, web content exposed. |

**Helper (`native/Helper.cs`):** for each window it reports handle, pid, exe path (`QueryFullProcessImageName`), class, visible (`IsWindowVisible` + DWM cloaking), DWM frame bounds, minimized, maximized, fullscreen, monitor and foreground. `window {hwnd}` reads a single handle. This round it also reads **`DataItem` values** (spreadsheet cells), alongside the link addresses added earlier.

## Evidence

| Test | Result |
|---|---|
| `tests/unit/window-locate.test.ts` | 16 passed. Adds `windowOfApp` (Chrome tab naming Notepad is not Notepad), `otherWindows`, `WindowHandle` (moved + title change followed; reused / closed refused). |
| `SPIDY_WINDOWS=1 … window-capture.test.ts` | 3 passed, 1 skipped (multi-monitor). Notepad open/move/resize/maximize/minimize/restore/close; Explorer new `CabinetWClass` window; two windows of one Chrome process; `only` → ambiguous; F11 fullscreen. **The 404 check now waits for the new page title, and the live page is reported as `error page` ("404 Not Found - Google Chrome").** `test-results/window-capture.json` |
| `SPIDY_APPS=1 … supported-applications.test.ts` | 10/10 apps, discovery and process identity checked independently with PowerShell `Get-Process`. See `FINAL_SUPPORTED_APPLICATIONS_REPORT.md`. |
| `tests/integration/desktop-apps.test.ts` | 4 passed after the lookup migration. |
| Unit suite | 25 files, 396 tests passed; `tsc` clean (28 Dec, after all teams' edits at that time). |

## Helper: controls UI Automation described poorly (Lead request, after the planner reached 30/32)

The planner's last two failures came from what the helper could see. Both are fixed in `native/Helper.cs`.

| Gap | Root cause | Fix | Live evidence (`SPIDY_WINDOWS=1 … uia-fallbacks.test.ts`, 2/2) |
|---|---|---|---|
| Explorer listed no navigation-pane items (Downloads, Documents…) | The pane is a UIA tree whose root item ("Desktop") is hidden: off screen, with no rectangle. The walk skipped off-screen elements **and their children**, so every visible item under that root was lost. | An off-screen `TreeItem` with an empty rectangle is walked into without being listed. This is general: any tree view with a hidden root. | 18 navigation items with places and selection: Home, Gallery, Downloads, This PC, Network, Documents, OS (C:)[Selected]… |
| Excel's Name Box had no name | No name in UI Automation, MSAA (`accName` of its client) or `WM_GETTEXT`, and no label (checked 28 Dec). | A minimal `KnownNames` table (process image + AutomationId → name). It holds one control, Excel's Name Box (ComboBox 13 and its Edit 1001). This **is** app-specific; there is no source to read the name from. | ComboBox and Edit "Name Box" |
| Excel exposes only filled cells (A1:B4); "B5" had nothing to point at | Excel's grid gives UIA elements only for cells with content. `GridPattern.GetItem` returns nothing for empty cells. | Spreadsheet grids (A1-style cell names) get the empty cells next to the data: one row below, one column right, and the corner. They are placed from the measured row and column positions, marked `inferred: true` with value `""`. The grid's `SelectionPattern` marks the selected cell. General for A1-named grids. | A5, B5, C1–C5 inferred; B5 directly below B4 (≤ 2 px); A1 Selected |

An MSAA (oleacc) fallback for native trees and unnamed controls was tried first. It was removed again: the real Explorer cause was the hidden root, and MSAA gave Excel no name either. No unverified COM path was shipped.

**After the fix:** `explorer-folder` and `excel-sheet` recaptured; full planner benchmark **32/32 cases, 96/96 runs** (`test-results/planner-trials-after-5.json`). In the passing actions, #51 is the TreeItem "Downloads" and #5 is the Edit "Name Box".

## Limits

- **Windows Store apps:** Calculator and Settings are hosted by `ApplicationFrameHost.exe`. Their identity is the frame process plus class `ApplicationFrameWindow` plus title, because Windows itself does not give the frame the app's own image.
- **Office 2016 on this laptop is not activated.** Each Office app opens a modal "Microsoft Office Activation Wizard" (`NUIDialog`, same process) that takes the front. `frontWindow` correctly reports that dialog as the active window; the agent sees it, as a person would.

## Open popup menus (added 28 Dec, evening)

A drop-down or context menu is not part of its app window's UI Automation tree. It is a separate top-level window, so before this change SPIDY could not see that a menu had opened.

- **Win32 menus** (menu-bar drop-downs, context menus) are untitled windows of class `#32768`.
- **Windows 11 XAML menus** use a windowed popup. Notepad's File menu is class `Microsoft.UI.Content.PopupWindowSiteBridge`, titled "Pop-upHost", and was previously listed as an ordinary window.

What the helper does now:

- **`windows`** lists every visible popup menu with `menu: true`. For a XAML popup class (`Xaml_WindowedPopupClass` or `Microsoft.UI.Content.PopupWindowSiteBridge`), that requires UI Automation to find a Menu or MenuItem inside it, so tooltips and other flyouts are not marked as menus. A "yes" is cached per handle. A "no" is asked again after 400 ms, because a flyout can fill in after it appears.
- **`elements`** for a window first lists any open popup menus of the same process, as `role: "Menu", popup: true` followed by their MenuItems, then the window's own controls. The items are found by a direct MenuItem search, because XAML nests them under hidden, off-screen hosts. `agent/changes.ts lookState` therefore reports "a menu opened (New tab, New window, …)" without any change to it.
- **`menus {pid?}`** is a new command. It returns each open popup menu with its items: name, rect, enabled.

Effect on window choice:

- `chooseWindow`, `frontWindow` and `otherWindows` never treat a menu as an app window. The open-apps list and the planner's list of other windows leave menus out.
- `windowEvents` reports a menu opening or closing.
- `openMenus(list, pid?)` lists the menus in a window list.

Verification:

- **Unit:** `tests/unit/window-menus.test.ts`, 5 tests.
- **Live:** `tests/integration/uia-fallbacks.test.ts`.
  - Windows 11 Notepad: a real click on File gives a XAML popup listed as a menu, and 13 items read with the window (New tab … Save as … Exit). Escape closes it.
  - System Information: a real click on File gives a `#32768` window, and 6 items (Open..., Close, Save..., Export..., Print..., Exit).
  - Notepad stays the window in front.
