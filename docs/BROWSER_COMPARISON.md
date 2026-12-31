# Browsers, from finding one to working a web page: Skydive vs SPIDY COMPUTER (30 Dec 2026)

This is the same method as the mouse, keyboard, drawing and window rounds. Skydive's binary is read without running or changing it. SPIDY is compared with it point by point, then changed where it falls short, and every change is tested in a real Chrome.

Sources and how sure each one is:
- **CONFIRMED BY REA**: strings of `Skydive.exe` (sha256 ece36075…, package OpenAI.Codex 26.1218.14179.0), read with `inspect_file_strings`:
  - the input grammar and key guidance, evidence `ev_3948342748c8…`;
  - the COM type names `IWebBrowser2` and `IShellWindows`, evidence `ev_732ea1674f2b…`;
  - "Continue in your browser…", evidence `ev_6f43ad6eafed…`;
  - the imports (round 7), evidence `ev_900f00eb4b10…`.
- **Shipped strings (read-only scan)**: a Python read-only keyword scan of the whole file for browser, tab, URL, address bar, link, web page, navigate, Chrome, Edge, Firefox and search. That a string is present is a fact; what it means for behaviour is **INFERRED**.
- **No live browser run of Skydive was made.** None was needed to establish that Skydive has no browser commands, and none was done without your OK.

## 1. How Skydive handles browsers

| What | Evidence | Meaning |
|---|---|---|
| **No browser commands at all.** The file has no tab, URL, address-bar, link, "navigate", "new tab" or "back" text in its model grammar. "chrome" appears once, inside a type name; "msedge" and "firefox" appear 0 times. | read-only scan | Skydive does not know what a browser is. Its model works a browser the way it works any app, from the picture. |
| **Keys the model presses itself**: "Use ctrl for application shortcuts and win for the Windows key."; key names include `tab`, `pageup`, `pagedown`, `home`, `end`, `left`, `right`, `f1`… | REA `ev_3948342748c8…`; scan at offset 12.725M | Ctrl+T, Ctrl+W, Alt+Left or F5 happen only if the model thinks of them. |
| **Opening things**: imports `ShellExecuteW`; "Expected a Skydive app command." | REA imports | Apps (and so a browser) open through the shell. No default-browser logic was found. |
| `IWebBrowser2`, `IShellWindows` | REA `ev_732ea1674f2b…` | These are type names in the Windows SDK module. Together they are the usual way to read **File Explorer** windows' folders, not web pages (INFERRED). |
| "Continue in your browser. This window will update when you're signed in."; "Finish signing in to ChatGPT in your browser" | REA `ev_6f43ad6eafed…`; scan | Only Skydive's own sign-in uses the browser. |
| **Checks after each step**: the next picture. "The next picture includes the problem." | REA `ev_3948342748c8…` | Skydive judges a browser result from the picture, as for every app. |

**Summary (INFERRED from the above):** Skydive has nothing browser-specific. It relies on a large vision model reading the screen and choosing keys. SPIDY runs a 2-billion-parameter model, so it needs deterministic help to reach the same result. It also does better than the picture alone, because Chrome's tabs and title are read from Windows.

## 2. SPIDY compared, and what was changed

