# Stage 1 — Ghidra decompilation findings: Skydive input pipeline

Target: `Skydive.exe` sha256 `ece36075547048ea…` (OpenAI.Codex 26.1218.14179.0), Ghidra 12.2 via REA 7.2.0, 4 GB heap.
Overview (ev_5347f719…): image base 0x140000000, `.text` 10.5 MB, **25,048 functions, 20,341 defined strings**, Swift metadata sections (`.sw5*`).
Evidence bundle: `docs/rea/evidence/stage1-ghidra-input-01.json` (38 records).
Label for everything below: **CONFIRMED BY REA** (Ghidra pseudocode), unless marked INFERRED. Pseudocode is decompiler output, not source.
Purpose: understand behaviour so SPIDY can implement its **own** equivalent. No OpenAI code, prompts or assets are to be copied into SPIDY.

## D-01 Only two direct `SendInput` call sites
`procedure_callers(SendInput)` → `0x1401a3160`, `0x140813e60` (ev_8b45ed76…). Unresolved indirect calls remain possible (Ghidra caveat).

## D-02 `0x140813e60` — the single SendInput wrapper
Rejects a count of 0 or > 2^32 by throwing (HRESULT `0x80070057` E_INVALIDARG), `SetLastError(0)`, `SendInput(n, inputs, 40)`, reads `GetLastError()`, returns the number of injected events. Callers: `0x1406aaee0`, `0x1406b6dc0`, `0x1406bd260`, `0x1406ff500` (ev_cf28a310…).

## D-03 Every injected event carries a per-event random tag in `dwExtraInfo`
- `0x1406b6dc0` (mouse-button path): `tag = (random64 >> 8) | 0xB4000000`, re-drawn until it is not already in the in-flight tag set. The tag goes into the INPUT's `dwExtraInfo`.
- `0x1406aaee0` (input-pipeline probe): `tag = 0xC0000000 + random(0x10000000)`.
- `0x1401a3160`: process-wide tag created once (`random(0x7FFFFFFF)+1`, `FUN_1406c01a0`).
- INFERRED: the low-level hook recognises Skydive's own events by these tags. Anything without a known tag is treated as physical/other input (user takeover). L03 observation: the injected events at 10:03:18–24 had `extra_info=0x0`, so by this scheme they were **not** Skydive's.

## D-04 Input-pipeline probe (`0x1406aaee0`)
Creates an event, registers the tag, injects **one zero-distance mouse move** (`MOUSEEVENTF_MOVE | MOUSEEVENTF_MOVE_NOCOALESCE`, flags 0x2001) and waits up to a caller-given timeout for the hook to signal it saw that tag. Returns whether it was acknowledged. This matches the strings "Windows did not acknowledge mouse input / pointer movement".

## D-05 Keyboard "null key-up" (`0x1401a3160`)
Sends a single keyboard INPUT: `wVk=0xFF` (no key), `KEYEVENTF_KEYUP`, with the process tag. Returns whether exactly 1 event was injected. No static callers were found, so it is reached indirectly. Purpose INFERRED: a harmless keyboard probe, or the known technique of sending input so a later foreground switch is allowed. Not verified.

## D-06 Mouse-button routine with acknowledgement and retries (`0x1406b6dc0`)
1. Ensures the hook thread is running (starts it on a detached thread) and waits up to **1.0 s** for it.
2. Tags the event (D-03). If the cursor is not at the target and a flag is set, it sends **move + button in one SendInput batch** (2 INPUTs).
3. After SendInput, waits up to **0.5 s** for the hook to acknowledge.
4. If not acknowledged, it posts `WM_QUIT` (0x12) to the hook thread, which restarts the hook (the installer re-detaches it, see D-07).
5. Re-asserts the position: polls `GetPhysicalCursorPos`; while not at the target, it **re-sends the move with exponential back-off starting at 10 ms and doubling to a 0.5 s cap**.
6. Checks physical button state with `GetAsyncKeyState`. On a press it waits up to 0.5 s; on a release it polls every **2 ms** until the button is physically up.

