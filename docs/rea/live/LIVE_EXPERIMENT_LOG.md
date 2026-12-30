# Stage 1 — Live black-box experiments on the real Skydive app

Recorder: `scripts/qa/skydive-observer.ps1` (metadata only, ~450 ms effective sampling: cursor, idle time, foreground window,
Skydive CPU / working set / private bytes / threads / UDP endpoint count / established TCP). No pixels, no audio.
Note: `GetLastInputInfo` idle time resets for both physical and injected (SendInput) input, so `idle≈0` alone does not identify the user.

## L01 — "Open Notepad and type skydive test one" (voice) — 2026-12-30 — raw: `L01-notepad.jsonl`
Operator: owner (spoke the command). Observer: Claude Code. Result: **task completed** (Notepad showed "skydive test one").

| Time (IST) | Observation | Interpretation |
|---|---|---|
| 09:26:50.77 | Foreground → `Skydive` (`WinUIDesktopWin32WindowClass`); threads 23→31; WS 14→58 MB | composer opened |
| 09:26:51.66 | UDP endpoints 0→3; threads 54; private 108→188 MB | WebRTC peer connection created ~0.9 s after opening the composer, **before the instruction** (OBSERVED) |
| 09:27:03.52 | Foreground → previously active app (ego browser) | Skydive hands focus back to the user's prior window when the instruction is submitted/ends (INFERRED) |
| 09:27:06.78–09:27:09.09 | Foreground: SearchHost → StartMenuExperienceHost → explorer → `Notepad` | app launched **through the Start menu/search with keyboard input**, not by spawning a process (OBSERVED); ≈2.3 s |
| 09:27:09.62 | Real cursor moved to (514,178) inside Notepad | physical OS cursor is moved for clicks (OBSERVED) |
| 09:27:10.64→11.12 | Notepad title `*skydive` → `*skydive test one` | text entered in <0.5 s (burst typing or paste; mechanism not distinguishable from metadata) |
| 09:27:12.13 | Cursor returned to (1227,314) = position before the task | **pointer restored to the user's prior position after acting** (OBSERVED) |
| 09:27:18.14 | UDP 3→0; private 237 MB, falling | session ended |

Derived: first desktop action → text complete ≈ 4.3 s. Skydive process during the session: CPU 2–9 % of all cores, private bytes 188–255 MB, 54–100 threads; idle baseline 107 MB / 23 threads.
Voice-to-action latency: **NOT MEASURED** (speech start/end not instrumented in L01).

### Session 2 (09:28:33–09:29:41), same recording
UDP 0→3 at 09:28:33 (new session). Notepad title: `*skydive test one` → `Untitled` (09:28:48.8, text cleared) → `*test one` (09:28:52.5) → `*skydive test one` (09:29:03.5) → foreground `explorer/Progman` at 09:29:32 (Notepad no longer foreground; likely closed). UDP 3→0 at 09:29:41.5.
Owner statement (2026-12-30): "I did not speak any command or intentionally perform any action in Skydive" during 09:28:33–09:29:41.
**Classification: UNEXPLAINED (finding F-L01-U1).** Investigation below; cause NOT established.

#### F-L01-U1 evidence correlation
Sources: observer log `L01-notepad.jsonl`; read-only copy of Skydive's task store
`%USERPROFILE%\.codex\skydive\tasks\com.openai.skydive.<id>\<id>\primary.sqlite3` (+WAL); read-only copy of the host log
`%USERPROFILE%\.codex\logs_2.sqlite`; Skydive settings plists. Reasoning, command and command_result payloads in the
task store are **encrypted** (`ciphertext`), so they were not readable and no decryption was attempted. Only task metadata is plaintext.

