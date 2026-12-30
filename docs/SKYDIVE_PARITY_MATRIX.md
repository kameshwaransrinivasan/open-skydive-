# Skydive ↔ SPIDY Parity Matrix (Stage 2)

Date 2026-12-30. SPIDY status = the 82-feature acceptance matrix (28 Dec) plus the final reports of 29 Dec. Skydive column = Stage 1 evidence: [REA] static/live REA, [Ghidra] decompiled (docs/rea/STAGE1_DECOMPILE_FINDINGS.md), [LIVE] live experiments. All 82 IDs are preserved; Skydive-only features use SKD-EXT ids.
Parity values: AT PARITY · SPIDY AHEAD · PARTIAL · GAP (→ backlog id) · DIFFERENT BY DESIGN (owner constraints: local Qwen3.5-2B, local STT, no video model) · NO SKYDIVE EVIDENCE.

| ID | Feature | SPIDY status | Skydive equivalent (evidence) | Parity | Backlog |
|---|---|---|---|---|---|
| VOI-01 | Live Microphone Input | TESTED | WASAPI mic, Opus, streamed to remote model [REA] | DIFFERENT BY DESIGN (SPIDY local STT) |  |
| VOI-02 | Real-Time Voice | TESTED | Continuous realtime audio stream [REA] | DIFFERENT BY DESIGN |  |
| VOI-03 | Natural Language Commands | TESTED | Spoken request summarised into task (`source=spoken_summary`) [LIVE] | AT PARITY (function) |  |
| VOI-04 | Early Action Execution | TESTED | Acts during speech not established [UNKNOWN] | SPIDY AHEAD / UNKNOWN |  |
| VOI-05 | Voice Interruption | TESTED | Stop shortcut; "Stop Skydive and Hide Composer" [REA] | AT PARITY |  |
| VOI-06 | Voice Follow-up | TESTED | `SessionSteering`, `VoiceInstruction` [REA] | AT PARITY |  |
| VOI-07 | Microphone Mute | TESTED | "Microphone muted" [REA] | AT PARITY |  |
| VOI-08 | Voice Session Control | IN PROGRESS | Pill "Speak to Skydive" + shortcut; no wake word found [REA/LIVE] | GAP (SPIDY: live false-wake retest pending) | GB-08 |
| TXT-01 | Text Commands | TESTED | Composer editor mode `voiceWithEditor` [LIVE] | AT PARITY |  |
| TXT-02 | Text Follow-up | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| TXT-03 | Voice-to-Text Switching | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| TXT-04 | Text-to-Voice Switching | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| TXT-05 | Live Task Steering | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| TXT-06 | Natural Language Understanding | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| SCR-01 | Screen Capture | TESTED | WGC + DXGI duplication [REA] | AT PARITY (function) |  |
| SCR-02 | Live Screen Video | BLOCKED | Continuous H.264 video to remote model [REA] | DIFFERENT BY DESIGN (no video model allowed); SPIDY uses timed frames | GB-09 |
| SCR-03 | Visual Understanding | TESTED | Remote multimodal model [INFERRED] | DIFFERENT BY DESIGN |  |
| SCR-04 | UI Element Recognition | TESTED | UIAutomationCore loaded; use for other apps UNKNOWN | SPIDY AHEAD (UIA tree is primary) |  |
| SCR-05 | Screen Change Understanding | TESTED | "Waiting for a fresh picture after user input"; "Annotation changed…" [REA] | GAP (fresh observation after person input not enforced at helper level) | GB-05 |
| SCR-06 | Time-Aware Observation | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| SCR-07 | Real-Time Visual Feedback | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| SCR-08 | Cross-Application Understanding | TESTED | Display under pointer; multi-display peek [REA] | AT PARITY (multi-monitor report) |  |
| CMP-01 | Mouse Control | TESTED | Tagged SendInput, per-action hook ack 0.5 s [Ghidra D-03..D-06] | GAP (no per-action delivery ack) | GB-02 |
| CMP-02 | Cursor Control | TESTED | GetPhysicalCursorPos re-assert, back-off 10→500 ms; own cursor; pointer restored [Ghidra D-06, D-08; LIVE L01] | GAP (click does not verify cursor reached target) | GB-01 |
| CMP-03 | Clicking | TESTED | Move+button batched; button state verified; release polled [Ghidra D-06] | GAP (button state not verified) | GB-01 |
| CMP-04 | Typing | TESTED | Typing burst <0.5 s [LIVE] | AT PARITY |  |
| CMP-05 | Scrolling | TESTED | "Place/Focus the pointer over a window before scrolling" [REA] | AT PARITY (RequirePoint) |  |
| CMP-06 | Application Navigation | TESTED | Opens apps via Start/Search keyboard [LIVE] | AT PARITY (different method) |  |
| CMP-07 | Cross-App Execution | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CMP-08 | Automated Editing | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CMP-09 | Task Execution | TESTED | Line-based command language; failing line skips the rest [REA] | AT PARITY |  |
| VIS-01 | Screen Overlay | TESTED | Overlay excluded from capture (SetWindowDisplayAffinity) [REA] | AT PARITY (setContentProtection) |  |
| VIS-02 | Text Overlay | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-03 | Drawing | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-04 | Annotations | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-05 | Circle Highlight | TESTED | `circle CX,CY,R …` [REA] | AT PARITY |  |
| VIS-06 | Pointer Guidance | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-07 | Visual Explanation | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-08 | Custom Text Colour | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-09 | Custom Background Colour | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-10 | Clear Drawings | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-11 | Clear Pointers | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| VIS-12 | Clear Notes | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| COL-01 | Live Steering | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| COL-02 | Instant Feedback | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| COL-03 | Task Refinement | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| COL-04 | Task Redirection | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| COL-05 | Voice Steering | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| COL-06 | Text Steering | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| COL-07 | Human-Agent Collaboration | TESTED | Review gate; takeover; release held input [REA] | AT PARITY |  |
| COL-08 | Real-Time Iteration | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CTRL-01 | Stop Button | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CTRL-02 | ESC Emergency Stop | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CTRL-03 | Mouse Takeover | TESTED | Untagged mouse input = takeover [Ghidra] | AT PARITY (8 px jitter filter) |  |
| CTRL-04 | Keyboard Takeover | TESTED | Untagged keyboard input = takeover; held-key snapshot [Ghidra D-11] | PARTIAL (held-key snapshot only for modifiers) | GB-06 |
| CTRL-05 | Automatic Resume | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CTRL-06 | Session Minimize | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CTRL-07 | Session Reopen | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CTRL-08 | Microphone Control | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| CTRL-09 | Session Exit | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| SET-01 | Custom Instructions | TESTED | Custom instructions ≤ 32,768 B [REA] | AT PARITY |  |
| SET-02 | Keyboard Shortcut Customization | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| SET-03 | Mouse Speed | TESTED | `skydive.cursorSpeed` [REA] | AT PARITY |  |
| SET-04 | Action Speed | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| SET-05 | Model Speed | TESTED | Model speed setting [REA] | AT PARITY |  |
| SET-06 | Keep Focus | TESTED | "Keep focus in Skydive" [REA] | AT PARITY |  |
| SET-07 | Memory Settings | TESTED | memory.md / preferences.md [REA] | AT PARITY |  |
| SET-08 | Reset Memory | TESTED | "Reset Skydive's memory" [REA] | AT PARITY |  |
| SAF-01 | Real-Time Safety Monitoring | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| SAF-02 | Unsafe Action Blocking | TESTED | Elevated window blocks input; reported [REA] | AT PARITY |  |
| SAF-03 | Action Intervention | TESTED | "Windows changed the pointer recipient" [REA] | AT PARITY (RequirePoint off_target) |  |
| SAF-04 | User Priority | TESTED | Untagged input = person [Ghidra D-03] | AT PARITY (fixed tag; nonce optional) | GB-03 |
| SAF-05 | Sensitive Action Review | TESTED | "A review is pending…" [REA] | AT PARITY |  |
| SAF-06 | Pre-Action Pause | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| SAF-07 | User Approval | TESTED | Approval UI accepts only hardware mouse, no tag [Ghidra D-12] | GAP (injected click can reach SPIDY panel when bound=0) | GB-04 |
| SAF-08 | Emergency Stop | TESTED | Stop shortcut; held input released [REA] | AT PARITY |  |
| SAF-09 | Permission Management | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| PRI-01 | Screen Video Privacy | TESTED | Screen video sent to OpenAI while connected, incl. idle sessions [REA/LIVE] | SPIDY AHEAD (local only) |  |
| PRI-02 | Microphone Audio Privacy | TESTED | Mic audio streamed while connected [REA] | SPIDY AHEAD (local only) |  |
| PRI-03 | No App Data Model Training | TESTED | Server-side; UNKNOWN | SPIDY AHEAD (no cloud) |  |
| PRI-04 | Screen Permission Control | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |
| PRI-05 | Microphone Permission Control | TESTED | No specific Skydive evidence found | NO SKYDIVE EVIDENCE |  |

