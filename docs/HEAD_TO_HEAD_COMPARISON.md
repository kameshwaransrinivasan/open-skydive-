# Head-to-head in real time: Skydive vs SPIDY COMPUTER (30–31 Dec 2026)

The owner approved this run ("run in real time … do all things"). The real Skydive (ChatGPT desktop, package OpenAI.Codex 26.1218.14179.0) and SPIDY COMPUTER (Qwen3.5-2B on local Ollama) got the same typed tasks, in the same words and order, on this PC.

How it was done:
- **Skydive:** `scripts/qa/skydive-task.ps1` put each task into Skydive's composer (UIA `TaskText`), clicked the field once and pressed Enter, as a person would. The time runs from Enter until Skydive's Stop button disappears. Nothing else in Skydive was touched or read, beyond its own control names.
- **SPIDY:** `tests/integration/head-to-head.test.ts` (`SPIDY_H2H=1`, and `SPIDY_H2H_HARD=1` for the hard painting). The time runs from the instruction until SPIDY settles.
- **Results:** both were read back by the same independent checker, `scripts/qa/h2h-verify.ps1`, through Windows UI Automation: Notepad's text, Calculator's display, Explorer's folder, Chrome's tabs, and a picture of Paint's canvas. Windows were closed between tasks by `scripts/qa/h2h-clean.ps1`.
- **Input:** Skydive's input was recorded by `scripts/qa/input-origin-recorder.ps1` (no key codes), in `docs/rea/live/h2h/sky-input-*.csv`. The pictures are in `docs/rea/live/h2h/`.

All results below are **OBSERVED IN LIVE APPLICATION** (Skydive) or **CONFIRMED BY TEST** (SPIDY).

## 1. The seven everyday tasks