| Time (IST) | Source | Event |
|---|---|---|
| 09:02:14–09:02:20 | task store | history session1 (onboarding run, 24 reasoning items, no task) |
| 09:26:50.8 / 09:26:51.7 | observer | composer foreground / UDP 0→3 |
| 09:27:03.1 | host log | codex app-server pid 2396 starts (remote-control websocket, `/models` 200) |
| 09:27:05.0–09:27:16.6 | task store | session2: 47 reasoning, 5 command, 8 command_result |
| 09:27:06 | plist | `skydive.onboardingPostSetupRequest` removed from onboarding plist |
| 09:27:07.4–09:27:12.3 | task store | task 1 `request="Open Notepad and type the requested text."`, `source=spoken_summary`, state done |
| 09:27:18.1 | observer | UDP 3→0 (session 2 transport closed) |
| 09:28:12.3 | observer | physical/injected input with Notepad foreground, cursor (1396,16) |
| **09:28:33.1** | observer | input event (idle 219 ms at 09:28:33.33), cursor (1229,51) — inside Skydive's top window rect (0,−8)–(1920,240) |
| **09:28:33.3** | observer | **UDP 0→3, private 165→212 MB, threads 48→90 — a new Skydive session transport opens** |
| 09:28:33.8 | observer | cursor (1507,55); it then stays at (1507,55) for the rest of the session |
| 09:28:34.7–09:28:37.3 | task store | session3: 12 reasoning items, **no task, no command** |
| 09:28:37.2 | host log | desktop `getAuthStatus` request (pid 3242) |
| 09:28:37.6–09:28:38.0 | observer | UDP 3→6→3 — a second peer connection briefly overlaps the first |
| 09:28:38.5 | host log | new codex app-server pid 1296 starts |
| 09:28:40.2 | task store | session4 starts (184 reasoning, 10 command, 19 command_result) |
| 09:28:48.8–09:28:50.3 | observer + task store | task 2 `"Open Notepad."` (spoken_summary); Notepad text cleared; clicks at (1223,101), (754,176); pointer restored to (1507,55) |
| 09:28:52.5–09:29:05.1 | observer + task store | task 3 `"Type 'test one' in Notepad."` → title `*test one`; task 4 `"Correct the Notepad text to 'skydive test one'."` (created 09:29:04.1) → title `*skydive test one` |
| 09:29:09 | plist | `skydive.launcherInput` changed `voiceWithEditor` → `voice` |
| 09:29:32.4–09:29:34.4 | task store + observer | task 5 `"Close Notepad."` → foreground `explorer/Progman` |
| 09:29:41.5 | observer | UDP 3→0 |

Answers to the owner's five questions:
1. **Automatic creation/resume?** A new transport opened at 09:28:33.3, ~0.2 s after an input event whose source (physical or not) cannot be determined from `GetLastInputInfo`, at a cursor position inside Skydive's top window area. Session3→session4 (09:28:37–40: overlapping peer connections + a fresh app-server process + new history session number) **fits an automatic reconnect** (static strings `skydive-session-end-reconnect`, `RetrySession` exist) — INFERRED, not verified. What opened session 3 is **UNKNOWN**.
2. **Replayed/duplicated command?** Not a literal replay of the stored task: tasks 2–5 are **new task records** with different request text, created 09:28:49–09:29:32; task 1 stayed `done` and unchanged. Command payloads are encrypted, so command-level duplication cannot be excluded byte-for-byte. Evidence leans **against** a replay of task 1.
3. **Reconnect or UI event?** See 1; additionally the launcher mode changed to `voice` during session 4 (36 s after the start, so it cannot have caused it). UNKNOWN which UI event (if any) started session 3.
4. **Repeated Notepad text from an earlier task?** All four new tasks carry `source=spoken_summary`, i.e. Skydive's model summarised them from **speech it heard**. Their content matches the written L01 instructions shown to the owner on screen, including "close Notepad", which was **not** part of the L01 spoken command. Candidate explanations, none verified: (a) speech near the microphone (owner, another person, media or read-aloud audio); (b) the model reading visible on-screen text and labelling it as spoken; (c) session context carried over from session 2. The loudness meter was not running at that time, so mic activity in that window is **NOT MEASURED**.
5. **Correlation:** table above.

