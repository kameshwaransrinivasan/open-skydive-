# Universal Application Intelligence (Part 24)

How SPIDY understands and operates **any** Windows application without per-app scripts, with the same Qwen3.5-2B, local STT and C# helper. Labels: CONFIRMED FROM SOURCE · CONFIRMED BY TEST · PROPOSED (not built).

## Principle
SPIDY carries no per-application code paths. Every app is handled through the same four layers. App names appear only in tests and in the planner's own reasoning.

| Layer | What it knows | Source | Label |
|---|---|---|---|
| 1 Window facts | handle, PID, image path, class, state, bounds, monitor, foreground; launch / switch / not-responding / close / crash / popup events | `src/main/windows/locate.ts`, `lifecycle.ts`, `monitors.ts` | CONFIRMED FROM SOURCE |
| 2 Accessibility tree | controls with role, name, value, rect, enabled; password fields reported only as rectangles; bounded walk (≤ 220 elements, 1.5 s budget; partial result marked `timedOut`) | `native/Helper.cs` `Uia.Snapshot`, `elements` | CONFIRMED FROM SOURCE |
| 3 Picture | sampled frames with a 96×54 grey signature for change detection; set-of-marks overlay of listed controls; never stored or sent off the computer | `ui/capture.ts`, `windows/frames.ts`, `agent/observer.ts` | CONFIRMED FROM SOURCE |
| 4 Planner + resolvers | Qwen3.5-2B chooses one line of the command grammar; deterministic resolvers rank commands that name controls existing on the screen now | `agent/prompt.ts`, `commands.ts`, `resolve.ts` | CONFIRMED FROM SOURCE |

Dialogs are read universally from Windows and UIA facts; their category is "unknown" unless the dialog's own words name it (`windows/dialogs.ts`).

## Acting
Click / drag / scroll at control centres or picture points; type (refused into password fields and into SPIDY's own windows); key presses; UIA `invoke` and `setValue` where the control supports them. Each action is gated (`decide.ts`), recorded in the ledger (`execution.ts`), executed by the helper with the target window bound (`RequirePoint`), cursor arrival (GB-01) and input acknowledgement (GB-02), then verified by settle + observation.

## Evidence that it is universal — CONFIRMED BY TEST
`tests/integration/supported-applications.test.ts`: 10 real apps (Chrome, Edge, Notepad, Word 2016, File Explorer, Windows Settings, Calculator, Excel 2016, PowerPoint 2016, Paint), 12 checks each: discovery, process identity, focus, capture, UI Automation, control recognition, mouse, keyboard, move, resize, screen verification, stop. Result on 28 Dec: 10/10 apps, 12/12 checks (`docs/FINAL_SUPPORTED_APPLICATIONS_REPORT.md`).

## Comparison with Skydive
Skydive is picture-first: continuous video to a remote model, with pixel-coordinate commands. Whether it reads other apps' UIA trees is UNKNOWN (UIAutomationCore is loaded). SPIDY is accessibility-first with pictures as support, which suits a 2B local model: it chooses among named controls instead of locating pixels.

## Known limits
- Apps with thin or absent UIA trees (some Chromium states, canvas apps such as Canva, games) depend on the picture and on Qwen3.5-2B's limited visual precision.
- No systematic exploration of an app's features: see APP_FEATURE_DISCOVERY_ARCHITECTURE (PROPOSED).
