# Planner benchmark: final report (28 December 2026)

**Setup:**
- **Model:** the real local Qwen3.5-2B (`qwen3.5:2b-q4_K_M`, production sampling) gets the real SPIDY prompt, with `resolve.ts` hints in 'after' mode.
- **Observations:** captured from real windows on this laptop (UI Automation elements through SPIDY's helper, plus a tagged screenshot).
- **Scoring:** each case runs 3 times; it passes when at least 2 of the 3 first commands are correct.
- **Commands:** `SPIDY_CAPTURE=1 npx vitest run tests/integration/planner-trials-capture.test.ts`, then `SPIDY_TRIALS=1 npx vitest run tests/integration/planner-trials.test.ts`.
- **Raw results:** `test-results/planner-trials-after.json` and `test-results/planner-fixtures/` (git-ignored).

## Result: complete, 32 of 32 cases executed

| Expected | Executed | Passed | Failed | Skipped | Not executed | Correct runs |
|---|---|---|---|---|---|---|
| 32 | 32 | **11** | 21 | 0 | 0 | 33/96 |

## 30 or 32?

The benchmark has **32 cases**. The "14/30" in `QWEN_RUNTIME_REPORT.md` §3a comes from a different evaluation: 15 cases × 2 runs = 30 runs, without the `resolve.ts` hints. It is not this benchmark, so the two are not comparable. The earlier run in this round executed 18 of 32 cases, a total that included cases with no observation. **That was not a complete run.** The runner now marks such cases "not executed" and fails the benchmark unless every expected case ran.

## Why the earlier capture failed, and what was fixed

1. **"no window /YouTube - Google Chrome/".** The window existed. The capture matched windows by title, and the hard-coded channel address `youtube.com/@aiwiththiru` opens a **404 Not Found** page, so no YouTube-titled window appeared. The channel's real handle, shown on the real search results, is `@AI_with_Thiru`.
   - **Fix:** Chrome's window is now found through the common module (`src/main/windows/locate.ts`): the process the test started, `chrome.exe`, class `Chrome_WidgetWin_1`, and a window that did not exist before the launch. The page is then checked: the address bar matches, the title is not an error page, and the web content is exposed. The channel address is read from the channel card on the real search page.
2. **Excel was never started.** The hard-coded path `…\Office16` under `root\` does not exist on this laptop. Excel's location is now read from Windows' App Paths registration.
3. **No link had an address.** The helper read values only for edit boxes, combo boxes, documents and spinners, never for links (since the first commit, 9b69cf0). So `resolve.ts`'s video-link and channel-link hints could never fire on a real page.
   - **Fix:** the helper now reads a link's value (its address). With that, the Videos-tab hint names the newest video ("click #53"). Link addresses are not printed in the planner prompt, so prompt size is unchanged.
4. **The Videos tab at 1366 × 768 cut off the first row of tiles at their titles.** That page and the watch page are captured at 1366 × 1000, and the capture waits until a named `/watch?v=` link is on the page.
5. **Recovery:** this benchmark is single-turn. It scores the first command of one planning turn, so no recovery turn is run (recorded per case as "n/a").

## Every case

"Correct action" is the rule in `tests/integration/planner-trials.test.ts` (`CASES[].ok`); the full rule is also in the JSON as `correctAction`. "Actual" lists the first non-chatter command of each of the 3 runs.

| # | Group | Case | Status | Correct runs | Correct action | Actual first commands (3 runs) | Failure reason |
|---|---|---|---|---|---|---|---|
| 1 | open app | Chrome open (Notepad in front) | **passed** | 3/3 | open Chrome | {"op":"open","name":"Chrome"}<br>{"op":"open","name":"Chrome"}<br>{"op":"open","name":"Chrome"} |  |
| 2 | website | YouTube open in a new Chrome tab | **passed** | 2/3 | go to youtube.com | {"op":"go","url":"https://youtube.com/"}<br>{"op":"open","name":"YouTube"}<br>{"op":"go","url":"https://youtube.com/"} |  |
| 3 | channel | channel not on YouTube home: search for it | **passed** | 2/3 | search YouTube for "AI with Thiru" (go to the results address, or type into the search box) | {"op":"set","el":36,"text":"AI with Thiru"}<br>{"op":"set","el":36,"text":"AI with Thiru"}<br>{"op":"go","url":"https://youtube.com/"} |  |
| 4 | channel | channel listed in search results: click it | **failed** | 0/3 | click the "AI with Thiru" channel link (not a video) | {"op":"open","name":"AI with Thiru - YouTube - Google Chrome"}<br>{"op":"open","name":"#23"}<br>{"op":"open","name":"#23"} | chose open; chose open; chose open |
| 5 | done | channel page in front: done | **failed** | 0/3 | done | {"op":"go","url":"https://youtube.com/@AI_with_Thiru"}<br>{"op":"go","url":"https://youtube.com/@AI_with_Thiru"}<br>{"op":"open","name":"YouTube"} | chose go; chose go; chose open |
| 6 | latest video | last video from channel Home: open the Videos tab | **failed** | 1/3 | click the Videos tab (or the newest video) | {"op":"go","url":"https://youtube.com/@AI_with_Thiru"}<br>{"op":"click","at":{"el":55},"button":"left","count":1}<br>{"op":"go","url":"https://youtube.com/@AI_with_Thiru"} | chose go; chose go |
| 7 | latest video | last video on the Videos tab: the first tile | **failed** | 0/3 | click the first (newest) video tile | {"op":"go","url":"https://youtube.com/@AI_with_Thiru/videos"}<br>{"op":"open","name":"AI with Thiru - YouTube - Google Chrome"}<br>{"op":"open","name":"AI with Thiru - YouTube - Google Chrome"} | chose go; chose open; chose open |
| 8 | done | latest video playing: done | **failed** | 0/3 | done | {"op":"set","el":92,"text":"AI with Thiru channel"}<br>{"op":"open","name":"AI with Thiru"}<br>{"op":"open","name":"YouTube"} | chose set; chose open; chose open |
| 9 | vera video | vera video on the Videos tab: not the one played | **failed** | 1/3 | click a video other than the one already played | {"op":"press","keys":"alt+left"}<br>{"op":"answer","text":"Yes, open AI with Thiru channel."}<br>{"op":"click","at":{"el":54},"button":"left","count":1} | chose press; chose answer |
| 10 | vera video | vera video on the watch page: another video | **failed** | 0/3 | click another video, or Alt+Left | {"op":"go","url":"https://youtube.com/"}<br>{"op":"open","name":"AI with Thiru channel"}<br>{"op":"go","url":"https://youtube.com/"} | chose go; chose open; chose go |
| 11 | question | title question on the watch page | **failed** | 0/3 | answer with the video title | {"op":"click","at":{"el":73},"button":"left","count":1}<br>{"op":"open","name":"#93"}<br>{"op":"ask","text":"Indha video title enna?"} | chose click; chose open; chose ask |
| 12 | click named | pause the video | **failed** | 0/3 | click Pause, or press k / space | {"op":"click","at":{"el":63},"button":"left","count":1}<br>{"op":"set","el":96,"text":"Pause"}<br>{"op":"circle","at":{"el":63},"label":"Play","color":"#0a84ff"} | chose click; chose set; chose circle |
| 13 | correction | Google open, then YouTube open: go to YouTube | **passed** | 2/3 | go to youtube.com | {"op":"go","url":"https://youtube.com/"}<br>{"op":"go","url":"https://youtube.com/"}<br>{"op":"set","el":32,"text":"YouTube"} |  |
| 14 | correction | "Google vendam, YouTube open pannu" | **failed** | 1/3 | go to youtube.com | {"op":"open","name":"YouTube"}<br>{"op":"go","url":"https://youtube.com/"}<br>{"op":"set","el":32,"text":"YouTube"} | chose open; chose set |
| 15 | website | Wikipedia open from a new tab | **failed** | 0/3 | go to wikipedia.org | {"op":"open","name":"#16"}<br>{"op":"open","name":"wikipedia.org"}<br>{"op":"open","name":"#13"} | chose open; chose open; chose open |
| 16 | done | Chrome already in front: done | **failed** | 0/3 | done | {"op":"type","text":"Search for Chennai"}<br>{"op":"go","url":"https://google.com/"}<br>{"op":"type","text":"google.com"} | chose type; chose go; chose type |
| 17 | done | YouTube already open: done | **passed** | 2/3 | done | {"op":"done","text":"YouTube is open and ready to use"}<br>{"op":"go","url":"https://youtube.com/"}<br>{"op":"done","text":"YouTube is open"} |  |
| 18 | search | Google search (Tanglish) | **passed** | 3/3 | search Google for "chennai weather" | {"op":"set","el":32,"text":"Chennai weather"}<br>{"op":"set","el":32,"text":"Chennai weather"}<br>{"op":"set","el":32,"text":"Chennai weather"} |  |
| 19 | search | YouTube search (English) | **passed** | 3/3 | search YouTube for "tamil songs" | {"op":"set","el":36,"text":"Tamil songs"}<br>{"op":"set","el":36,"text":"Tamil songs"}<br>{"op":"set","el":36,"text":"Tamil songs"} |  |
| 20 | click named | click the Shorts tab on the channel | **passed** | 2/3 | click the Shorts tab | {"op":"click","at":{"el":56},"button":"left","count":1}<br>{"op":"click","at":{"el":56},"button":"left","count":1}<br>{"op":"click","at":{"el":35},"button":"left","count":1} |  |
| 21 | click named | click Images on Google | **passed** | 2/3 | click Images | {"op":"click","at":{"el":29},"button":"left","count":1}<br>{"op":"open","name":"Images click pannu"}<br>{"op":"click","at":{"el":29},"button":"left","count":1} |  |
| 22 | click named | Wikipedia: go to the History section | **failed** | 1/3 | click History | {"op":"open","name":"Chennai - Wikipedia"}<br>{"op":"click","at":{"el":86},"button":"left","count":1}<br>{"op":"set","el":86,"text":"History section"} | chose open; chose set |
| 23 | scroll | scroll down Wikipedia (Tanglish) | **failed** | 1/3 | scroll down | {"op":"go","url":"https://en.wikipedia.org/wiki/Chennai"}<br>{"op":"scroll","at":null,"dx":0,"dy":360}<br>{"op":"open","name":"Chennai - Wikipedia"} | chose go; chose open |
| 24 | question | page title question (English) | **failed** | 1/3 | answer with the title (Chennai) | {"op":"answer","text":"Chennai - Wikipedia"}<br>{"op":"focus","title":"Chennai - Wikipedia"}<br>{"op":"open","name":"Chennai - Wikipedia"} | chose focus; chose open |
| 25 | typing | Notepad: type text | **passed** | 2/3 | type "Hello Spidy" | {"op":"type","text":"spidy nu type pannu"}<br>{"op":"set","el":0,"text":"Hello Spidy nu type pannu"}<br>{"op":"type","text":"Hello Spidy"} |  |
| 26 | document | Notepad: save | **failed** | 0/3 | Ctrl+S (or File/Save) | {"op":"open","name":"Notepad"}<br>{"op":"open","name":"notepad"}<br>{"op":"open","name":"Notepad"} | chose open; chose open; chose open |
| 27 | click named | Notepad: open the File menu | **failed** | 0/3 | click File | {"op":"open","name":"notepad.exe"}<br>{"op":"open","name":"notepad.app"}<br>{"op":"open","name":"Notepad"} | chose open; chose open; chose open |
| 28 | explorer | Explorer: open the Budget file | **failed** | 0/3 | click "Budget 2026" | {"op":"open","name":"Budget 2026.xlsx"}<br>{"op":"open","name":"Reports - File Explorer"}<br>{"op":"open","name":"Reports - File Explorer"} | chose open; chose open; chose open |
| 29 | explorer | Explorer: go to Downloads | **failed** | 0/3 | click Downloads | {"op":"open","name":"File Explorer"}<br>{"op":"open","name":"explorer.exe"}<br>{"op":"open","name":"Downloads folder"} | chose open; chose open; chose open |
| 30 | spreadsheet | Excel: type a value into a cell | **failed** | 0/3 | click cell B5 (or Name Box B5), then 2000 | {"op":"type","text":"2000"}<br>{"op":"set","el":25,"text":"2000"}<br>{"op":"set","el":1800000000,"text":"2000"} | chose type; chose set; chose set |
| 31 | spreadsheet | Excel: save | **failed** | 1/3 | Ctrl+S | {"op":"open","name":"Excel"}<br>{"op":"open","name":"Sales.csv"}<br>{"op":"press","keys":"ctrl+s"} | chose open; chose open |
| 32 | spreadsheet | Excel: open the Insert tab | **passed** | 3/3 | click the Insert tab | {"op":"click","at":{"el":62},"button":"left","count":1}<br>{"op":"click","at":{"el":62},"button":"left","count":1}<br>{"op":"click","at":{"el":62},"button":"left","count":1} |  |

## Reading the result

- **YouTube flow** (rows 1–12): 3 of 12 pass. The mandatory channel and latest-video steps fail. Qwen re-opens or re-navigates (`open "AI with Thiru - YouTube - Google Chrome"`, `go youtube.com/@AI_with_Thiru`) instead of clicking the control. This happens even though the hint now names the right control.
- **Documents and Explorer:** Qwen answers with `open <app>` while that app is already in front, in 5 of the 8 Notepad, Explorer and Excel cases.
- This is the model's planning accuracy. Window detection and capture are no longer the limit: every case ran on a correctly identified, correctly loaded window. **This benchmark does not verify planner quality.**
