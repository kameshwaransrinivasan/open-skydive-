# Universal Windows window detection and capture (28 December 2026)

## 1. What was wrong

The app and its tests had **separate window-lookup implementations**:

- `desktop-live.ts` picked the active window, the browser and a newly opened window with its own inline rules.
- `observer.ts` picked the window in front with another copy of that rule.
- The tests matched **titles** (`/YouTube - Google Chrome/`, `x.title === 'SPIDY test window'`).

A title is the least stable property of a window: a page that loads, fails (404) or changes its name makes a title lookup
report "no window" even when the window is there. That is exactly the planner-capture failure.

The helper also never read a link's address (see section 5).

## 2. The common module: `src/main/windows/locate.ts`

Identification uses what Windows reports for each window, from the native helper (`native/Helper.cs`):

| Property | Source |
|---|---|
| HWND | `EnumWindows`; new `window` command: one handle, listed or not (`IsWindow`) |
| Process id, process name | `GetWindowThreadProcessId` |
| **Executable path** (new) | `QueryFullProcessImageName` (limited-information access; cached per pid) |
| Window class | `GetClassName` |
| Visibility | `IsWindowVisible` + DWM cloaking (cloaked or untitled tool windows are not listed) |
| Bounds | DWM extended frame bounds (physical px, per-monitor DPI aware) |
| Minimized / **maximized** (new) / **fullscreen** (new) | `IsIconic`, `IsZoomed`, and the rect covering its monitor |
| **Monitor** (new) | `MonitorFromWindow` → device name |
| Foreground | `GetForegroundWindow` |
| Title | `GetWindowText`; used **to rank only**, unless `titleRequired` |

The module's functions:

| Function | What it does |
|---|---|
| `chooseWindow` | Filters by handle, pid(s), process name, image path, class, "opened since" (`newSince`), excluded pids (SPIDY's own), minimized policy, minimum size, monitor and an extra condition. It ranks by title match, then foreground, then not minimized, then z-order, then size. Preference tiers are supported. It returns the window and why it was chosen, or `not_found` (with the closest candidates and why each was rejected) or `ambiguous` (when exactly one was required). |
| `waitForWindow` | Retries, with a timeout and `stableMs` (the same window must keep fitting). `titleWaitMs` waits for a page title without making it a requirement. It can be cancelled (AbortSignal) and returns a typed failure. |
| `checkWindow` | Re-checks a known window before it is used. **Closed** = handle gone; **reused** = the handle now belongs to another process or class, which happens because Windows reuses handles; also hidden or minimized. It lists what changed. |
| `windowDiff` / `windowEvents` | Opened, closed, moved, resized, minimized/restored, maximized, fullscreen, title changed, monitor changed, foreground changed. |
| `frontWindow`, `isWindowOf`, `pick` | One rule each for the window in front, "the app named X" and the one-app capture setting (Settings). |
| `browserPage`, `ERROR_PAGE_TITLE` | Whether a browser window shows the page asked for: address bar matches, title is not an error page, web content exposed. |

## 3. Who uses it

| Consumer | Before | Now |
|---|---|---|
| Screen observer (`observer.ts`) | own front-window rule | `frontWindow` |
| Qwen screen understanding: each planning look (`desktop-live.ts observe`) | inline rule | `frontWindow` |
| Windows automation: navigate (browser choice) | 5 chained `find`s | `chooseWindow` with tiers; `checkWindow` before typing into it |
| Windows automation: open (new window) | inline `!known.has(hwnd)` | `chooseWindow({ newSince })` |
| "Already open" / one-app capture (`orchestrator.ts`, `main.ts`) | in `orchestrator.ts` | `isWindowOf`, `pick` from the module |
| SCR-02 test | title equality | `waitForWindow({ pid, exe, title })`; `frontWindow` |
| Planner benchmark capture | title regex | `waitForWindow` (pid + image + class + `newSince`), `checkWindow` before capture, page check |
| Window capture tests | none | `tests/integration/window-capture.test.ts` |
| Visual overlays | follow the element rects of the window read by `observe` | unchanged; they use the window chosen by `frontWindow` |

**Capture.** Full-desktop capture (one display) and individual-window capture (Settings › one app) stay separate in
`desktop-live.ts ensure()`. The individual-window stream is chosen by **handle** (`window:<hwnd>` source id), never by
title. A capture source that cannot be found is an error, not a fallback to another window.

**Not changed.** The Electron capture stream itself.

**Not covered by the module.** `main.ts` still finds the window under the panel with its own `find` (one line, for
focus return).

## 4. Tests

**Unit tests:** `tests/unit/window-locate.test.ts`, 13 tests, all passing. They cover:

- two Chrome windows of different processes and of the same process;
- Edge vs Chrome (same class, different image);
- Notepad, Explorer, minimized Excel;
- `newSince`, tiers, ambiguity;
- the front window skipping SPIDY's own;
- move, resize, maximize, minimize/restore, title and monitor changes;
- closed or reused handles;
- opened/closed/foreground events;
- retries, cancel and timeout;
- the browser page check, including a 404 named as an error page.

**Live suite:** `SPIDY_WINDOWS=1 npx vitest run tests/integration/window-capture.test.ts`, on this laptop. Result: **3 passed, 1 skipped**.

| Case | Result | Evidence (`test-results/window-capture.json`) |
|---|---|---|
| Notepad (Windows 11 Store app: `…\WindowsApps\…\Notepad.exe`, class `Notepad`): found by image + `newSince` (or the existing window as a tab, by title); captured; moved, resized, maximized, minimized (refused for capture while minimized; restored and captured), restored; closed → `checkWindow` = closed | PASS | capture std 26.3, 286 colours |
| File Explorer: new `CabinetWClass` window of the shared `explorer.exe`; captured | PASS | std 20.0, 461 colours |
| Chrome: two windows of **one** process (same pid) told apart; "exactly one" without a title → `ambiguous`; with a title → the right one; Google and YouTube pages checked; YouTube navigation by the address bar to the search results; F11 fullscreen on and off detected | PASS | google 32 content controls, youtube ready, search 29 |
| Monitors and display scaling: every visible window is on a monitor the helper reports (1 display, scale 1.0) | PASS, then **skipped**: multi-monitor needs a second display | 6 windows checked |

**Capture validation.** Each capture brings the window to the front, re-checks handle, process and class before and
after, refuses if the window moved, changed or lost the front, and refuses a blank picture (one colour).

## 5. Found and fixed along the way

- **Link addresses were never read.** The helper read a control's value only for Edit, ComboBox, Document and Spinner. Every link reached the agent without its address, so `resolve.ts`'s video-link and channel-link hints could never fire on a real page.
  - **Fix:** links now carry their value (address).
  - The planner prompt does not print link addresses, so its length is unchanged.
  - With this fix, the hint on the Videos tab names the newest video.
- **Occluded Chrome windows expose no web content.** A window behind another showed 0 content controls. A page is checked only after its window is brought to the front, which the agent's own look already does with the window in front.

## 6. Not shown

- **Multi-monitor:** not testable here (one display).
- **Live 404 detection:** in the window suite, after typing the old `@aiwiththiru` address, the check ran before Chrome replaced the previous page's title, so it reported "ready". The live 404 title was seen in the planner-capture run, and the unit test covers it. The suite does not yet wait for the new page's title.
- **Edge and Settings:** covered only by unit tests with recorded window properties, not by a live run.
- **Spreadsheets:** Excel is covered by the planner capture (`XLMAIN`, found by image and title), not by the window suite. Excel reported "Product Activation Failed" in its title.
