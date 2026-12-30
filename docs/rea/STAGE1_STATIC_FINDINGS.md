# Stage 1 — Skydive static forensic findings (REA)

Date: 2026-12-30 · Investigator: Claude Code (Opus 5.5) with REA MCP tools · Machine: owner's Windows 11 laptop.
Scope: the **real installed** ChatGPT desktop app (package `OpenAI.Codex` 26.1218.14179.0) and its bundled Skydive component.
Nothing was modified, patched, injected or decrypted. No tokens, cookies or chat content were read.
Evidence bundle: `docs/rea/evidence/stage1-static-01.json` (REA export, 11 records). Filtered string list: `docs/rea/evidence/skydive_exe_keyword_strings.txt`.

Labels: **CONFIRMED BY REA** = shipped-artifact fact from an REA tool · **OBSERVED IN LIVE APPLICATION** · **INFERRED** · **UNKNOWN**.
A static fact proves that code/strings ship in the binary, **not** that a path runs in every session.

## S-01 Installation identity — OBSERVED IN LIVE APPLICATION
| Item | Value |
|---|---|
| Host app | `C:\Program Files\WindowsApps\OpenAI.Codex_26.1218.14179.0_x64__2p2nqsd0c76g0\app\ChatGPT.exe` (Electron/Chromium 159, `owl` shell) |
| Skydive binary | `app\resources\skydive\Skydive.exe` (13,895,984 B, SHA-256 `ece36075…09f60ee`) |
| RTC library | `app\resources\skydive\SkydiveRTC.dll` (10,467,120 B, SHA-256 `139267d6…b4b251e`) |
| Older app also installed | `OpenAI.ChatGPT-Desktop` 1.2026.190 ("ChatGPT Classic") — has no Skydive |
| Launch alias | `%LOCALAPPDATA%\Microsoft\WindowsApps\openai-skydive-taskbar.exe` (package.json `codexSkydiveExecutionAlias`) |
| Account state | Enabled. First onboarding 2026-12-30T03:31:36Z, setup complete (`skydive.bundledSetupComplete=true`) |
| Server model option | one option: label "Default", caption "For everyday work", slug `sd-fast` (from `com.openai.skydive.windows.plist` `skydive.startupModels`). This is a server route name; the underlying model is **UNKNOWN** |
| Launcher input mode | `voiceWithEditor` |
| Running process | `Skydive.exe` PID 28896 since 09:01:34; 3 top-level windows: `WinUIDesktopWin32WindowClass` "Skydive" (1920×240 at top edge), `OpenAI.Skydive.Overlay` (286×82), hidden `OpenAI.Skydive.Taskbar.*` |
| Accessibility | UIA exposes no named descendants (XAML uses `AutomationProperties.AccessibilityView="Raw"` on overlay surfaces) |
| Module list | Not readable from a normal process (access denied; consistent with UIAccess) — **NOT ACCESSIBLE** |

## S-02 Technology stack — CONFIRMED BY REA
- `inspect_desktop_application` (ev_a3987ca4…): native executable, no managed/Electron runtime in `skydive\`.
- `inspect_pe_imports` Skydive.exe (ev_2ab18cf1…): 95 DLLs / 2,278 imports including `swiftCore`, `swift_Concurrency`, `Foundation*`, `swiftDispatch`, `swiftObservation` → **Swift on Windows**; `Microsoft.WindowsAppRuntime.dll` + WinUI 3 XAML → **WinUI 3 UI**.
- Electron host bundle (`app.asar`, `.vite/build/early-bootstrap-601-*.js`): resolves `process.resourcesPath/skydive/Skydive.exe`, talks to it over a named pipe `\\.\pipe\codex-skydive-<random hex>` with newline-delimited JSON (`sequence`, `open`, `handoff`, settings `sections`), passes env `CODEX_HOME`, `CODEX_CLI_PATH`, `SKYDIVE_SETTINGS_SOCKET/TOKEN`. Internal codename strings "Hyperdrive" are relabelled to "Skydive".
- Feature gate: per-account Statsig gate `codex-app-skydive`; Windows needs UIAccess (`ERR_SKYDIVE_NON_SYSTEM_VOLUME` dialog when installed off the system drive).

## S-03 Real-time transport — CONFIRMED BY REA
- `SkydiveRTC.dll` exports (ev_8047aa30…): `skydive_rtc_create_v3/v4/v5`, `offer`, `answer`, `try_answer`, `generate_certificate`, `audio_v2`, `audio_ready`, `video`, `configure_video`, `video_bitrate`, `admit_video`, `finish_video`, `video_result`, `take_keyframe_request`, `send_v2`, `buffered_bytes`, `statistics_v2..v4`, `watch_reservation`, `unwatch_reservation`, `opening_v1`, `ready`, `destroy`. Skydive.exe imports 21 of them.
- Strings: `https+skydive-v1://chatgpt.com/realtime/sd`, `session.created`, `data_channel_open_to_session_created_ms`, `tool.result.submit`, "Tool not declared by Skydive.", "Skydive session.created did not match the WebRTC answer."
- **Conclusion:** a WebRTC peer connection (SDP offer/answer over HTTPS via WinHTTP, DTLS certificate, data channel for JSON events) to a ChatGPT realtime endpoint carries microphone audio, screen video and tool events. CONFIRMED that the code ships; per-session use must be shown live (UDP endpoints appear only during a session — see live log).

