# Window understanding: Skydive vs SPIDY COMPUTER (30 Dec 2026)

This is the same method as the mouse, keyboard and home-drawing rounds. First, Skydive's own binary is read without running or changing it. Then the result is compared with SPIDY, and SPIDY is changed where it falls short. Every change is tested with real input.

Sources and how sure each one is:
- **CONFIRMED BY REA**: the import table of `Skydive.exe` (sha256 ece36075…, package OpenAI.Codex 26.1218.14179.0), from `inspect_pe_imports`, evidence `ev_900f00eb4b10…`. Also the input-grammar strings, from `inspect_file_strings`, evidence `ev_d27f04535e02…`.
- **Shipped strings (read-only scan)**: a Python read-only scan of the same file for window, focus, display and capture text, plus a byte search for the GUIDs of UI Automation, MSAA and the capture APIs. That the strings are present is a fact. What each one means for behaviour is **INFERRED** from its wording.
- Nothing was run inside Skydive, and nothing was changed or captured from it.

## 1. How Skydive understands windows

| What | Evidence | Meaning |
|---|---|---|
| **It sees the screen, not a control tree.** It has no import of UIAutomationCore or oleacc. The CUIAutomation, CUIAutomation8, IUIAutomation and IAccessible GUIDs occur 0 times in the file, and the names "UIAutomation" and "AccessibleObject" occur 0 times. | REA imports plus a byte search | Skydive does not read Windows UI Automation or MSAA. It works from pictures: "Skydive sends a live view of your screen", "Use this picture to decide what to do next". |
| **Capture**: "GraphicsCapture" ×39, `CreateForMonitor`, `CreateForWindow`, `DuplicateOutput`; "Save the cursor-free desktop", "Read desktop pointer shape"; MAGNIFICATION `MagShowSystemCursor` | strings and REA imports | Windows.Graphics.Capture of a display. The cursor is left out of the picture and drawn separately. |
| **Several displays**: "Skydive shares the display under your pointer. It also sends thumbnails of the others and can switch to a full view of any display." | strings | One full display plus small thumbnails of the others |
| **Window and focus state** (USER32): `GetForegroundWindow`, `WindowFromPoint`, `ChildWindowFromPointEx`, `GetAncestor`, `GetGUIThreadInfo`, `GetFocus`, `GetCapture`, `IsIconic`, `IsZoomed`, `IsWindowVisible`, `EnumWindows`, `GetTopWindow`, `GetWindowThreadProcessId`, `SetWinEventHook`; dwmapi `DwmGetWindowAttribute` | REA imports | The front window, what is under the pointer, the focused control, mouse capture, window state, z-order, cloaked windows (virtual desktops) |
| **Guards**: "The foreground window changed." · "Focus changed. Wait for a new picture before sending input." · "Keyboard focus changed during text entry." · "The focused control changed." · "Windows changed the pointer recipient." · "Another window has mouse capture." · "Skydive cannot control its own window." · "An elevated window blocked input." · "Place the pointer over a window before scrolling." | strings | Each input is checked against the window and the control it is meant for |
| **Lock screen, UAC, sleep**: "Input desktop unavailable" · "Windows desktop temporarily unavailable" / "Waiting for the desktop to return." · "…t monitor session locks", "…t monitor sleep"; imports `GetThreadDesktop`, `GetUserObjectInformationW`, `WTSRegisterSessionNotification`, `RegisterSuspendResumeNotification` | strings and REA imports | Nothing is sent while Windows shows the lock screen or a secure prompt, or while the PC sleeps; it waits for the normal desktop to return |
| **Display layout**: "The selected local display changed. Check the display layout before resuming." · "The selected display changed."; imports `QueryDisplayConfig`, `EnumDisplayMonitors`, `GetDpiForMonitor` | strings and REA imports | It stops acting when the monitor geometry changes |
| **Protected windows**: imports `GetWindowDisplayAffinity` / `SetWindowDisplayAffinity`; "Could not exclude this drawing from capture." | REA imports | It knows which windows hide themselves from capture, and hides its own drawings |
| **Its own UI**: "Skydive controls are outside this picture." · "Skydive cannot control its own window." | strings | Its own controls are kept out of the way of the work |
| **Virtual desktops**: "This Windows desktop may have multiple virtual desktops." | strings | The model is told that other desktops exist |

## 2. SPIDY compared, and what was changed