## L02 — idle-hands, silent control (owner asked to leave Skydive closed, no input, no speech, 3 min) — raw: `L02-idle.jsonl`, `L02-idle-mic.csv`
Owner report (2026-12-30): silent throughout; did not intentionally move/click the mouse or use the keyboard. Origin and input type of the recorded pointer movement are UNKNOWN and are **not attributed to the user**.
Owner-approved classification: **IDLE CONNECTED SESSION — OBSERVED · SESSION TRIGGER — UNVERIFIED · BACKGROUND AUDIO/VIDEO PROCESSING — INFERRED, NOT PROVEN.**
Recorder facts (input source physical vs injected is not distinguishable with this method):

| Time (IST) | Observation |
|---|---|
| 09:38:33–09:41:23 | normal use (foreground Code / ego), no Skydive transport (UDP 0) |
| 09:41:21.8–09:41:22.5 | mic loudness peak −12.6 dBFS (ambient median −42 dBFS) |
| 09:41:23.8→09:41:25.1 | cursor (1420,29) → (1179,132) → (1045,0) → (1061,40) → (1052,34): ends **inside the `OpenAI.Skydive.Overlay` pill rect (817…1103, −5…77)** |
| **09:41:25.14** | **UDP 0→3, threads 46→79, private 170→184 MB: Skydive session transport opens** ≈0.4 s after the pointer reaches the pill |
| 09:41:26.7 | cursor at (1919,0) (top-right corner); mic peak −11.1 dBFS at 09:41:26.9 |
| 09:41:26.7–09:45:15.3 | **no input for 228.5 s**; session stays connected (UDP 3), Skydive CPU 0–3 %, private ≈265 MB, ~96 threads |
| 09:45:15.3–09:45:17.6 | cursor (1908,0) → (1023,65) → (988,77) (pill area) |
| 09:45:18.57 | UDP 3→0 (session closed); private memory returns to ≈173 MB by 09:45:24 |

Task store (fresh read-only copy): **history session5 09:41:27.4–09:45:18.0: 841 `reasoning` items, 0 tasks, 0 commands.**
Reasoning-item cadence: session5 ≈3.7/s with no instruction; session4 ≈3.1/s; session2 ≈4.1/s.
→ OBSERVED: a session can stay open with no instruction for ≥228 s without acting. INFERRED: the model side emits items continuously while connected (continuous stream consumption rather than per-utterance turns); item contents are encrypted, so this is not verified.
→ Bearing on F-L01-U1: in both L01-session3 and L02 a session opened within ≈0.2–0.4 s of pointer activity at the top screen edge (L02: inside the pill rect). Hypothesis **H1: pointer entry/click on the top-centre Skydive pill opens a session.** NOT verified — needs a deliberate hover-only test.

### Unrecorded session 6
Task store: history **session6 09:49:55.7–09:49:56.4** (4 reasoning items, no task); Skydive spawned `codex.exe app-server --listen stdio://` (pid 18780) at 09:49:53. No recorder was running → trigger **NOT RECORDED**.

### Other input-capable software found running (candidates, not accusations)
`codex-computer-use-swift.exe` pid 32032 (package `cua_node\…\@oai\sky\…`, child of ChatGPT.exe, since 08:46); `GlideXRemoteService.exe` (ASUS GlideX remote service, since 08:36); `ego.exe` (agentic browser, 18 processes); Claude desktop + `chrome-native-host.exe` (Claude in Chrome).

### New instrument: input-origin recorder
`scripts/qa/input-origin-recorder.ps1`: global WH_MOUSE_LL/WH_KEYBOARD_LL hooks; logs per event `injected` (LLMHF_INJECTED / LLKHF_INJECTED), `lower_il_injected`, raw flags and `dwExtraInfo`. Keyboard rows carry no key codes. **Verified 09:51:54**: a test `SendInput` move tagged `0x5EED` was logged as `injected=1, extra_info=0x5EED`.
Standard instrument set from L03 on: origin recorder + observer + loudness meter, started together.

