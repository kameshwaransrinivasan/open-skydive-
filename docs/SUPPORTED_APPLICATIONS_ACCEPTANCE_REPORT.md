# Supported applications: acceptance (28 December 2026)

**Test:** `SPIDY_APPS=1 npx vitest run tests/integration/supported-applications.test.ts --no-file-parallelism`. Optional: `SPIDY_APPS_ONLY=notepad,excel`.

**Method:**
- The real SPIDY COMPUTER app is started (Electron, test bridge).
- Every check uses SPIDY's own code:
  - window discovery: `windows/locate.ts`;
  - capture, UI Automation and controls: `LiveDesktop.observe`;
  - focus, mouse and keyboard: `live.act`;
  - Stop: `live.cancel`.
- **Independent read-backs:**
  - the process image path from PowerShell `Get-Process`;
  - the saved file on disk (Notepad);
  - window titles (browsers);
  - UI Automation values (Calculator display, Excel cell, Settings search box, Explorer selection);
  - capture-picture differences.
- **Temporary data only:**
  - temporary files and folders;
  - isolated browser profiles, opening a local HTML page with no network;
  - PowerPoint opens a temporary RTF outline, not its start screen, which would list the owner's files.

## Compatibility matrix: last full run, 10/10 apps, 120/120 checks

| App (this laptop) | Discovery | Identity | Capture | UIA | Focus | Control | Mouse | Keyboard | Verify | Move | Resize | Stop |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Notepad (Win11 Store) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ File menu | ✓ text area focused | ✓ typed + saved, on disk | ✓ | ✓ | ✓ | ✓ |
| File Explorer | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ alpha.txt | ✓ beta selected | ✓ Home selects alpha | ✓ | ✓ | ✓ | ✓ |
| Google Chrome | ✓ | ✓ pid = launched | ✓ | ✓ | ✓ | ✓ button | ✓ title "clicked 1" | ✓ "typed: hello spidy" | ✓ | ✓ | ✓ | ✓ |
| Microsoft Edge | ✓ | ✓ pid = launched | ✓ | ✓ | ✓ | ✓ button | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Windows Settings | ✓ | ✓ (ApplicationFrameHost) | ✓ | ✓ | ✓ | ✓ search box | ✓ search box focused | ✓ "display" typed | ✓ | ✓ | ✓ | ✓ |
| Calculator | ✓ | ✓ (ApplicationFrameHost) | ✓ | ✓ | ✓ | ✓ Seven | ✓ Display is 7 | ✓ Display is 10 | ✓ | ✓ | ✓ | ✓ |
| Paint (design) | ✓ | ✓ mspaint.exe | ✓ | ✓ | ✓ | ✓ File | ✓ stroke drawn | ✓ Ctrl+Z undid it | ✓ | ✓ | ✓ | ✓ |
| Excel 2016 (spreadsheet) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ Insert tab | ✓ Insert selected | ✓ cell A4 reads "Ink" | ✓ | ✓ | ✓ | ✓ |
| Word 2016 (document) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ Insert tab | ✓ Insert selected | ✓ text typed | ✓ | ✓ | ✓ | ✓ |
| PowerPoint 2016 (presentation) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ Insert tab | ✓ Insert selected | ✓ Ctrl+M new slide | ✓ | ✓ | ✓ | ✓ |

**Stop check, the same for every app:**
- A slow mouse glide is started.
- SPIDY's cancel ends it about 20 ms later, and the action is refused with `cancelled`.
- The cursor stops about 800 px short of its target.
- An action under the old epoch is refused afterwards.

**Evidence:**
- `test-results/supported-applications.json` (last full run);
- `test-results/supported-applications-run1.json` (copy of the full 10/10 run).

## Found and fixed while testing

1. **Spreadsheet cells had no values.** The helper read values only for Edit/ComboBox/Document/Spinner/Hyperlink, while Excel cells are `DataItem`s. SPIDY could see cell names but not their contents. `native/Helper.cs` now reads `DataItem` values. Live: cell A4 reads "Ink".
2. **Office activation wizard.** Office 2016 here is not activated ("Product Activation Failed"). A modal "Microsoft Office Activation Wizard" (`NUIDialog`, same process) appears several seconds after launch and takes the front.
   - SPIDY's `frontWindow` correctly reports it as the active window.
   - The test closes it (WM_CLOSE, as its X does) and records `activationWizard` per app. Nothing is activated or changed.
   - Editing still worked in this state (Excel cell, Word text, PowerPoint slide).

## Not covered

| App | Why |
|---|---|
| Canva (installed) | Not tested: it opens the owner's signed-in account and online designs. Testing it needs the owner's approval. |
| Firefox, Brave, Opera, Vivaldi | Not installed. They are in `BROWSER_PROCESS` but unverified. |
| OneNote 2016 | Installed, not tested. |
| Multi-monitor | One display; see `FINAL_MULTIMONITOR_REPORT.md`. |

An app is "supported" here only where its row above passed for real.