## Skydive-only features (SKD-EXT)

| ID | Feature | SPIDY | Decision | Backlog |
|---|---|---|---|---|
| SKD-EXT-005 | Tagged input (live L04: fresh random tag per SendInput call) with hook acknowledgement | per-call random tags with event budget + 500 ms ack (GB-02) | ADOPTED | GB-02, round 3 |
| SKD-EXT-010 | Mouse input: physical button-state check, MOVE_NOCOALESCE, press/release with position, drags as straight strokes (D-06, L05b) | M1–M4 in Helper.cs | ADOPTED | GB-15, round 4 |
| SKD-EXT-011 | Draws in drawing apps (L05b: "draw a home" in Paint, saved Home.png) | `draw` intent, `#N@x,y` canvas points, canvas listed, no redraw, finish when drawn; outline only, no fill or save | PARTIAL | GB-14, round 4 |
| SKD-EXT-007 | Real cursor hidden, own cursor, pointer restored after task | real cursor moves; companion pointer | ADOPT restore-pointer only | GB-07 |
| SKD-EXT-008 | Approval UI accepts hardware input only | not enforced | ADOPT | GB-04 |
| SKD-EXT-009 | Pre-click checks: recipient changed, elevated window, annotation changed, display changed | approval re-binding (recipient, screen), monitor checks; elevated window added | ADOPT elevated-window check | GB-12 |
| SKD-EXT-012 | Idle connected session streaming to cloud | n/a | REJECT (privacy; local only) | — |
| SKD-EXT-013 | Automatic reconnect | n/a (no remote session) | NOT APPLICABLE | — |
| SKD-EXT-014 | Launch apps via Start/Search | SPIDY opens by name | NOT NEEDED | — |
| SKD-EXT-016 | Held-key snapshot / stuck-key release at hook start | modifiers only | ADOPT | GB-06 |
| SKD-EXT-003 | Continuous H.264 video to a model | timed frames to Qwen3.5-2B | DIFFERENT BY DESIGN | GB-09 (doc only) |

## Summary

82 features mapped. Gaps found that are justified by Stage 1 evidence and fit the constraints: GB-01…GB-08 (see IMPLEMENTATION_GAP_BACKLOG.md). No feature regresses; SPIDY is ahead on privacy (PRI-01…03) because nothing leaves the computer.