## D-07 Low-level mouse hook (`0x1406b37f0`)
- `SetWindowsHookExW(WH_MOUSE_LL=14, FUN_1406b5f10, hInstance, 0)` on its own thread with a `GetMessageW` loop.
- On start it reads `GetAsyncKeyState` for a table of 5 virtual keys (likely the mouse buttons) to resynchronise held-button state.
- Private thread message `0x8001` (WM_APP+1) dequeues callbacks to run on the hook thread.
- On exit: `UnhookWindowsHookEx`, and the hook is restarted if a restart was requested.
- The hook procedure `FUN_1406b5f10` forwards to `FUN_1406b3d90` with the MSLLHOOKSTRUCT fields (`pt`, `mouseData`, `flags`, `time`, `dwExtraInfo`). Ghidra **failed to decompile** `FUN_1406b3d90` (overlapping instructions at 0x1406bc644). Its exact classification logic is therefore **NOT ACCESSIBLE** by decompilation.
- A second `SetWindowsHookExW` caller exists at `0x1401a7550` (not yet examined; likely the keyboard hook).

## D-08 Real cursor hidden via the Magnification API (`0x140676f90`)
`MagInitialize()` → `MagShowSystemCursor(FALSE)`; on success it records a restore callback; on failure it calls `MagUninitialize()`. The second caller `0x140677010` is presumably the restore path.

## D-09 Input-source checks
`GetCurrentInputMessageSource` has 5 callers: `0x140290090`, `0x1402df890`, `0x140339c50`, `0x14033afc0`, `0x1406d3be0` (not yet examined).

## D-10 Verification and safety strings present (search_strings, ev_6a6eac2b…)
Includes: "Waiting for a fresh picture after user input."; "Windows did not acknowledge mouse input / the mouse press / pointer movement / the key press / the key release."; "Windows changed the pointer recipient."; "An elevated window blocked input…"; "The pointer changed displays. Wait for a fresh picture."; "A review is pending… use confirm cancel to dismiss it."; "The model has fallen too far behind the video. Disconnect and reconnect."
The binary also embeds model-instruction text, for example about multi-display thumbnails ("peek"). It is recorded as present and **not** copied.

## D-11 Combined keyboard+mouse hook with held-key snapshot (`0x1401a7550`, ev_262cee36…)
Installs `WH_KEYBOARD_LL` (13) and `WH_MOUSE_LL` (14) together; if either fails, it unhooks the other and throws. It then scans every virtual key 1…0xFE with `GetAsyncKeyState` and builds a list of keys currently held. For keys in a tracked set it calls a release helper (`FUN_1406aee50`). INFERRED: this prevents a key held by the user or left down by an earlier action from contaminating agent input (stuck-modifier protection). Returns an object owning both hooks.

## D-12 Skydive's own UI accepts only genuine hardware mouse clicks (`0x1406d3be0`, ev_95ec6d54…)
In a window-message handler: `GetCurrentInputMessageSource` must report **deviceType = IMDT_MOUSE (2)** and **originId = IMO_HARDWARE (1)**, and `GetMessageExtraInfo()` must be **0** (no injection tag). It also ignores the click while any key in a tracked set is held. Only then is the point converted to screen coordinates and handled.
INFERRED (strong): the agent's own injected clicks cannot operate Skydive's approval/review UI; only the physical user can. That matches "A review is pending. Click or press a key when ready…". Four other `GetCurrentInputMessageSource` callers were not examined.

## Implications for SPIDY (own implementation, Stage 3 candidates)
- Tag every injected event with a unique `dwExtraInfo` nonce, and run a WH_MOUSE_LL/WH_KEYBOARD_LL hook that (a) acknowledges our own tags and (b) treats any untagged input as user takeover.
- Confirm each action through the hook within a timeout; report a specific failure ("not acknowledged") instead of assuming success.
- Batch move+click in one SendInput; re-assert the cursor position with exponential back-off (10 ms → 500 ms); verify button state with GetAsyncKeyState and wait for physical release.
- Run the hook on a dedicated thread with a watchdog/restart.
- After any user input, invalidate the current screenshot and require a fresh frame before the next click.
- SPIDY's own approval/confirm UI (risky-action approval) should accept only hardware-origin input (`GetCurrentInputMessageSource` = hardware and no SPIDY tag), so the agent can never approve its own action.
- At session start and before typing, snapshot held keys/modifiers and release any SPIDY left down; refuse to type while the user holds modifiers.
