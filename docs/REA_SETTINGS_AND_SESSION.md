# REA Settings and Session — Skydive (Stage 1)

## Settings — CONFIRMED BY REA (strings) / OBSERVED (plists)
Cursor speed (`skydive.cursorSpeed`), model speed ("Applies next time you stop Skydive."), custom instructions (≤ 32,768 B application context), "Keep focus in Skydive", "Include microphone in recordings", stop shortcut, "Stop Skydive and Hide Composer", reset memory, launcher input (`voiceWithEditor` → changed to `voice` at 09:29:09), startup models (`sd-fast` only).

## Session lifecycle — OBSERVED
| Phase | Evidence |
|---|---|
| Open | composer foreground → WebRTC UDP endpoints 0→3 within ≈0.9 s, **before** any instruction (L01) |
| Per-session helper | `codex.exe app-server --listen stdio://` spawned as Skydive's child |
| Idle connected | session may stay connected ≥ 228 s with no instruction, CPU 0–3 %, ~265 MB private (L02) |
| Reconnect | overlapping peer connections UDP 3→6→3 + new app-server + new history session (L01 3→4; INFERRED reconnect) |
| Close | UDP 3→0; private memory returns to baseline within seconds |
| History | SQLite `history_sessions`, tasks with states; payloads encrypted |

## Unexplained / unverified sessions (owner classifications preserved)
- F-L01-U1 09:28:33–09:29:41 — **UNEXPLAINED**.
- L02 09:41:25–09:45:18 — IDLE CONNECTED SESSION OBSERVED · SESSION TRIGGER UNVERIFIED · BACKGROUND AUDIO/VIDEO PROCESSING INFERRED, NOT PROVEN. REA (admin) later showed the pointer's resting point (1052,34) lies on the **"Speak to Skydive"** button; hover vs click not recorded.
- Session 6 09:49:55 — NOT RECORDED.
- L03 09:54:16–09:56:09 — started ~1 s after three non-injected key presses (likely a shortcut; key not logged).
