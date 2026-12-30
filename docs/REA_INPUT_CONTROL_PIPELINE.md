# REA Input / Control Pipeline — Skydive (Stage 1)

Full detail: `docs/rea/STAGE1_DECOMPILE_FINDINGS.md` (D-01…D-12). Evidence: `docs/rea/evidence/stage1-ghidra-input-01.json`.

## Pipeline
1. **Command in:** the model sends line-based text commands (`move X,Y [SPEED]`, `scrollDY[,DX]`, drag, `circle …`, `confirm cancel`) in **picture-pixel** coordinates; a failing line skips later lines and the client "attempts to release held input". — CONFIRMED BY REA (strings)
2. **Pre-checks:** pointer recipient, elevated window, mouse capture, display under the pointer, annotation changed / fresh picture required. — CONFIRMED BY REA (strings)
3. **Injection:** a single `SendInput` wrapper (`0x140813e60`); every event carries a **random per-event tag in `dwExtraInfo`** (`0xB4xxxxxx` for button actions, `0xCxxxxxxx` for probes). — CONFIRMED BY REA (Ghidra)
4. **Acknowledgement:** a dedicated LL-hook thread must see the tag within **0.5 s**; otherwise it reports "Windows did not acknowledge …" and restarts the hook (`WM_QUIT` to the hook thread). — CONFIRMED BY REA
5. **Position assurance:** move+click are batched; `GetPhysicalCursorPos` is polled and the move re-sent with **back-off 10 ms → 500 ms**. — CONFIRMED BY REA
6. **Button state:** `GetAsyncKeyState` confirms press/release; after release it polls every **2 ms** until physically up. — CONFIRMED BY REA
7. **Takeover:** input without a known tag = other input (user). Skydive's own UI accepts only `IMO_HARDWARE` mouse input with `GetMessageExtraInfo()==0`. — CONFIRMED BY REA (D-12); classification body of the hook NOT ACCESSIBLE (decompiler failure)
8. **Held-key safety:** on hook start it snapshots all held keys 1…0xFE and releases tracked ones. — CONFIRMED BY REA (D-11)
9. **Cursor UX:** real cursor hidden with `MagShowSystemCursor(FALSE)`; own cursor overlay; pointer returned to the user's prior position after the task. — CONFIRMED BY REA (D-08) + OBSERVED (L01 restored (1227,314))
10. **App launch:** via Start/Search with keyboard, not process spawn. — OBSERVED (L01)

## Live measurements (L01) — OBSERVED
First desktop action → text complete ≈ 4.3 s; text appeared in < 0.5 s; Notepad launch via Search ≈ 2.3 s. Voice-to-action latency NOT MEASURED.

## L03 input-origin result — OBSERVED
Session 09:54:16–09:56:09 started ~1 s after three **non-injected** key presses and ended right after a non-injected click near the top-right. The only injected events in the 15-min recording (10:03:18–24) had `extra_info=0x0`, i.e. **not Skydive-tagged** (per D-03). Non-injected does not prove a human hand (virtual-HID/remote drivers look the same).
