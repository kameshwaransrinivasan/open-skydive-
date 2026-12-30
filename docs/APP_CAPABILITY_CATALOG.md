# App Capability Catalog (Part 25)

Generic capabilities apply to every app. The table records what was **verified on this laptop** (CONFIRMED BY TEST, `supported-applications.test.ts`, 28 Dec 2026, 12/12 checks each) and known limits.

| App | Category | Verified | Known limits |
|---|---|---|---|
| Google Chrome | Browser | 12/12 | page content needs a web Document in UIA; once seen absent for 15 s (regression report, 28 Dec) |
| Microsoft Edge | Browser | 12/12 | as Chrome |
| Notepad | Text | 12/12 | — |
| Word 2016 | Documents | 12/12 | Office activation wizard handled as a popup |
| File Explorer | Files | 12/12 | delete/move are risky actions → approval |
| Windows Settings | System | 12/12 | system changes → approval |
| Calculator | System | 12/12 | — |
| Excel 2016 | Spreadsheet | 12/12 | cell values via UIA (fix recorded in the acceptance report) |
| PowerPoint 2016 | Presentation | 12/12 | — |
| Paint | Design | 12/12 | drawing precision limited by pixel coordinates |
| Canva, other browsers, OneNote | — | NOT TESTED | — |

## Run elevated vs normal — CONFIRMED BY TEST, 2026-12-30
- **Normal user (Medium integrity), new helper with GB-01…07:** `supported-applications.test.ts` **10/10 apps, 12/12 checks**, 151 s (12:04).
- **Same suite from an administrator shell (High integrity, 11:50):** 0/10. 8 apps failed `capture` with "Could not start video source" (Chromium WGC `CreateForMonitor` hr 0x80070005, access denied). Chrome and Edge failed `discovery` because the launched process id did not own the browser window.
- **Consequence:** SPIDY must not be started "as administrator". The UI does not warn about this yet (gap GB-11, below).

## Generic capabilities (every app) — CONFIRMED FROM SOURCE
Find/focus/open window; read controls (UIA); picture with change signature; click/double/right/drag/scroll; type Unicode; shortcuts; UIA invoke/setValue; popup reading; lifecycle events; stop/takeover; refusal on password fields, own windows, off-target points, unacknowledged input and unreached cursor.

## Not offered (by constraint)
Continuous video understanding (no video model), cloud models, per-app plug-ins.
