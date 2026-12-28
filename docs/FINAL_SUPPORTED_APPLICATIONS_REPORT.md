# Supported applications: final report (28 December 2026)

**Result:** 10 of 10 applications pass 12 of 12 checks each, through SPIDY COMPUTER's own discovery, capture, UI Automation, input and Stop. Real apps on this laptop; one full end-to-end run: 10 passed, 182 s.

| Category | Verified app |
|---|---|
| Browsers | Google Chrome, Microsoft Edge |
| Text / documents | Notepad, Word 2016 |
| Files | File Explorer |
| System | Windows Settings, Calculator |
| Spreadsheet | Excel 2016 |
| Presentation | PowerPoint 2016 |
| Design | Paint |

The details, method, fixes found while testing (spreadsheet cell values, Office activation wizard) and the apps not covered (Canva, other browsers, OneNote, multi-monitor) are in `SUPPORTED_APPLICATIONS_ACCEPTANCE_REPORT.md`.

**Run it:** `SPIDY_APPS=1 npx vitest run tests/integration/supported-applications.test.ts --no-file-parallelism`, with nobody using the mouse or keyboard (about 3–6 minutes). It refuses to start while the computer is in use.

## Chrome/Edge regression report (28 Dec, evening)

**Reported:** 7/10 in another agent's run. Chrome and Edge failed with "no Button named SPIDY test button".

**Reproduced once:** Chrome failed control recognition. Its picture of the window was almost flat (std 1.5, while a painted page gives about 62). Its UI Automation tree held the browser's own controls (tabs, address bar) but no web Document, for the whole 15 s wait. In the same run, Edge failed the keyboard step: the page title did not change after typing.

**Not the helper changes:**
- A tree dump with the same helper, run on its own, shows the page's Document and button about 3 s after launch.
- The walk took about 30 ms, was not truncated and met no TreeItems, so the hidden-tree-item rule did not apply. Grid inference only runs on DataGrids.
- 4 back-to-back Chrome+Edge runs and 2 full runs with that helper passed.

**Likely cause (not proven):** memory pressure. During these runs free memory was 0.8–1.5 GB. A Visual Studio Code window crashed with an "oom" error during the same period. One background run of this suite was stopped by the system for low memory. Chromium exposes a tab's web content only after the page has been painted and its accessibility tree sent. A starved renderer leaves the window blank and the page out of the tree.

**Fixes:**
- **SPIDY (general).** When `observe` reads a browser window with no Document, it reads again up to 3 times, 300 ms apart, instead of planning without the page. A cached read without the page is not reused.
- **Test.** A browser page may take up to 30 s to appear (`controlWaitMs`). The time taken is recorded: Chrome needed 3.2 s in run 1. If the control is still missing, the test records why: whether the picture is blank, whether a Document exists, and free memory. If a browser keystroke goes astray, the test records the focused control and the input's value.
- **Cleanup.** Every Office or Paint process that starts during a test is ended by pid, whether the test passed or failed. A process already running before is never ended. The Activation Wizard is closed with the shared `tests/integration/office.ts` helper.

**Result after the fixes:** two full runs, each 10/10 apps × 12/12 checks (230 s and 176 s), with no Office process left behind. Results: `test-results/supported-applications-run1.json` and `-run2.json`.