| Point | Skydive | SPIDY before (file) | Changed now | Status |
|---|---|---|---|---|
| Which browsers exist | not known; opens apps via the shell | Chrome, Edge, Firefox and Brave from App Paths (`Helper.cs` `AppPathBrowsers`, GB-13) | — | already CONFIRMED BY TEST (qwen 6) |
| **Which browser is the person's own** | not found | none: navigating with no browser open always started Chrome | **B1**: the helper reads the Windows https choice (`defaultBrowser`); with no browser open, `navigate` starts the default browser; "open my browser" or "open the browser" opens it | CONFIRMED BY TEST (`defaultBrowser` → Google Chrome on this PC; unit) |
| Finding the open browser window | the picture | the browser in front, else Chrome, else any open browser (`desktop-live.ts` `navigate`) | — | already CONFIRMED BY TEST |
| Going to a web address | the model clicks the address bar and types | `go`: Ctrl+L, type, Delete, Enter, then checked from the title and address bar | — | already CONFIRMED BY TEST |
| **New tab, close tab, reopen tab, next/previous tab** | only if the model presses the keys | none | **B2**: the person's words become the browser's own keys (Ctrl+T, Ctrl+W, Ctrl+Shift+T, Ctrl+Tab, Ctrl+Shift+Tab). They are offered only while a browser is in front, because the same keys do other things elsewhere. Tanglish: "pudhu tab", "tab-a close pannu". | CONFIRMED BY TEST (e2e) |
| **Back, forward, reload** | only if the model presses the keys | Alt+Left only inside the YouTube flow | **B2**: Alt+Left, Alt+Right and F5 in a browser; back and forward also in File Explorer. "pinnadi po" means go back. | CONFIRMED BY TEST (e2e) |
| **A site in a new tab** | model | none | **B3**: "open Wikipedia in a new tab" runs Ctrl+T, then `go` | CONFIRMED BY TEST (e2e) |
| **Switching to a tab by its name** | model clicks the tab | the model had to guess | **B4**: "switch to the X tab" or "X tab-ku po" clicks the TabItem with that name. When that tab is already in front, the plan is done instead of another click (the first e2e run clicked it four times). | CONFIRMED BY TEST (e2e) |
| **Find on the page** | model | none | **B5**: "find X on this page" runs Ctrl+F, types X, presses Enter | CONFIRMED BY TEST (e2e) |
| **Closing tabs safely** | no check found | Ctrl+W was not gated | **B6**: Ctrl+W or Ctrl+F4 in a browser is allowed only if the person said "close" (or "moodu"); Ctrl+Shift+W and Alt+F4 always ask, because they close every tab of the window | CONFIRMED BY TEST (unit) |
| **Knowing the browser step worked** | the next picture, judged by the model | the 2B model's YES/NO. In the first e2e run it said NO to a real reopen, a real new tab and a real reload. | **B7**: Windows confirms it. Tab count in the tab strip ±1 for new, close and reopen; the title for switch, back, forward and named sites. A reload says honestly that it cannot be confirmed on the screen, and the 2B model is not asked. | CONFIRMED BY TEST (e2e, unit) |
| Search on Google from the person's words | model | the "open X and search for Y" intent, plus `ownSearch` (round 6) | — | already CONFIRMED BY TEST |
| Reading pages, clicking links, typing in web fields | the picture | UI Automation control list (Hyperlink, Edit, Document) plus the picture | — | already CONFIRMED BY TEST (qwen 6, YouTube suites) |
| Password fields, sites the person did not name | not found | refused or asked (`decide.ts`) | — | already CONFIRMED BY TEST |

Not copied on purpose: Skydive's picture-only approach. SPIDY keeps the UI Automation tab strip and control names, because they are exact, and a 2B model cannot reliably read tab text off a 4,096-token picture.

## 3. Measured results (CONFIRMED BY TEST, 30 Dec)

The new suite `tests/integration/browser-agent.test.ts` uses a real Chrome with a throw-away profile. It refuses to start while any browser window is open, so none of your tabs is touched. Qwen3.5-2B runs on local Ollama. The tabs are read back through Windows UI Automation, independently of SPIDY.

| Step | First run | After the fixes |
|---|---|---|
| Open Wikipedia in a new tab | done, but "could not confirm"; 19.3 s | confirmed (2 tabs); 9.9 s |
| Switch to the Example Domain tab | **failed** (clicked 4 times; the tab did switch); 9.8 s | confirmed; 6.3 s |
| Close this tab | done (the model's check said yes); 4.4 s | confirmed (1 tab); 7.0 s |
| Reopen the closed tab | "could not confirm"; 11.9 s | confirmed (2 tabs); 4.5 s |
| Go to github.com | done; 8.2 s | confirmed from the title; 7.3 s |
| Go back | done; 4.9 s | confirmed from the title; 4.3 s |
| Find "domain" on this page | done; 4.7 s | done (text seen); 5.7 s |
| Refresh the page | "could not confirm" (second run: **failed**, the model went on to "open Wikipedia") | done, with the honest "cannot be confirmed on the screen"; 4.8 s |
| **Whole sequence** | 77.6 s, 1 failure | **53.5 s, 8/8** |

Regression on the same build:
- real input (desktop, safety, stop) 35/35;
- qwen-agent 6/6;
- Paint 2/2 (house 60.7 s);
- apps 10/10;
- planner 32/32 cases, 95/96 runs (the same "YouTube open pannu" variance as before);
- unit 505 (504 passed, 1 skipped); tsc 0.

## 4. Still needs you

- A real Edge or Firefox as the default browser was NOT TESTED. Only Chrome is installed as the default here; the mapping is unit-level.
- A spoken browser command ("pudhu tab open pannu") waits for the microphone round.
