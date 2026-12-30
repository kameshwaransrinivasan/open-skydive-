# Home drawing: Skydive vs SPIDY COMPUTER (30 Dec 2026)

Task: "draw a home". Skydive's run is the owner-typed live run L05b (14:43:20–14:45:11). SPIDY's runs are `tests/integration/paint-agent.test.ts` with Qwen3.5-2B on this laptop.
Raw data: `docs/rea/live/L05b-input-143637.csv`, `L05b-observer-143637.jsonl`, and `L05b-sequence.txt`, the reconstructed action list.
Pictures: Skydive `Documents\Skydive\Home.png`; SPIDY `test-results/paint-agent-2.png`.

## 1. The two pictures

| | Skydive (Home.png) | SPIDY, round 4 (paint-agent-2.png) |
|---|---|---|
| Parts | walls, roof, chimney, 2 windows with crossbars, door with knob, sun, tree (crown + trunk), ground line, path | walls, roof, door |
| Colour | 14 filled areas (sky, grass, walls, roof, windows, door, knob, chimney, sun, crown, trunk, path) | none: black outlines on white |
| Strokes | 23 drags, 1 of them undone (Ctrl+Z) | 3 drags |
| Saved | yes: `Documents\Skydive\Home.png`, typed in Save as | no |
| Time | ≈111 s | 6.6 s |

## 2. Exactly how Skydive did it (OBSERVED IN LIVE APPLICATION; clicks matched to Paint's controls by their rectangles)

| s | What happened | Evidence |
|---|---|---|
| 4.8–6.7 | Win key → Search → click the Paint result | 1 injected key, click (1103,407), foreground "Search" then "Untitled - Paint" |
| 8.3 | **Maximize** Paint | click (1283,75), the Maximize button of the restored window |
| 9.0–12.1 | **Canvas set to 900×450**: Ctrl+E, width field + 5 keys, height field + 3 keys, OK | clicks (786,744), (992,743), (834,827); Home.png is 900×450 |
| 14.5–15.6 | **Zoom in** ×6 until the canvas fills the screen (160 %) | 6 clicks on "Zoom in" (1898,1061); strokes map to canvas pixels with scale 1.6 from (240,248) |
| 27.5–30.2 | One drag with an unnamed control, then **Ctrl+Z**: a mistake, undone | the drag is not in the picture; 2 keys right after |
| 31.3–33.7 | Black outline: **Rectangle** (walls), **Triangle** (roof) | tool buttons (534,84) and (600,84) |
| 37–41 | **Colour by hex**: Edit colours → hex field → 9 keys (Ctrl+A + 6 digits + Enter, INFERRED) → OK; then **Fill** inside the walls | (1054,107) "Edit colours", (1069,313), (797,834); Fill (304,84) |
| 42–45 | the same for the roof | |
| 46.6–47.2 | Black, Rectangle: 2 windows and the door, **3 drags in 0.3 s** | 150 ms apart |
| 48–55 | hex colour + Fill: windows, door | |
| 58–66 | Line tool: 4 window bars and 3 chimney lines; a brush correction; chimney fill | |
| 69–90 | knob (Oval), ground lines, grass fill, path lines, path fill, sky fill, sun (Oval) and its fill, knob fill | |
| 96–102 | tree crown (Oval) + fill; trunk (Brushes, 2 lines) + fill | |
| 103.8–116 | **Save**: 70 keys in 6.4 s (INFERRED Ctrl+S, then the full file path typed), Save as clicks, more keys; title becomes "Home.png - Paint" | foreground "Save as" |

Pattern: outline a few shapes in black, fill them, and repeat. Each model reply carried a batch of about 2–6 actions, 150–200 ms apart, with 1–4 s of thinking between batches.

## 3. Skydive's mouse and keyboard, exactly

| | Skydive | Source |
|---|---|---|
| Drag command | "hold the mouse button, send one timed move to the destination such as `move X,Y …`, then release. Skydive interpolates the path. Use waypoints for curved drags." | **CONFIRMED BY REA**: file strings of Skydive.exe at offsets 11695984–11696899 (evidence `ev_f5b1659f…`) |
| Move timing | presets *deliberate / balanced / fast*. "Ordinary moves … use logarithmic timing calibrated to those rates at 600 points. Fast moves immediately." A given SPEED means distance ÷ speed. | **CONFIRMED BY REA** (same evidence); the numeric rates are filled in at run time, so they are not in the strings |
| Measured glide | 40 ms at 100 px, 108 ms at 600 px, 152 ms at 1,500 px; fit 53·ln(1+d/90), rmse 8 ms (20 glides) | OBSERVED (L05b) |
| Measured drag | ≈4.8 px/ms whatever the length (15 px → 11 ms, 677 px → 139 ms), 1–5 recorded points | OBSERVED |
| Click | press held 33–36 ms; release carries the position; move → press 33 ms (p90 53) | OBSERVED |
| Typing | a whole text in one SendInput call (one tag), ≈20 ms per key; hex colours and the file path typed, never pasted | OBSERVED (L04, L05b) |
| Shortcuts | Win (Search), Ctrl+E (image properties), Ctrl+Z (undo), Ctrl+S (save) | OBSERVED (key counts and windows; key codes are not recorded, by design) |
| Button safety | press confirmed and release polled every 2 ms (GetAsyncKeyState); 0.5 s hook acknowledgement | CONFIRMED BY REA (Stage 1, D-04…D-08) |