## 2026-12-30 ~09:58 — owner directives and REA live-UI attempt
- Owner: inspect the visible Skydive state without interacting; then "without microphone and audio … using REA". The loudness meter (L03-mic) was **stopped** at the owner's request; no microphone instrument is used from here on.
- Claude Computer Use (desktop screenshots) is **not available** in this session. Claude in Chrome sees only browser tabs; REA build computers are Linux containers. → visible Skydive state: **NOT ACCESSIBLE** with current tools.
- REA `open_binary` Skydive.exe: OK (sha256 `ece36075…` matches S-01).
- REA `observe_native_ui` (pid 28896, read-only UIA tree): **refused** — "process-access-denied: elevated or protected processes cannot be observed without matching privileges".
- REA `sample_windows_process` (pid 28896, read-only CPU/memory/module sampling): **refused** — same access-denied reason. Consistent with Skydive running with UIAccess at a higher integrity level than this session.
- REA `binary_overview`: **no disassembly/decompiler provider installed** (Ghidra not configured — needs JDK 25+ and Ghidra 12.2+; IDA not configured; Hopper and Kuna unsupported on Windows). Function-level static analysis of Skydive.exe is therefore **NOT AVAILABLE** until a provider is installed with the owner's approval.

## L03 — instruments: input-origin + observer (mic meter stopped at owner request) — raw: `L03-origin.csv`, `L03-observer.jsonl`
- Skydive transport open **09:54:16.0–09:56:09.0** (UDP 0→3→0).
- Start: three keyboard key-down events at 09:54:14.53 / 14.74 / 15.10, all `injected=0`, ≈1 s before the transport opened (consistent with a keyboard shortcut; which key is deliberately not logged).
- End: mouse path to the top-right, `ldown/lup` at (1804,16) at 09:56:08.79–08.88, all `injected=0`; transport closed ≈0.2 s later.
- No `SendInput`-injected events near the session. Only injected events in the whole recording: 4 keydown + 4 keyup at 10:03:18.998–10:03:24.781, `extra_info=0x0` (source unknown; outside any Skydive session).
- Caveat: `injected=0` excludes `SendInput`-style software injection but **not** driver-level/virtual-HID input (e.g. a remote-input service such as GlideX). It does not by itself prove a human hand. The owner's intent is not inferred.

