# Skydive Installation Discovery and Feature Inventory (Stage 1)

## Where it is — OBSERVED IN LIVE APPLICATION
- Shipped **inside** the ChatGPT desktop app (`OpenAI.Codex` 26.1218.14179.0): `app\resources\skydive\{Skydive.exe, SkydiveRTC.dll, …}`.
- Execution alias `%LOCALAPPDATA%\Microsoft\WindowsApps\openai-skydive-taskbar.exe`; deep link `codex://skydive` / `--open-skydive`.
- Host ↔ Skydive: named pipe `\\.\pipe\codex-skydive-<hex>`, newline-delimited JSON; env `CODEX_HOME`, `CODEX_CLI_PATH`, `SKYDIVE_SETTINGS_SOCKET/TOKEN` (CONFIRMED BY REA).
- Gate: Statsig `codex-app-skydive`. Internal codename "Hyperdrive" (CONFIRMED BY REA).
- Per session, Skydive spawns `codex.exe app-server --listen stdio://` as a child (OBSERVED).
- Local state: `%USERPROFILE%\.codex\skydive\tasks\…\primary.sqlite3` (tasks plaintext metadata; reasoning/command payloads **encrypted**, not decrypted); plists `com.openai.skydive.windows.plist`.

## Visible UI — CONFIRMED BY REA (admin `observe_native_ui`, screenshot `docs/rea/evidence/skydive-idle-composer.png`)
- Top-edge window "Skydive" (1920×240, transparent) holding a dark pill with **Button "Control computer"** (AutomationId `Rest`) and **Button "Speak to Skydive"** (AutomationId `Mic`).
- `OpenAI.Skydive.Overlay` window (286×82) around the pill; hidden taskbar window `OpenAI.Skydive.Taskbar.<GUID>`.

## Feature inventory (SKD-EXT ids for features not in SPIDY's 82)
| ID | Feature | Evidence |
|---|---|---|
| SKD-EXT-001 | Voice-first composer pill at top of screen; text editor variant (`voiceWithEditor` / `voice`) | UI tree; plist |
| SKD-EXT-002 | Realtime WebRTC session (audio + screen video + data channel) | REA strings/exports; UDP live |
| SKD-EXT-003 | Continuous H.264 screen video of the display under the pointer | REA modules/strings |
| SKD-EXT-004 | Line-based action commands (`move`, `scroll`, drag, `circle`, `confirm cancel`) in picture pixels | REA strings |
| SKD-EXT-005 | Tagged SendInput + LL-hook acknowledgement of every injected event | Ghidra D-03…D-06 |
| SKD-EXT-006 | User-takeover detection (untagged / hardware-origin input) | Ghidra D-03, D-12 |
| SKD-EXT-007 | Own model cursor; real cursor hidden (Magnification API); pointer restored after acting | Ghidra D-08; L01 |
| SKD-EXT-008 | Approval/review UI that accepts hardware clicks only | Ghidra D-12; strings |
| SKD-EXT-009 | Pre-click verification messages (recipient changed, elevated window, annotation changed, display changed) | strings |
| SKD-EXT-010 | On-screen annotations (circles, ink), excluded from capture | strings, `SetWindowDisplayAffinity` |
| SKD-EXT-011 | Task store, task history, memory.md / preferences.md, custom instructions (≤32,768 B) | strings, SQLite schema |
| SKD-EXT-012 | Idle connected session (no instruction, stays open, no action) | L02 |
| SKD-EXT-013 | Automatic reconnect with overlapping peer connections | L01 session 3→4 (INFERRED) |
| SKD-EXT-014 | Opens apps via Start/Search with keyboard | L01 |
| SKD-EXT-015 | Multi-display: shares the display under the pointer; thumbnails/peek of other displays | strings |
| SKD-EXT-016 | Held-key snapshot and stuck-key release when hooks start | Ghidra D-11 |
| SKD-EXT-017 | Stop shortcut; "Stop Skydive and Hide Composer" | strings |
| SKD-EXT-018 | Cursor speed and model speed settings; "Keep focus in Skydive" | strings |

## Open questions
- F-L01-U1 (unexplained session 09:28:33–09:29:41): **UNEXPLAINED**.
- L02 trigger: **UNVERIFIED** (pointer ended on the "Speak to Skydive" button; hover vs click not recorded).
- Server model behind `sd-fast`: **UNKNOWN**.
