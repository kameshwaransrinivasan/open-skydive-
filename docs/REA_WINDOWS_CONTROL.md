# REA Windows Control — Skydive (Stage 1)

| Capability | Finding | Label |
|---|---|---|
| Privilege | runs with **UIAccess** (higher integrity than a normal user process; can drive elevated-adjacent UI, blocked by elevated windows: "An elevated window blocked input…") | CONFIRMED BY REA + live access-denied behaviour |
| Window targeting | `WindowFromPoint`, `ChildWindowFromPointEx`, "Windows changed the pointer recipient.", "Another window has mouse capture…" | CONFIRMED BY REA |
| Focus | `SetForegroundWindow`, `AllowSetForegroundWindow`; foreground returns to the user's prior app after a task | CONFIRMED BY REA / OBSERVED (L01) |
| Scroll | "Place the pointer over a window before scrolling.", "Focus the window under the pointer before scrolling." | CONFIRMED BY REA |
| App launch | Start/Search with keyboard | OBSERVED (L01) |
| Close app | task "Close Notepad." ended with Notepad gone | OBSERVED (L01 session 4) |
| Accessibility use | `UIAutomationCore.dll` is loaded; whether Skydive reads other apps' UIA trees is not established | UNKNOWN |
| Hotkeys | `RegisterHotKey` (stop shortcut) | CONFIRMED BY REA |
| Window events | `SetWinEventHook` | CONFIRMED BY REA |
| Own windows | top-edge composer window, overlay pill, hidden taskbar window | CONFIRMED BY REA (UIA) |