## REA provider setup (owner approved option C, 2026-12-30)
- Downloaded and verified (SHA-256 matched the publishers' values): `ghidra_12.2_PUBLIC_20261016.zip` (NSA GitHub release `Ghidra_12.2_build`, 2c2cd776…a7be67) and `OpenJDK25U-jdk_x64_windows_hotspot_25.0.5.1_2.zip` (Adoptium, 849d380a…5eb5b). Extracted to `C:\Users\kames\tools\`; zips deleted.
- User env vars set: `GHIDRA_INSTALL_DIR=C:\Users\kames\tools\ghidra_12.2_PUBLIC`, `JAVA_HOME=C:\Users\kames\tools\jdk-25.0.5.1+2`.
- `~/.claude.json` backed up to `C:\Users\kames\SPIDY-backups\2026-12-30-rea-ghidra-setup\.claude.json.bak` (REA also wrote its own `.rea.backup.*.recovery`). `rea setup --client claude-code --yes` added the two env vars to the existing REA registration. REA doctor: Ghidra 12.2 **available**, 10/10 checks healthy.
- Pending owner action: restart Claude Code **as administrator** (option A) so REA's live process tools may be permitted against the UIAccess Skydive process.

## Elevated session (Claude Code run as administrator, owner option A) — 2026-12-30
Evidence bundle: `docs/rea/evidence/stage1-live-admin-01.json`; screenshot `docs/rea/evidence/skydive-idle-composer.png`.
- REA `sample_windows_process` pid 28896 (ev_f594b963…): **now permitted**. Idle: 0 % CPU over 3 s, private 174 MB, WS 24 MB (peak reported WS 414 MB), 2,061 handles, 44 threads (no thread descriptions set), 70 GDI / 82 USER objects.
  Loaded modules — DYNAMICALLY CONFIRMED by REA: `GraphicsCapture.dll` (Windows.Graphics.Capture), H.264 encoders `nvEncMFTH264x.dll` (NVIDIA NVENC MFT), `mfx_mft_h264ve_64.dll` (Intel Quick Sync MFT), `mfh264enc.dll` (Microsoft); `mfcore`, `mfplat`, `mfreadwrite`, `mfmp4srcsnk`; `AudioSes.dll`, `MMDevAPI.dll`, `avrt.dll` (WASAPI + MMCSS); `Magnification.dll`; `UIAutomationCore.dll` (use for reading other apps NOT established); `InputHost.dll`, `TextInputFramework.dll`; `winhttp.dll`, `schannel.dll`; `SkydiveRTC.dll`; WinUI 3 runtime. `nvspcap64.dll` is an NVIDIA overlay hook injected by the NVIDIA driver, not Skydive code.
- REA `observe_native_ui` HWND 1508842 (ev_148c6a58…), read-only: idle composer window "Skydive" (0,−8,1920×240) → `DesktopChildSiteBridge` → `InputSiteWindowClass` → **Button "Control computer"** (AutomationId `Rest`, Invoke, bounds 848,26 224×28) and **Button "Speak to Skydive"** (AutomationId `Mic`, Invoke, bounds 1050,24 24×24). Screenshot: dark pill "Control computer" with a mic glyph; rest transparent.
- REA `observe_native_ui` HWND 1180650 (ev_c3a6fb19…): `OpenAI.Skydive.Overlay` empty pane 817,−5 286×82 (pill glow/hit area).
- Bearing on F-L01-U1 / L02: in L02 the pointer stopped at (1052,34) ≈0.4 s before the transport opened — this point is **on the "Speak to Skydive" mic button** (1050–1074 × 24–48). Consistent with an Invoke of that button; hover vs click is **not verified** (no origin recorder ran in L02). Classifications remain as set by the owner.
- No interaction was performed by Claude: no click, no typing, no session started or closed.

## Ghidra decompilation attempts (REA binary_overview on Skydive.exe, 13.25 MB)
- Attempt 1: `provider_timeout` after the default 330 s startup deadline (ev_c6997b22…).
- Attempt 2 (deadline raised to 2,400 s at runtime): `resource_constraint` — Ghidra reported `java.lang.OutOfMemoryError: Java heap space` (ev_d095d74b…). Ghidra's headless default heap is 2 GB; host RAM 7.7 GB (2.4 GB free at the time).
- Change: REA registration env in `~/.claude.json` now also sets `GHIDRA_HEADLESS_MAXMEM=4G` and `REA_GHIDRA_STARTUP_TIMEOUT_MS=2400000` (backup `C:\Users\kames\SPIDY-backups\2026-12-30-rea-ghidra-setup\.claude.json.before-heap.bak`). Takes effect after a Claude Code restart.
- Function-level static analysis of Skydive.exe: **still NOT AVAILABLE** at this point.

## Ghidra decompilation succeeded (REA still the 10:14 process; heap raised by editing the installed `ghidra_12.2_PUBLIC\support\analyzeHeadless.bat` MAXMEM_DEFAULT 2G→4G, original kept as `.orig`)
- Skydive restarted at some point before this; live PID is now 1572 (was 28896).
- Findings: `docs/rea/STAGE1_DECOMPILE_FINDINGS.md` (D-01…D-10); evidence `docs/rea/evidence/stage1-ghidra-input-01.json`.

Next step to discriminate (planned): idle-hands, silent observation with the loudness meter and observer running, to see whether Skydive opens a session on its own; then the same with a deliberate hover over the top screen edge.

## L04 — typed task "Open Notepad and type: skydive test" — 2026-12-30 12:40–12:42 — owner-approved
Operator: Claude Code, with the owner's explicit approval. Skydive was launched from Start (`OpenAI.Codex_2p2nqsd0c76g0!Skydive`). The task was put into the composer Edit (`AutomationId=TaskText`) through UIA ValuePattern, then Enter. Raw: `L04-input-124056.csv` (LL hooks: injected flag + dwExtraInfo, no key codes) and `L04-observer-124056.jsonl`. OBSERVED IN LIVE APPLICATION:
| t (12:41:…) | Event | Meaning |
|---|---|---|
| 27.776 | key down/up, extra 0 | my Enter (submit) |
| 29.134 | 1 extended key down/up (flags 0x11), random tag | Start menu opened by keyboard, 1.36 s after submit (INFERRED Win key: extended, single) |
| 29.961–30.063 | 6 mouse moves, 20 ms apart, ease-out (502,586 → 1008,398), each with its own random tag | glide ≈100 ms |
| 30.131 / 30.166 | left down, then move + left up with **one shared tag at the same time** | click at (1009,398), 70 ms after the glide, held 35 ms; the release carries a position |
| 30 (process) | Notepad started 12:41:30 | the click opened Notepad from Start |
| 36.785 | 1 key down/up | (key unknown) |
| 37.896–37.982 | down, down, up, up | a chord (INFERRED Ctrl+N: Windows 11 Notepad restored an old tab, and a new tab appeared) |
| 38.468–38.999 | 12 key down/up pairs, **all with one tag** | "skydive test" typed in 2 bursts (8 keys, 323 ms pause, 4 keys), ≈20 ms per key, 1 ms down→up |
| 39.535 | 1 mouse move to (451,605), new tag | pointer put back in **one jump**, 0.5 s after the last key |
| 39.6 | "Stop Skydive" button gone from the composer | session over; about 12 s from submit to done |
Notepad title went `*skydive` → `*skydive test`. Cleanup: that tab was closed with "Don't save", then the Notepad Skydive started was closed. Skydive stayed running and idle.

**Corrections to Stage 1 (D-03):** live tags are random 32-bit values **per SendInput call** (the typing burst shares one tag; the move and release of the click share one tag). The 0xB4xxxxxx/0xCxxxxxxx ranges read from the decompile were not seen in this run.


## L05 / L05b — mouse: Skydive draws in Paint — 2026-12-30 14:20–14:45 — owner-approved
Operator: Claude Code with the owner's approval; the owner typed the final task. Raw: `L05-input-142359.csv` (only my own stray keys), `L05b-input-143637.csv`, `L05b-observer-143637.jsonl`.

**My mistakes during L05 (recorded so they are not mistaken for Skydive behaviour):**
- 14:24:03: my Enter went to the collapsed composer pill. Nothing visible happened.
- 14:25:35: one injected key coincided with my UIA Invoke on the composer. It is unexplained.
- 14:25:53: my injected Enter did not submit (in L04 it did). The owner pressed Enter on the real keyboard.
- The 600 s recorders had expired at 14:33:59. The first run (a rectangle, Paint started 14:35:33) was therefore **not recorded**, and I closed that Paint with "Don't save".
- The recorders were restarted for 1800 s (L05b). The composer had collapsed again and lost its text. The owner then typed **"draw a home"** themselves.

**L05b, OBSERVED IN LIVE APPLICATION (input-origin recorder; moves are coalesced to ≥20 ms):**
| Measure | Skydive |
|---|---|
| Active | 14:43:20 → 14:45:11 (≈111 s); **0 hardware events** in that time |
| Events | 566 moves, 107 left clicks, 176 key presses (key codes are not recorded) |
| Clicks (84) | held 33–36 ms; every release carries a position (move + up in one call); 5 double-click pairs |
| Drags (23) | straight strokes of 11–139 ms with 1–5 intermediate moves (≈4–5 px/ms); down and up carry different tags |
| Glides (99) | median 88 ms, max 159 ms even over 1,746 px; 5–7 steps ≈27 ms apart |
| Move → press | median 33 ms, p90 53 ms |
| Modifiers | no key was held during any drag or press (checked: 0 keydowns while the button was down) |
| Probe moves | no zero-distance probe moves seen (decompile D-04 has one; not observed here) |

Result: Paint saved `Documents\Skydive\Home.png` (13,118 bytes, 900×450) at 14:45:11. It shows a filled house with a roof, chimney, two windows, a door, a sun, a tree, a path, sky and grass. Skydive therefore also saved the file. INFERRED: most of the 176 key presses were the file name and Save-As keys. The Paint window was left open behind other windows; I closed it after the analysis, and the saved file was kept, not touched.