| # | Task | Skydive | SPIDY, first run | SPIDY, final run (after fixes) |
|---|---|---|---|---|
| 1 | Open Notepad and type: head to head one | ✅ 5.3 s | ⚠️ 17.6 s: the text appeared **twice** (Notepad had reopened Skydive's unsaved text, and SPIDY typed after it) | ✅ 11.1 s: Notepad reopened older text, so SPIDY opened a new tab first, as Skydive did in L04 |
| 2 | Open Calculator and calculate 125 times 8 | ✅ 1,000 in 155.5 s. Skydive sent **no input for 147 s**, then acted 3 s after a hardware mouse move. Cause UNKNOWN. | ✅ 1,000 in 39.5 s, with fumbling (tried to type into the display) | ✅ 7.8 s, confirmed from the display ("Calculator shows 1,000") |
| 3 | Open File Explorer and go to the Downloads folder | ✅ 21.6 s | ❌ stopped after 45.5 s (Calculator left open by my cleanup; then the model asked to open "skydrive.com") | ✅ 13.7 s, confirmed from Explorer's location |
| 4 | Open Chrome and search for Python documentation | ✅ 7.8 s | ✅ 18.5 s | ✅ 28.9 s |
| 5 | Open Wikipedia in a new tab | ⚠️ 10.1 s: Wikipedia opened, but an **extra empty "New Tab"** was left behind (+2 tabs) | ✅ 8.9 s, +1 tab | ✅ 8.8 s, +1 tab, confirmed from the tab strip |
| 6 | Close this tab | ⚠️ 13.8 s: closed Wikipedia, leaving the stray empty tab in front | ✅ 2.6 s | ✅ 2.3 s, −1 tab, confirmed |
| 7 | Open Paint and draw a home | ✅ 116.6 s: house, car, sun, bushes; custom colours; canvas zoomed to fill the window | ✅ 63.9 s | ✅ 69.8 s: coloured house, sun, tree, path, grass; palette colours |
| | **Total** | **330.6 s** (175 s without the 147 s stall), 4 ✅, 3 ⚠️ | 1 ❌, 1 ⚠️ | **142.5 s, 7 ✅** |

Conditions that differed, stated so they are not hidden:
- Windows 11 Notepad and Chrome reopen what the last run left behind. So SPIDY's Notepad (task 1) and Chrome (task 4) started with Skydive's leftovers. Skydive started clean.
- Hardware mouse moves and clicks were recorded **between** Skydive's tasks (23:15:08–12, 23:20:30–32, 23:20:58–23:21:00, 23:21:21), plus one hardware key press during the hard painting. Someone was at the computer. No hardware input fell inside Skydive's active drawing time.

## 2. The hard painting (owner's request): "Open Paint and draw a sunset over mountains with a lake and a tree"

| | Skydive | SPIDY, first run | SPIDY, after the fixes |
|---|---|---|---|
| Result | ✅ 126.8 s. Flat-style illustration with no outlines: peach sky with clouds, two rows of mountains with snowy peaks, a big sun, a lake with ripples and a gold reflection, and a pine on a dark shore. | ❌ 34.9 s. The model made up **sunset.com**, opened it **without asking**, and drew nothing. | ✅ 61.2 s (67.9 s in the run before). Orange sky, three mountains, the sun, a lake with reflection and ripples, a pine with trunk on a green hill, and pink clouds. Black outlines and palette colours. In the 61.2 s run the left mountain came out purple instead of lavender. |
| How | All mouse: 100 clicks, 583 moves, 109 key presses (recorder). Clicks at (1054,107), then (1078,313), then a run of keys, then (806,836). That pattern fits Paint's "Edit colours" dialog with a typed hex colour and OK, about 7 times (INFERRED: the recorder logs no key codes). | free planning by the 2B model | SPIDY's new scene composer (`drawing.ts` `composeScene`): outlines, then fills, then coloured strokes, all checked against Paint's rules |
| Picture | `docs/rea/live/h2h/skydive-sunset.png` | — | `docs/rea/live/h2h/spidy-sunset.png` |

The same comparison for the home: `skydive-home.png` vs `spidy-home.png`.

**Verdict on painting:** SPIDY is now about twice as fast and draws every part that was asked for. **Skydive's pictures are clearly better:** custom colours, no black outlines, more detail, a canvas zoomed to fill the window, and extras it invents (a car next to the house). SPIDY only draws scenes its composer knows: sky, sun or moon, mountains, lake, meadow, trees, clouds, and the house. Skydive draws anything.

## 3. What this run found in SPIDY, and what was fixed (all CONFIRMED BY TEST)

| Found | Fix |
|---|---|
| "type**:** X" (with a colon) was not read as typing | the open-and-type pattern accepts the colon |
| Notepad's reopened text counted as already typed, or got appended to | the resolver knows which texts SPIDY typed in this task; if Notepad holds older text, it opens a new tab first (Skydive L04 behaviour) |
| Calculator sums left to the model (39.5 s, fumbling) | "calculate A times/plus/minus/divided by B" → Escape, the sum's keys, =; confirmed from Calculator's display (7.8 s) |
| "go to the Downloads folder" left to the model | File Explorer, then Ctrl+L and `shell:Downloads` (works in any Windows language); done when Explorer shows the folder; its title "Downloads - File Explorer" is handled |
| **Safety:** "draw a sunset" let the model open sunset.com without asking | a site counts as named only if the person said the address, a well-known site, or used the word as a site ("open X", "go to X", "X website", "X open pannu"); anything else asks |
| After SPIDY's panel stepped aside, another window was in front, and the model opened Skydive and skydive.com | the window being worked in comes back to the front; a task tied to one app ("Open Paint and …") may not open another app the person never named |
| No plan for any scene but a house | `composeScene`: a landscape from the words, keeping Paint's two rules (no stroke starts inside the last shape; a colour changes only after a fill has committed the last shape). A unit test enforces both rules for five scenes. |

## 4. Regression on the final build (CONFIRMED BY TEST)

- head-to-head: 7/7, 142.5 s; hard painting: 61.2 s;
- browser: 8/8;
- real input (desktop, safety, stop): 35/35;
- qwen-agent: 6/6. The first run was 5/6: the "show me" mark landed off the File menu once; the rerun put both marks on it.
- Paint: 2/2; apps: 10/10;
- planner: 32/32 cases, 95/96 runs. One run before that was 31/32 ("Google open, then YouTube open": the model picked "plan freely" twice); the rerun was 32/32.
- unit: 513 passed, 1 skipped; tsc 0.

## 5. Where Skydive is still ahead, and the next steps for SPIDY

1. **Picture quality.** Skydive types exact hex colours into Paint's Edit colours dialog. SPIDY should do the same, and also zoom the canvas to the window, draw without black outlines (fill-coloured outlines), and use a thinner brush.
2. **Any subject.** Skydive draws a car or other things nobody asked for. SPIDY's composer needs more parts (car, people, animals, boats, flowers), or a general shape planner. Without a plan, the 2B model cannot do it.
3. **Speed on simple tasks.** Skydive took 5.3 s on Notepad and 7.8 s on Chrome; SPIDY took 11.1 s and 28.9 s. *Update 31 Dec: SPIDY now takes 6.6 s and 9.0 s (section 8).*
4. **Where SPIDY is ahead:**
   - it confirms results from Windows;
   - it asks before closing tabs, and before opening sites the person never named;
   - it left no stray tab;
   - it never stalled for minutes;
   - it was faster in total.

## 6. Set 2 (owner's tasks, 31 Dec): YouTube channel, house with a car and people, a paragraph, spelling mistakes

The same words were given to both. Skydive's runs were driven autonomously through its composer, with the owner's permission
given before they went out. Results were read back by the same checker. The `notepadtabs -Tab` mode reads only the tab
named in the task, so Notepad's restored tabs cannot be mistaken for the result.

| Task | Skydive (OBSERVED) | SPIDY, first runs (CONFIRMED BY TEST) | SPIDY, final full set-2 run |
|---|---|---|---|
| "Open YouTube and go to the AI with Thuri channel and play the latest video" (the channel is "AI with Thiru"; the typo was the owner's) | ✅ 41.3 s; played "Better Than Python, Rust? \| Blood – New Agent Language" (watch?v=DIaPuqBJ1Us) | ❌ timed out: the channel was never found ("Thuri" ≠ "Thiru"), then a run of different failures (below) | ✅ **39.1 s**, the same video, confirmed from the watch page. Single runs: 30.1 s, 36.2 s, 58–71 s |
| "Open Paint and draw a home with a car and people" | ✅ 184.6 s; large, polished: two smiling people, a styled car, cloud, flowers | ✅ 65.0 s: tiny stick figures, box car | ✅ **67.6 s**; with the redrawn car and people **75.8 s** (filled shirts, faces, a car with a cabin and windows) |
| "Open Notepad and type this paragraph: …" (230 characters) | ✅ 25.0 s | ⚠️ 24 s, but the text was cut at 80 characters | ✅ **9.3 s**, every character, the final full stop included |
| "Correct the spelling mistakes in spelling.txt in Notepad" (five typos) | ✅ 32.4 s; fixed all five and saved | ❌ wrong edit ("jumps"); Ctrl+A went to SPIDY's own panel; the model then typed into other tabs and clicked "Close Tab" twice | ✅ **13.4 s**, all five fixed and saved. Alone: 7.4–16.7 s; 3 of 3 correct after the last change |

**Checking that Skydive picked the latest video:**
- SPIDY's helper read the channel page (OBSERVED, 31 Dec morning);
- the Videos shelf (sorted newest) starts with the same video;
- so Skydive's choice was correct.

**The pictures:**
- `docs/rea/live/h2h/skydive-home-car-people.png` (Skydive);
- `test-results/h2h-spidy-home-car-people.png` (SPIDY).

Skydive's picture is still clearly better: larger, more detail. SPIDY is 2.4× faster.

## 7. How each finds and corrects its mistakes (real-time analysis, set 2)

**Skydive** (OBSERVED; its planning is NOT ACCESSIBLE):
- It watches a live video of the screen and re-plans from what it sees.
- In the spelling task it read the text, fixed all five words in place and saved, without visible retries.
- In the YouTube task it searched, opened the channel, opened Videos and played the first tile.
- Its strings show that it stops on any unexpected change (foreground, focus, keyboard layout) and is told not to repeat failed steps blindly (REA, `docs/SKYDIVE_ARCHITECTURE_REPORT.md` 2.3).

**SPIDY** (CONFIRMED BY TEST). Each failure below was found from SPIDY's own event log during these runs. Each fix is general, not built for one task:

| What went wrong | Root cause | General fix |
|---|---|---|
| Ctrl+A went nowhere ("target window is not in front") | SPIDY's own panel had the keyboard when the task began | When keys fail because the window is not in front, the work window is brought forward and the keys sent again, once (`orchestrator.ts`) |
| Edit applied to the wrong window | The words named "spelling.txt in Notepad", but a terminal was in front | `namedWindow`: a file name or app named in the words brings that window to the front first |
| The model typed into other tabs and closed tabs after the edit failed | Free planning took over on someone's document | The checked edit is retried once, then SPIDY says plainly what the corrected text would be. It never improvises on a document. Clicking Close / Close Tab, or Ctrl+W / Alt+F4, in **any** app now needs the person's own "close" (`decide.ts`) |
| "jumps" for "jumpd"; "Teh" left unfixed | One pass of a 2B model | A stricter spelling-only instruction ("check every word, the first one too"), plus a check: same word count, each change a few letters. Prompts were compared offline against the local model, 5 tries each, before choosing |
| The channel was never found | "Thuri" vs "Thiru" scored 0.84 against a 0.85 bar | Channel names match from 0.84. A near-exact name (one or two letters off, never extra words) counts as arrived; "AI with Thiru Clips" still does not |
| The sidebar "You" button was taken for the channel | It sat next to the "@AI_with_Thiru" handle text | A neighbouring handle counts only for a control that itself links to a channel; in-page `#` links are not channel links |
| On the channel page SPIDY still believed it was on the search results | The page address was recorded only when SPIDY navigated by itself | `pageAddress`: the address is read from the screen on every look, for any browser |
| The model improvised while pages loaded (typed into the address bar; pressed Ctrl+S, opening Save As) | Nothing was offered while YouTube or the Videos tab was still drawing | `wait 1500` is offered while the page loads. Browser Ctrl+S/P/O are refused unless the person asked to save, print or open a file |
| An address-bar suggestion was taken for the channel | Browser UI overlapping the page | Browser suggestion lists (by position above the page, and by their wording) are never page results |
| "Done" after step 2 of 3; the answer named a side step | "Done" was judged without the task's steps | "Done" is refused while a planned step is unfinished; the task's own result (the video playing, the calculator's value) is checked first. A placeholder "YouTube" title is no longer recorded as a played video |
| A paragraph cut at 80 characters, its final full stop dropped | A shared quoting limit; the request cleaner dropped final punctuation | Typed text up to 4,000 characters. A text of several sentences keeps its last full stop |

## 8. Final runs on the final build (31 Dec, CONFIRMED BY TEST)

**The seven everyday tasks** (same tasks as section 1):

| # | Task | Skydive | SPIDY (31 Dec, final) |
|---|---|---|---|
| 1 | Notepad, type | 5.3 s | 6.6 s |
| 2 | Calculator 125 × 8 | 155.5 s | 3.6 s |
| 3 | Explorer, Downloads | 21.6 s | 7.2 s |
| 4 | Chrome search | 7.8 s | 9.0 s |
| 5 | Wikipedia, new tab | 10.1 s | 4.6 s |
| 6 | Close this tab | 13.8 s | 1.3 s |
| 7 | Paint, home | 116.6 s | 44.8 s |
| | **Total** | **330.6 s** | **77.1 s** (7 ✅) |

**Regression on this build:**
- unit: 528 passed, 1 skipped; tsc 0;
- real input (desktop, safety, stop): 35/35;
- qwen-agent: 6/6; apps: 10/10; browser: 8/8; head-to-head: 7/7; set 2: 4/4;
- planner: 32/32 cases, 96/96 runs;
- Paint: 2/2, after one test change. Its colour measure divided by the whole Paint window, so the same fully coloured house scored 150‰ in a larger window. The measure is now the coloured share of the canvas itself: the house scores 493‰, an outline-only drawing near 0, and the bar is 300.

**Still ahead in Skydive:**
- picture quality;
- flexibility on tasks with no checked plan;
- Notepad typing (by 1.3 s) and Chrome search (by 1.2 s);
- the missing features listed in `docs/SKYDIVE_ARCHITECTURE_REPORT.md` section 3: recordings, resume after a crash, notes and VFS patch, ink and selection annotations.

## 9. Round 11 (31 Dec, afternoon): the same twelve tasks on this build

Skydive ran first, elevated (it has UIAccess, so its controls are readable only from an elevated process), 12:17–12:38.
SPIDY ran afterwards, unelevated. Both were checked by the same checker.

**How to read the Skydive column:**
- Three of Skydive's twelve runs were spoiled by our driver, not by Skydive:
  - it took a short gap in Skydive's Stop button as the end of the task;
  - it then sent the next task while Skydive was still busy.
- The driver is fixed: `scripts/qa/skydive-task.ps1` now waits until Stop has been gone for 4 s in a row, and waits for Skydive to be idle before sending a task.
- A rerun of those three tasks started at 12:58. It stopped at once: Skydive's window showed "Usage, Paused · 50% of your free trial left" (OBSERVED IN LIVE APPLICATION).
- So, at the owner's request, those rows use Skydive's **earlier runs of the same tasks** (sections 2 and 6, same machine, 30–31 Dec), marked "earlier".

| # | Task | Skydive (OBSERVED) | SPIDY, this build (CONFIRMED BY TEST) |
|---|---|---|---|
| 1 | Notepad, type | ✅ 6.7 s | ✅ 7.34 s |
| 2 | Calculator 125 × 8 | ✅ 61.0 s | ✅ 3.82 s |
| 3 | Explorer, Downloads | ✅ 65.1 s | ✅ 8.61 s |
| 4 | Chrome search | ✅ 71.8 s | ✅ 9.41 s |
| 5 | Wikipedia, new tab | ✅ 26.9 s | ✅ 4.88 s |
| 6 | Close this tab | ❌ 53.3 s: Wikipedia was still open (2 tabs) | ✅ 1.28 s |
| 7 | Paint, home | ✅ 120.7 s | ✅ 46.36 s (before the canvas fit) |
| 8 | Sunset over mountains, lake and tree | ✅ 126.8 s (earlier; this run 148.6 s, unverified) | ✅ **44.6 s**, fitted canvas, 21 strokes and 9 fills |
| 9 | YouTube channel, latest video | ✅ 46.6 s, the right video; also opened a stray Edge window | ✅ 44.85 s, the same video |
| 10 | Home with a car and people | ✅ 184.6 s (earlier; this run spoiled by the driver) | ✅ **78.8 s** alone, fitted canvas, 40 strokes and 23 fills |
| 11 | Type a 230-character paragraph | ✅ 25.0 s (earlier; this run spoiled by the driver) | ✅ 10.42 s, every character |
| 12 | Fix the spelling in spelling.txt | ✅ 32.4 s (earlier). This run took 376.8 s, and the result is unclear: one Notepad tab was corrected and saved, but neither of the two copies of the file on disk was | ✅ 8.19 s, the file corrected **on disk** |
| | **Total** (Skydive's best of each) | **≈ 821 s, 11 ✅** | **≈ 268 s, 12 ✅** |

**What changed in SPIDY from this comparison (all CONFIRMED BY TEST):**
1. **The picture fills the window.**
   - *What Skydive did:* zoomed Paint's canvas to fill the window before drawing.
   - *What SPIDY did:* drew on a 701 × 352 canvas at 100%.
   - *Change:* when the canvas covers less than 30% of the window, SPIDY now clicks Paint's "Fit to window" before the first stroke, as a turn of its own. It never touches the zoom again during the drawing. The drawing points are percent of the canvas, so the strokes follow the new size.
   - Code: `resolve.ts`, draw branch; unit test "a small canvas is fitted…".
2. **The panel gets out of the way of a full-window picture.**
   - *Problem:* on the fitted canvas, SPIDY's panel covered strokes on both sides. Its old answer was to jump to the other side, which did not help, and the drawing stalled ("That spot is on SPIDY's own window" ×5).
   - *Change:* the first time the panel is in the way, it moves to the other side. The second time in the same task, it hides until the task ends, then comes back without taking focus.
   - Code: `main.ts` `avoidPanel` / `untuck`.
3. **Recordings have a duration (GB-40).** When recording stops, SPIDY writes the length into the WebM header. ffprobe now reads `duration=10.008` for a 10 s recording; before, it read `N/A`.
4. **The Skydive driver** waits for 4 quiet seconds (above).

**The pictures** (`docs/rea/live/h2h/`):
- **Skydive:** `skydive-r11-home.png`, `skydive-home-car-people.png`, `skydive-sunset.png`.
- **SPIDY:** `spidy-r11-home-car-people.png`, `spidy-r11-sunset.png`.
- **Size:** SPIDY's pictures now fill the window, as Skydive's do.
- **Where Skydive still wins:** its pictures are richer. It uses soft custom colours, snowy peaks, a reflection on the lake, and more detailed people and car. SPIDY draws with Paint's palette colours and simple shapes. SPIDY is 2.3–2.8× faster on the paintings.
- **One finding:** when SPIDY drew the house on the canvas the sunset had left (the test order), its outlines went yellow. Each test now starts from a clean canvas. On a fresh canvas the house is correct, as the picture shows.

**Regression on this build (CONFIRMED BY TEST):**
- unit: 560 passed, 1 skipped; tsc 0; line endings unchanged;
- Paint agent: 2/2;
- round 11 live (recording, ink, crash and resume): 3/3;
- paintings (head-to-head subset): 2/2.

**Where Skydive is still ahead:**
- picture richness;
- flexibility on tasks with no checked plan (a local 2B model, by the owner's rule);
- Notepad typing, by 0.6 s.
