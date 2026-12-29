# Screen-change detection (SCR-02, Phase 3): final report

Date: 29 Dec 2026. Branch: `spidy-final-gap-closure`. Model: Qwen3.5-2B (`qwen3.5:2b-q4_K_M`) on the local Ollama, the only model.

This is timestamped screenshots sent to a local model. It is not native video.

Status: **8/8 in three consecutive complete runs** on unchanged code, through the running agent, on the real screen, with the real Qwen. Not marked VERIFIED: the owner verifies.

## The role split (what changed and why)

Earlier runs asked Qwen to work out facts that Windows already knows:
- it had to find a 9-px list line in two frames to tell a scroll;
- it had to read which overlapping window was on top to tell an app switch.

Qwen failed both (5/8 in the last run of the previous round). The owner's Phase 3 design moves each job to whoever can do it reliably.

| Who | What it establishes | How |
|---|---|---|
| **Windows / UI Automation** (measured, deterministic) | App in front: hwnd, pid, exe, class | foreground window, `windows` list |
| | Move, resize | window bounds |
| | Scroll and its direction | anchor element positions; the frame difference |
| | Tab switch | the selected `TabItem` and its index (a page retitling its own tab is a title change, not a tab switch) |
| | Navigation | address bar value |
| | Title change | window title |
| | Dialog | `#32770` or an owned window |
| | Menu | a `#32768` popup or a XAML popup window (helper `menus`), and its `MenuItem` names |
| **Qwen** (interpretation) | What the new screen shows | It is **told** the measured fact. It **reads** the region where the change happened, cut from the current frame and enlarged. It answers with one text it can read and a short summary (a dialog: its message and buttons; a menu: its items). |
| | A window move | It locates the window in the earlier and the current frame (compare.ts, unchanged; it passes reliably). |

### How Qwen's reading is checked

Qwen's reading is checked against something real:
- **What counts as real.** The text it names must be a name UI Automation reports in that region now.
- **What does not count.** Window furniture (caption buttons, scroll-bar parts, the system menu) and, in a browser, the tab strip and toolbar. The reading must also not repeat a title, tab name or address the question gave it.
- **For a menu,** at least half of the items it reads must be real menu items. The question tells it only that "a menu opened in window X", never the item names.
- **One retry.** A reading that fails gets ONE corrective request. That request does not reveal the real names.
- **When it fails again,** the planner is told: "Your reading of the screen now did not give a reliable answer about this change; rely on the measured facts above." The measurement is never presented as Qwen's answer.

### What the planner receives

The facts and Qwen's part are kept apart:

```
Screen change measured on this computer by Windows (tab switch): selected tab changed from "SPIDY page A" to "SPIDY page C"; window "SPIDY page C - Google Chrome" (process 27684); earlier frame #1 at t-4.3s, current frame #2 at t-2.3s.
Your reading of the screen now: the screen now shows "A grocery list showing Basmati rice."; readable there: "Basmati rice five kilograms."; UI Automation reports that text there.
```

- When no new ring frame was kept between the two pictures, the frame numbers are left out and only the ages are given.
- A move keeps the compare line ("Your comparison of the earlier frame … agrees with the move measured on this computer."), now preceded by the same measured line.
- Minimize/restore and content updates keep the earlier two-frame questions. They are not among the eight categories.

## Live acceptance: three consecutive complete runs

**Test:** `tests/integration/scr02-changes.test.ts`, gate `SPIDY_CHANGES=1`.

**Runner:** `scratchpad/agentX/run3.sh`. It holds the desktop and qwen locks for each run and redoes a run interrupted by physical input; there were none.

**How each case runs:**
- It starts an agent task and changes the screen the way a person would, while the first plan is being asked for.
- Then it steers once, and reads `agent.changeLog()` / `agent.comparisons` and the planning request really forwarded to Ollama.
- The agent's own input is refused (read-only test).

**Setup:**
- The browser is Chrome in a throw-away profile, with local `file://` pages; nothing is loaded from the network.
- Network: in every run the only destination was `127.0.0.1:11434`.