| Point | Skydive | SPIDY before | Changed now | Status |
|---|---|---|---|---|
| What the model gets | the picture only | the picture, **plus** the UI Automation control list, window titles, dialogs and lifecycle events | kept. For a 2B model, named controls are more reliable than coordinates read off a picture. This is a deliberate difference. | by design |
| Front window before input; window under the point after arriving | yes | yes (GB-01b `ButtonAt`, `RequirePoint`, `NotHigher`) | — | already CONFIRMED BY TEST |
| Typing stops if another window comes to the front | yes | yes | — | already CONFIRMED BY TEST |
| **The focused control changes while typing** | "Keyboard focus changed during text entry" | not checked (window only) | **W2**: `GetGUIThreadInfo` focus is checked before every character. A move to another field stops typing, and nothing spills into the new field. In the first 3 characters a change only moves the baseline, because Excel opens its cell editor on the first key. | **CONFIRMED BY TEST**: fixture auto-advance ("hop" moves the cursor to Notes; Notes stays clean); Excel typing still passes |
| **Lock screen / UAC prompt** | "Input desktop unavailable" | input could be attempted; it then failed as "input_blocked" | **W1**: before every input the helper reads the input desktop (`OpenInputDesktop` + `UOI_NAME`). If it is not "Default", nothing is sent (`desktop_unavailable`); a release always goes. The task pauses and goes on when the desktop is "Default" again, then looks at the screen again. | **CONFIRMED BY TEST**: helper with a simulated "Winlogon" desktop refuses the click and the key, and still releases; unit test: pause, then resume. Real lock screen: NOT TESTED (needs you, one step) |
| **Session lock / sleep** | monitored | not handled | **W3**: Electron `powerMonitor` `lock-screen`/`suspend` pause a running task; `unlock-screen`/`resume`, plus a normal input desktop, continue it. Stop still ends it at once. | unit-tested; real lock and sleep NOT TESTED |
| **Display layout change** | stops, asks to check | overlays relaid only | **W4**: a change of bounds, scale or rotation, or a display added or removed, pauses the task for 2 s and makes it look again (no stale coordinates are used) | built; real change NOT TESTED |
| **Windows hidden from capture** | `GetWindowDisplayAffinity` | not known (the picture is just black) | **W5**: every window reports `captureHidden`. When the active window hides itself, the model is told to use its control list instead of the picture. | **CONFIRMED BY TEST** (field present, false for the fixture); prompt unit test |
| **Its own UI in the way** | "Skydive controls are outside this picture" | a step under SPIDY's panel was refused (correct), but the plan then stalled ("the same plan repeated three times") | **W6**: on such a refusal the panel moves to the other side and the step is retried, at most 3 times a task | **CONFIRMED BY TEST**: in the Paint house run the panel covered a fill point, moved aside, and the house finished |
| Polite reworded "open" ("could you bring up the Notepad app?") | — | left to the model, which once wrote a broken `focus` line | a known app asked for politely, after other words, opens it | unit-tested; qwen test 1b passed |
| Cloaked windows (other virtual desktops) | DWM cloaked check | already filtered (`DWMWA_CLOAKED`) | — | already in place |
| Mouse capture held by another window | "Another window has mouse capture" | not checked | **not adopted**: an open menu holds capture while you click its items, and Skydive's own handling of menus cannot be seen from strings | open; INFERRED risk |
| Thumbnails of other displays | yes | SPIDY sends the titles of other windows instead | not adopted: images cost about 1,150 tokens each in a 4,096-token context | by design |

## 3. Results (CONFIRMED BY TEST, 30 Dec evening)

- Real mouse and keyboard, desktop + safety + stop (elevated): **35/35**, including W1, W2 and W5, run twice.
- qwen-agent **6/6**; supported apps **10/10** (Excel included, after the W2 baseline fix); Paint e2e **2/2** (coloured house 58.3 s, with the panel stepping aside once).
- The planner benchmark: **32/32 cases, 95/96 runs**. The wrong run is the same "YouTube open pannu" model "option 0" variation as before.
- Unit **498 passed**, 1 skipped; tsc 0.

The first end-to-end run after the W changes failed 3 suites: Excel (the W2 check stopped typing at the first character), Paint (SPIDY's panel covered a fill point) and qwen test 1b (a model slip). All three were fixed and the suites re-run, as listed above.

## 4. Still needs you (one step at a time, later)

- Lock the PC (Win+L) while SPIDY is working, then unlock: the task should pause and then carry on.
- Change the display scale or unplug a monitor during a task.