## S-04 Audio path — CONFIRMED BY REA (internals of the remote model UNKNOWN)
- Imports `MMDevAPI` (ordinal 17 = ActivateAudioInterfaceAsync), WASAPI strings: "Open the default microphone", "Watch the default microphone", "The microphone disconnected…", "Timed out starting the microphone.", "Windows could not verify microphone timing…", `MicrophoneClientClock`, `FreshMicrophoneRequired`, `MicrophoneSpectrumWindows`, "Microphone muted", `VAD\Process_Loopback`.
- Encoding: statically linked **Opus** (`external/opus+/silk|celt/*`), setting `opusPacketMilliseconds`, `microphoneVolume`; functions `sendTimedModelPCM(to:)`, `takeModelAudio(allowDurable:)`.
- Back-pressure: "The model has not consumed its audio for too long. Reconnect to continue.", "TC has not consumed 30 seconds of microphone audio."
- Persistence: SQLite table `context_input_media(run_id, kind, input_sequence, decoder_start, audio_frames)`; setting "Include microphone in recordings".
- `native\dictation-ducking.exe` in the host app (ducking other audio during dictation).
- **Conclusion:** microphone audio is captured locally, Opus-encoded and **streamed to the remote model**; no local speech-recognition engine or model file ships in `skydive\`. Whether the server transcribes first or consumes audio natively is **UNKNOWN** (no static artifact settles it). Exact sample rate/frame size: Opus decoder accepts 8–48 kHz; the configured rate is **UNKNOWN**.

## S-05 Screen/vision path — CONFIRMED BY REA
- WinRT `Windows.Graphics.Capture` (`Direct3D11CaptureFramePool`, `GraphicsCaptureSession` 1–6) and DXGI Desktop Duplication (`AcquireNextFrame`, `DXGI_OUTDUPL_POINTER_SHAPE_INFO`, "Save the cursor-free desktop", "Read desktop pointer shape").
- Hardware encode: `MFTEnumEx`, `MFCreateDXGISurfaceBuffer`, `MFCreateDXGIDeviceManager`, `H264EncoderWindows`, `H264Profile`, "Set hardware video bitrate", "Set video frame rate", settings `displayFrameRate`, `CaptureFrameRate`.
- Model video control: `ModelVideoSource`, `ModelVideoCadence`, `ModelVideoBudget`, `permitsSendingRawFrame(capturedAt:)`, `webrtc_frame_timestamp_ns`, `TransceiverFrameMetadata`, `peer_keyframe_requested`, "The model has fallen too far behind the video. Disconnect and reconnect.", "Remote video exceeded the model queue."
- Display policy: "Skydive shares the display under your pointer."; "The pointer changed displays. Wait for a fresh picture."
- Privacy: `SetWindowDisplayAffinity` (own overlays/drawings excluded from capture: "Could not exclude this drawing from capture."), consent text "Skydive sends a live view of your screen to OpenAI and can click and type across apps…", Windows privacy deep link `ms-settings:privacy-graphicscaptureprogrammatic`.
- **Conclusion:** the screen is sent as a **continuous hardware-encoded H.264 video track**, with per-frame timestamps and a model-side consumption queue — not periodic screenshots. The string "Sent model input packet; first frame and at most one frame per second." belongs to *drawing diagnostics* tracing, not to the main video feed. Frame rate/bitrate values are **UNKNOWN** until measured live.

## S-06 Action execution — CONFIRMED BY REA
- Input APIs imported: `SendInput`, `SetCursorPos`-free design using `GetPhysicalCursorPos`/`GetCursorInfo`, `SetWindowsHookExW`/`CallNextHookEx` (low-level hooks), `GetLastInputInfo`, `GetCurrentInputMessageSource`, `GetMessageExtraInfo` (distinguish injected vs physical input), `GetAsyncKeyState`, `MapVirtualKeyExW`, `VkKeyScanExW`, `ToUnicodeEx`, clipboard (`OpenClipboard`/`SetClipboardData`), `WindowFromPoint`, `ChildWindowFromPointEx`, `SetForegroundWindow`, `AllowSetForegroundWindow`, `RegisterHotKey`, `SetWinEventHook`, `MagShowSystemCursor`.
- Command language (model → client) is **line-oriented text**: `move X,Y [SPEED]`, `scrollDY[,DX]` ("Positive DY scrolls up"), drag = hold + timed move + release, `circle CX,CY,R [COLOR] [fill COLOR] [stroke COLOR] [width N] [id NAME]`, `confirm cancel`. "If a command fails, later lines are skipped and earlier commands may have taken effect. Hyperdrive attempts to release held input."
- Coordinates: "Drawing sizes use picture pixels, the same units as click coordinates." → model clicks in **frame (picture) pixel space**, client maps to desktop.
- Pre-action verification messages: "Windows did not acknowledge pointer movement. Move the pointer again before sending input.", "Windows changed the pointer recipient.", "Place the pointer over a window before scrolling.", "Focus the window under the pointer before scrolling.", "Another window has mouse capture…", "An elevated window blocked input…", "Annotation changed. Check a fresh picture before clicking.", "The pointer is outside the selected display."
- Cursor: own model cursor overlay (`CUACursor.tiff`, `SkydiveCursorFlight`, `TimedPointerMove`, `CursorSpeed` preset "Cursor speed preset at session start is …", interpolated path), settings `skydive.cursorSpeed`, `pointerQuietPeriodMilliseconds`, `clickQuietPeriodMilliseconds`, `ClickPausePillWindows`.
- Review gate: "A review is pending. Click or press a key when ready, or use confirm cancel to dismiss it."

## S-07 Annotations — CONFIRMED BY REA
`DrawingOverlayWindows`, `DesktopDrawingCanvas`, ink tools, `circle …`, unique drawing IDs, `annotations.clear`, glass annotations with a close button, drawings excluded from capture.

## S-08 Task state, memory, settings — CONFIRMED BY REA
- Local SQLite: tables `tasks(id,title,state,reason,hidden,origin_cursor,…)`, `history_sessions`, `history_entries`, `context_windows`, `history_typed_requests`, `history_message_chunks`, `context_input_media`; files `memory.md`, `preferences.md`; messages `memory.attachment.*`, `memory.history.*`, "Reset Skydive's memory", "Permanent memory can hold at most …", "Skydive application context exceeds the server’s 32,768-byte limit. Try shortening your custom instructions.", "User's custom instructions:".
- Steering: `SessionSteering`, `VoiceInstruction`, "The voice task cannot accept another instruction."
- Settings strings: "Keep focus in Skydive" ("Typing stays in Skydive until you click elsewhere."), Cursor speed, Model speed ("Applies next time you stop Skydive."), Custom instructions, "Include microphone in recordings", Stop shortcut, "Stop Skydive and Hide Composer".

## Known limits of the static pass
- No decompilation of Swift code was done (Ghidra/other provider not opened); function-level control flow is **UNKNOWN**.
- Server-side planning, prompts and model identity are **NOT ACCESSIBLE**.
- Runtime confirmation of every item above requires the live experiments in `docs/rea/live/`.