## 4. SPIDY compared, and what was changed (round 5)

| Point | SPIDY before | Changed now | Status |
|---|---|---|---|
| Glide timing | linear, (60 + 0.42·d) ms, up to 650 ms | Skydive's logarithmic curve, 53·ln(1+d/90) ms ÷ the Mouse speed setting | **CONFIRMED BY TEST** 30 Dec evening: desktop + safety + stop 32/32, twice |
| Drag | glide, then 80 ms wait, 6 px nudge, 40 ms, glide at 0.6× speed, 90 ms | press, one timed straight move at 4.8 px/ms (× speed), release with position: Skydive's method | **CONFIRMED BY TEST** (desktop suite 32/32; Paint e2e 2/2) |
| Click | held 28 ms, pressed 25 ms after arrival | 34 ms and 33 ms, as measured | **CONFIRMED BY TEST** (desktop suite 32/32) |
| Drawing content | walls, roof, door | **the full scene** (`src/main/agent/drawing.ts`): walls, roof, 2 windows with bars, door + knob, chimney, ground, path, sun, tree; 21 strokes + 14 fills with Paint's named palette (one click per colour; Skydive used the hex dialog) | **CONFIRMED BY TEST**: Paint e2e, all 21 strokes + 14 fills, 25% of the canvas coloured, in 85.6 s and then 59.2 s (`test-results/paint-agent-2.png`) |
| Steps per turn | at most 6 actions, then a new look and plan | a checked resolver plan may run 16 actions; the scene continues across turns from the ledger (`drag:` / `point:` keys) and is never redrawn | unit-tested: 3 turns, rules hold |
| Paint's selection traps | handled for 3 strokes | for the whole scene: no stroke starts inside the shape just drawn; colours are clicked only when no shape is selected | unit-tested |
| Canvas size / zoom | not needed | not done on purpose: SPIDY aims at percent points of the canvas, so any size or zoom works | by design |
| Save | not done | still only on the person's word ("save it" → Ctrl+S); typing a file path the person did not give would be an unrequested action | by design |
| Undo after a mistake | none | none yet; the plan avoids the mistakes Skydive made (and SPIDY's own first-run walls/door slip) | open |
| Browser launch (GB-13) | "Open Chrome" failed: no Start-menu entry | the helper adds Chrome, Edge, Firefox and Brave from App Paths; the path is looked up again at launch, must be in Program Files or LocalAppData, and is started with no arguments. Helper check: the list now holds "Google Chrome" and "Microsoft Edge" | **CONFIRMED BY TEST**: qwen-agent test 6 passed (Chrome opened, "Python documentation - Google Search" in its title) |

Measured (CONFIRMED BY TEST, 30 Dec evening): the coloured house took **85.6 s**, then **59.2 s** in the second run, against Skydive's ≈111 s. The earlier estimate of 30–40 s was too low; each step waits to see whether the screen changed.

## 5. Blocked earlier (solved by the restart)

Since about 16:00 every new Windows PowerShell process freezes at start-up. That includes ASUS Armoury Crate's own background jobs, a new one every 30 s. They stop after loading the CLR, inside Windows' trust and app-state checks (`wldp`, `pwrshsip`, `AppxSip`, `Windows.StateRepositoryPS`). Memory is fine (2.4 GB free), and the related services all report RUNNING. The real-input suites and the Paint and Qwen end-to-end tests start PowerShell (idle check, UI Automation read-backs), so they cannot run until this clears. No result in §4 marked NOT RE-RUN or NOT RUN is claimed.

## 6. Live run after the restart (30 Dec evening): what failed first and what was fixed

The first coloured-house run did **not** work. Each fault below was found from the run's ledger and fixed; the final run passed. All of this is CONFIRMED BY TEST.

| What happened in the run | Cause | Fix |
|---|---|---|
| Only the outline house was drawn (no colours) | Paint lists ~160 controls; the colour swatches were past the cut-off of the list given to the model, so the scene found no colours and fell back to the outline | the checked drawing plan may use any control that is on screen, not only the listed ones (`resolve.ts`) |
| Steps failed with "That control is from an older view of the screen" | the helper kept the ids of only the last 8 looks; a 16-step plan outlived them | 24 looks are kept (`Helper.cs`); a canvas point falls back to the observed rectangle (canvases do not move) |
| The second Fill click of a plan was dropped | the rule that drops a repeated click in a *model* reply was applied to the checked plan | checked plan lines are parsed one by one (`choose.ts`) |
| "Click Black" skipped as "tried twice with no visible effect" | picking a colour barely changes the screen | the repeat guard does not apply to a checked plan; its strokes are kept from repeating by the ledger instead |
| The rectangle and the strokes read "nothing visibly changed" | the whole-screen signature is 96×54 cells for 1920×1080; a thin line does not move it | before and after each stroke, the canvas alone is sampled (`peekArea`, 96×54 cells over the canvas) |
| The house was declared finished after 18 of 21 strokes | finish only needed every stroke done so far | a scene finishes only when every stroke and fill of it is done |