**Each scenario passes only when all of these hold:**
- **(a) fact:** the measured event type and detail match what the test did. Example: app in front changed from "SPIDY test window" to "Character Map", hwnd equal. Others: moved by (300, 140) ±12 px; resized by more than 200×120 px; tab "SPIDY page A" → "SPIDY page C"; address …page-a.html → …page-b.html; title "SPIDY page A - Google Chrome" → "SPIDY page A updated - Google Chrome"; dialog "SPIDY test dialog" appeared; a menu opened.
- **(b) told:** the forwarded planning request contains the measured line, with the window identity and both frames' ages, and every line of the event's told text. Also: earlier frame before current, and current no later than the request.
- **(c) Qwen:**
  - For the reading types, the test re-reads UI Automation of that window independently (and the helper's `menus` for a menu). The text Qwen named must be there, and must not be a told title.
  - For the move, Qwen's own located boxes must agree with the measured direction.

Category 8 needs both the dialog and the menu scenario to pass.

| # | Category | How the change was made | Run 1 | Run 2 | Run 3 | What Qwen read / answered (runs 1, 2, 3) |
|---|---|---|---|---|---|---|
| 1 | App switch | Character Map brought in front of the fixture | PASS | PASS | PASS | "Characters to copy", "Characters to copy :", "Characters to copy" |
| 2 | Scroll | one wheel notch down over the Items list | PASS | PASS | PASS | "Item 4" ×3 |
| 3 | Move | SetWindowPos by (+300, +140) | PASS | PASS | PASS | located boxes moved right and down, e.g. [70,61,348,802] → [227,209,506,646] |
| 4 | Resize | SetWindowPos 560×470 → 820×640 | PASS | PASS | PASS | "Item 4" ×3 |
| 5 | Browser tab switch | Ctrl+2 to the second tab (page C) | PASS | PASS | PASS | "Basmati rice five kilograms." ×3 |
| 6 | Page navigation | Ctrl+L, page-B address, Enter | PASS | PASS | PASS | "Train timetable" ×3 |
| 7 | Title change | a key press makes the page set `document.title` | PASS | PASS | PASS | "Show forecast", "Show forecast", "Weather report for Chennai" |
| 8 | Dialog + menu | a real MessageBox; a right-click context menu in Notes | PASS + PASS | PASS + PASS | PASS + PASS | "This is a test message from SPIDY."; menu "Undo, Cut, Copy, Paste" |
| | **Total** | | **8/8** | **8/8** | **8/8** | |

**Timing:**
- Every reading agreed on the first request; no correction was needed.
- Reading time per change: 0.76–1.9 s, one request.
- A move's comparison took about 4.5 s (6 requests).

**Results files:**
- `test-results/scr02-changes-run1.json`, `-run2.json` and `-run3.json` (28 Dec 19:35, 19:37 and 19:39 UTC).
- Runner log: `scratchpad/agentX/run3.status`.
- The SHA-1 of the pipeline files (changes.ts, frame-pad.ts, compare.ts, video.ts, orchestrator.ts, the test) was recorded during the sequence and checked equal after it.

## SCR-02 live (`scr02-live.test.ts`), one run after the sequence

The Lead does the frozen three-run SCR-02 check. This was one run.

- **First attempt:** point 5 failed (0/10 counted) although every comparison was correct.
  - The cause: the test cut each recorded planning lead at 600 characters.
  - The new measured line (window identity, frame ages) pushed the move's "Your comparison…" line past the cut, so the test caught a later turn.
  - The fix: the recorded lead is no longer cut. The assertions are unchanged.
- **Second attempt:** timed out in points 1–4 (600 s). The later points then failed because the fixture window had closed.
  - Free RAM was 449 MB, and Ollama had no model loaded afterwards. Not explained further. No physical takeover was reported.
- **Third attempt:** passed. 4 passed, 1 skipped (the parameter benchmark). Point 5: 10/10 moves correct, all on the first try, median 4.3 s.
  - Result file: `test-results/scr02-live-agentX.json`, 28 Dec 20:00 UTC.

## Root causes found and fixed this round (trial runs, kept in scratchpad/agentX/try1–3)

| Trial | Result | Root cause | Fix |
|---|---|---|---|
| diagnostic (no model) | all 8 types detected | Chrome adds its hover-card text to a tab's UIA name ("SPIDY page A - Memory usage - 18.3 MB") | `lookState` strips it (`tabName`) |
| | | The navigation detail cut addresses from the right, so both read "C:/Users/…/spidy-changes-4…" | Addresses keep their end (`tail`): "…/page-b.html" |
| | | The "real names" included window furniture and browser chrome ("Close", "Reload", "New Tab"). Reading those would have passed without reading the page. | Furniture filter; in a browser only the page (the Document, or below the address bar) counts, and is the region read |
| try1 | 1/8 | The test counted the new reading requests as *planning* requests. It then stopped the task when that request ended, which aborted the slower readings before their events were recorded. | The test classifies "You read part of a Windows screen" requests as model questions |
| | | The (b) check compared a redacted lead with an unredacted told line | It compares redacted with redacted |
| | | Resize was asked as a two-frame locate; Qwen mislocated the earlier frame | Resize is now a reading type: Windows gives the bounds, and Qwen reads the resized window |
| try2 | 5/8 | The fixture window is `TopMost` (`native/Fixture.cs`). It covered Chrome and half of Character Map, so Qwen correctly read "Item 4" from the fixture. | The test parks the fixture during the browser cases and places Character Map clear of it |
| | | App switch: Qwen read the title bar ("Character Map"), which the question had told it, so it was rightly rejected | Window readings are cropped to the box around the window's named controls (`namesBox`), so the title bar is no longer in the picture |
| try3 | 8/8 | | The code was frozen, then the three-run sequence was started |

## Honest limits

- **What the check proves.** Qwen reads real text in the right place on the *current* screen. For scroll and resize, the text it chose ("Item 4") was also visible before the change. So these runs show it reads the window now, not that it noticed what moved. That the content scrolled, and which way, is Windows' measurement; Qwen does not establish it.
- **Text-less windows.** The reading check needs UI Automation names in the region. A window with no accessible text (a canvas, a game, a remote desktop) gets no reading question. It falls back to the earlier two-frame questions (`mode: 'compare'`).
- **Same setup every run.** The live scenarios are the same fixture, Character Map, Chrome and local pages each time. Other apps were covered by the supported-applications suite, not by this one.
- **Facts Windows does not give.** Qwen is told facts measured by Windows. If Windows' measurement is wrong, the planner gets a wrong fact, labelled as measured. Qwen's reading would usually still be checked against the real names.
- **Privacy.** The results files redact quoted strings other than the test fixture's.
- **Crops on disk.** The crops saved with `SPIDY_CHANGES_SAVE_READS` are pictures of the test windows only, kept in the scratchpad. They are not committed.

## Unit tests

- `tests/unit/changes.test.ts` (36 tests):
  - tab-index logic (a retitled tab is a title change);
  - the region, real names and told strings of an event;
  - Chrome hover-card names; address tails;
  - `namesReal`: real name, told string, invented text;
  - `judgeReading` for window, dialog and menu;
  - `interpretChange` in reading mode: the current frame is cropped and enlarged to PNG, the fact is told, the names are not revealed, and there is one correction;
  - `cropFrame`.
- `tests/unit/orchestrator.test.ts`: the SCR-02 change cases now check the measured line (identity, frame ages), the reading line, and the unreliable line on a double miss.
- Whole unit suite: 30 files, 473 passed, 1 skipped. `tsc --noEmit` is clean.

## Files

- `src/main/agent/changes.ts`:
  - `LookState`: `names`, `namesBox`, `page`, `tabIndex`, `menuRect`, `menuAll`;
  - `withReading` (region, reals, exclude);
  - `READ_TYPES`, `READ_PROBE`, `namesReal`, `judgeReading`;
  - the reading branch of `interpretChange` (`readChange`);
  - the tab-switch rule; the tab-name and address fixes.
- `src/main/agent/frame-pad.ts`: `cropFrame` (crop, bilinear enlargement to PNG).
- `src/main/agent/orchestrator.ts` (shared):
  - `ChangeEvent.answers` is now `FrameAnswer[]`, plus `mode`, `asked` and `read`;
  - the measured line (window identity, frame numbers and ages) for `interpret()` and `compare()`;
  - the reading line.
- `tests/integration/scr02-changes.test.ts`: the eight categories, the (a)/(b)/(c) checks, the Chrome setup, the diagnostic mode (`SPIDY_CHANGES_DIAG=1`), and the read crops (`SPIDY_CHANGES_SAVE_READS`).
- `tests/unit/changes.test.ts`, `tests/unit/orchestrator.test.ts`.
- `tests/integration/scr02-live.test.ts`: the recorded planning lead is no longer cut at 600 characters (2 lines).
