# Skydive forensic investigation, with REA

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** Its findings about Skydive (F01–F27) are unaffected. Where it compares with SPIDY, Gemini, Parakeet / speech-to-text and early action no longer exist in 0.3.0.

23 December 2026. Engine: **REA 7.2.0**, the real installed engine (`%LOCALAPPDATA%\Slipstream\engines\rea`), driven by SPIDY COMPUTER's own `Rea` class over MCP. Repeat it with `npx vitest run tests/integration/skydive-rea.test.ts`.

**What was looked at, and how.** Only public pages, in REA's private headless Chrome 159 with an empty profile, so no signing in and no account data. No OpenAI source code, private interface or installed ChatGPT app was looked at: the app is not installed here, and inspecting it was not authorised. No bot check was bypassed. Every evidence ID below is a real REA ID, from `test-results/rea-skydive/*/investigation.json` and `evidence.json`.

**How to read the labels**

| Label | Meaning |
|---|---|
| **DIRECTLY OBSERVED** | REA's own record contains it: the accessibility tree from `inspect_web_page`, or the screenshot |
| **PUBLICLY DOCUMENTED** | Stated on an official OpenAI page that REA could not load. It was read with an ordinary web fetch the same day and is **not** REA evidence. |
| **INFERRED** | Concluded from the above. Not stated anywhere. |
| **UNKNOWN** | Not stated publicly |
| **NOT ACCESSIBLE** | It exists, but REA could not obtain it |

## Targets and REA's results

| # | Target | REA investigation | REA result | Evidence IDs | Label |
|---|---|---|---|---|---|
| T1 | learn.chatgpt.com/docs/features/skydive | `rea-my08qyni-c42454` | Full page. Accessibility tree, 93 resources, bundle analysis (12 inferences), screenshot. | page `ev_1c38ad5f…bd345`, bundle `ev_b53fa3a4…bffec`, screenshot `ev_81b3be61…3fea` | DIRECTLY OBSERVED |
| T2 | openai.com/index/meet-skydive/ | `rea-my08pvia-642cf4` | **Cloudflare "Verify you are human" page.** URL `?__cf_chl_rt_tk=…`, 2 resources, no article. | page `ev_f5369c67…c259`, screenshot `ev_89d812f9…2e4e` | NOT ACCESSIBLE to REA. Read with a web fetch: PUBLICLY DOCUMENTED. |
| T3 | help.openai.com/en/articles/20001745-… | `rea-my08s222-c44a09` | **Cloudflare bot check**, as for T2 | page `ev_7b120b08…c8c6`, screenshot `ev_73eb3ab0…aef8` | NOT ACCESSIBLE to REA. Read with a web fetch: PUBLICLY DOCUMENTED. |
| T4 | youtube.com/watch?v=PTuBIC_1tmc | `rea-my08t3up-e3cd71`, then `rea-my08xckj-3d81e3` | First run: the page record was over REA's 10 MB stdio budget, and the bundle analysis timed out. Second run, after SPIDY's fix (below): a lighter page record worked. Title "Meet Skydive in ChatGPT", OpenAI channel, 2:19, description "You speak. Skydive does." | page `ev_ba74f70b…ccfcd`, screenshot `ev_bc661e67…fd56` | Page metadata DIRECTLY OBSERVED. **Video contents NOT ACCESSIBLE**: REA has no tool that watches a video. |

The full IDs are in `test-results/rea-skydive/summary.json`. The readable text REA recorded for each page, each line tagged with REA's node ID, is in `test-results/rea-skydive/{learn,blog,help,demo}-page-text.md`. `scripts/rea-evidence-text.mjs` produces it from REA's own `evidence.json`.

**Defect found and fixed in SPIDY COMPUTER during this investigation.** REA failed on heavy pages such as video sites: the response went over its budget, or it timed out. `src/main/engines/rea.ts` now retries `inspect_web_page` once at summary detail, without script sources. It retries `analyze_web_bundle` only after a budget overflow, because after a timeout REA still holds its reservation for that page. T4 shows the effect.

## Findings

Each finding states where its evidence is. For T1, the location is REA's evidence record plus the accessibility node ID. "Relevance" is the SPIDY feature ID it bears on.

| ID | Target | Feature | Evidence ID · location | Observation (quoted) | Technical interpretation | Confidence | Limitations | Relevance |
|---|---|---|---|---|---|---|---|---|
| F01 | T1 | Product, voice and text | `ev_1c38ad5f…` node 264 | "Tell it what you want to do by speaking or typing, and watch it work across apps in real time. Skydive can show text, add annotations, and draw directly on your screen." | One interface for both voice and typing, plus on-screen drawing | DIRECTLY OBSERVED | Marketing description | VOI-03, TXT-01, VIS-01…04 |
| F02 | T1 | Live video, real-time voice, early action | `ev_1c38ad5f…` node 266 | "In voice mode, Skydive sees live video of your screen and hears audio from your microphone in real time. It can start clicking, typing, or scrolling while you're still talking." | Continuous screen and audio input to the model while acting | DIRECTLY OBSERVED (the claim) / INFERRED (the mechanism) | The transport is not described here; see F20 | SCR-02, VOI-02, VOI-04 |
| F03 | T1 | Platform | node 271 | "…on Windows 10 version 2004 (build 19041) or later, including Windows 11." | Windows support from 2004 | DIRECTLY OBSERVED | | WINDOWS_COMPATIBILITY |
| F04 | T1 | Model speed | node 274 | "Default model speed is available on Pro 100, Pro 200, and Pro 500. Fastest is available only on Pro 500." | Two speed tiers, depending on the plan | DIRECTLY OBSERVED | | SET-05 |
| F05 | T1 | Permissions | node 303, node 305 | "allow ChatGPT to record your screen and control your Mac" · "Allow microphone access the first time you use voice. You don't need it to type." | Separate permissions for screen, control and microphone; the microphone is optional | DIRECTLY OBSERVED | The Mac wording; T1 shows no Windows permission flow | SAF-09, PRI-04, PRI-05 |
| F06 | T1 | Voice session control | node 309, node 335 | "To stop listening, select the waveform." · "Press the waveform to end the voice connection." | Voice is a session that is explicitly opened and closed | DIRECTLY OBSERVED | | VOI-08, CTRL-08 |
| F07 | T1 | Reopen shortcut | node 313 | "To reopen Skydive, use the keyboard shortcut shown in Settings → Integrations → Skydive." | A global shortcut reopens it | DIRECTLY OBSERVED | | CTRL-07, SET-02 |
| F08 | T1 | Background listening | node 348 | "Time spent listening in the background counts toward your usage, even when you're silent." | The microphone stays open between utterances | DIRECTLY OBSERVED | Billing does not apply to SPIDY | VOI-02 |
| F09 | T1 | Steering and interruption | node 354 | "you can interrupt and steer it during any action. If you change your mind, keep talking and tell it what to do differently." | New input pre-empts the current step | DIRECTLY OBSERVED | | COL-01…08, VOI-05, VOI-06, TXT-05 |
| F10 | T1 | Voice to text, Keep Focus | node 356 | "You can type follow-up instructions while Skydive works in other apps, even if you started with voice. If you switch focus to another app, select the Skydive text box again…" | Typing joins a voice-started session; the text box keeps focus | DIRECTLY OBSERVED | | TXT-02, TXT-03, SET-06 |
| F11 | T1 | Takeover, resume, Stop, Esc | node 359 | "Move your mouse or start typing in another app to take over. Skydive can resume when you pause. Stop cancels the current action. You can also stop Skydive by pressing Esc twice within one second. On Windows, do this outside the Skydive text box." | Physical input pre-empts the agent; it resumes on idle; a double-Esc kill switch | DIRECTLY OBSERVED | | CTRL-01…05, SAF-04, SAF-08 |
| F12 | T1 | Settings | nodes 370, 377, 380, 385, 387 | "Change the keyboard shortcut" · "Custom instructions. Select Edit…" · "Mouse speed. Choose a slower speed…" · settings mock-up: "Model speed … Fastest · Mouse speed Fast · Keep focus in Skydive — Type to Skydive while it controls your apps · Automatic · Memory — Reset Skydive's memory" | The settings set is: shortcut, custom instructions, model speed, mouse speed, keep focus, reset memory | DIRECTLY OBSERVED | The mock-up is an illustration | SET-01…08 |
| F13 | T1 | Use cases | node 412 | "Format a spreadsheet, adjust a design, or organize your calendar." | Editing across complex apps | DIRECTLY OBSERVED | | CMP-07, CMP-08 |
| F14 | T4 | Demo | `ev_ba74f70b…` | Title "Meet Skydive in ChatGPT", 2:19; "You speak. Skydive does." | The official demo exists | DIRECTLY OBSERVED (metadata) | **The video was not watched.** REA has no video tool, and viewer comments were deliberately not used. | — |
| F15 | T2 | Safety monitoring | web fetch | Safeguards "are able to check what Skydive is about to say or do in real time"; one "can block the response or stop the action before it happens" | Real-time action screening and blocking | PUBLICLY DOCUMENTED | Not REA evidence | SAF-01, SAF-02, SAF-03 |
| F16 | T2 | Pause before an action | web fetch | It may "pause for a few seconds before taking certain actions", such as sending a message or permanently deleting files | A pause before sensitive actions | PUBLICLY DOCUMENTED | Not REA evidence | SAF-05, SAF-06 |
| F17 | T2 | User priority | web fetch | "Skydive will always prioritize user inputs over agent inputs" | Human input wins | PUBLICLY DOCUMENTED | Not REA evidence | SAF-04 |
| F18 | T2 | Drawing colours | web fetch | "just ask Skydive to change the color of the background or text" | Overlay colours can be changed | PUBLICLY DOCUMENTED | Not REA evidence | VIS-08, VIS-09 |
| F19 | T2 | Stop | web fetch | Stop and exit by "clicking the on-screen stop button", "hitting the escape key twice", or the same shortcut that starts a session | Three ways to stop | PUBLICLY DOCUMENTED | Not REA evidence | CTRL-01, CTRL-02, CTRL-09 |
| F20 | T2 | Architecture | web fetch | Built on the "GPT‑6 model family". It "sends a live video feed of the entire desktop", and the voice goes into the model as a stream of audio tokens. | A native, streaming, multimodal model with no separate STT | PUBLICLY DOCUMENTED | Not REA evidence; there are no internals beyond this | SCR-02, VOI-02 |
| F21 | T2 | Privacy | web fetch | It does not save screen images, video or microphone audio. A transcript, a text summary of the screen and an action record are kept if safety checks flag a concern. | No media is kept; some text may be | PUBLICLY DOCUMENTED | Not REA evidence | PRI-01, PRI-02 |
| F22 | T3 | No training | web fetch | "We do not retain any video or audio data from the Skydive app, and we do not train on any data from the Skydive app." | No training on app data | PUBLICLY DOCUMENTED | Not REA evidence | PRI-03 |
| F23 | T3 | Clearing drawings | web fetch | Ask Skydive to clear "a pointer, drawing, or note", or hover over a drawing and select the X in its upper-left corner | Clearing per kind, and per drawing | PUBLICLY DOCUMENTED | Not REA evidence | VIS-10, VIS-11, VIS-12 |
| F24 | T3 | Takeover nuance | web fetch | "Moving your mouse or typing can pause Skydive, but some actions may continue." "When you stop moving your mouse, Skydive may take control of the pointer again." | Takeover is best-effort, and resuming is automatic | PUBLICLY DOCUMENTED | Not REA evidence | CTRL-03, CTRL-05 |
| F25 | T3 | Action speed | web fetch | "Deliberate, Balanced (default), or Fast". "Changing Action speed doesn't change Model speed." | Action speed and model speed are separate settings | PUBLICLY DOCUMENTED | Not REA evidence | SET-04, SET-05 |
| F26 | T3 | Mute | web fetch | "To type without Skydive listening… select the microphone icon to mute it." | Mute is separate from ending the voice session | PUBLICLY DOCUMENTED | Not REA evidence | VOI-07, CTRL-08 |
| F27 | T3 | Esc caveat | web fetch | "If you see a blinking cursor in the text field, use Stop instead, since pressing Esc there can clear your draft." | Esc inside the text box edits the draft | PUBLICLY DOCUMENTED | Not REA evidence | CTRL-02 |

## The 20 areas

1. **Product overview.** A floating interface that turns spoken or typed words into actions across apps, with drawing on screen (F01, F14). It ships in the ChatGPT desktop app for macOS 26+ and Windows 10 2004+ (F03).
2. **UI and UX.** A small floating panel next to the ChatGPT sidebar. The settings live in the host app (F07, F12). The waveform shows listening (F06). The screenshot `rea-my08qyni-c42454/target.png` shows the documentation page, **not** the product UI. The product UI itself was not observed (NOT ACCESSIBLE: the app is not installed and was not authorised).
3. **Voice.** A real-time microphone stream with background listening and explicit open and close (F02, F06, F08, F20). Mute is separate (F26).
4. **Text.** The same session takes typing. Typing follows voice (F01, F10).
5. **Screen observation.** "Sees live video of your screen" (F02). A "live video feed of the entire desktop" (F20).
6. **Real-time video.** Streamed continuously to a native multimodal model (F20). The frame rate, resolution and protocol are **UNKNOWN**.
7. **Computer control.** Clicking, typing, scrolling and navigating across apps (F02, F13).
8. **Early action.** It starts before you finish speaking (F02). Help, the same day: "Skydive can start working before you finish speaking."
9. **Collaboration.** Interrupt, steer, refine and redirect during any action (F09, F10).
10. **Interruption.** Voice steering pre-empts the current action (F09). Stop and double Esc (F11, F19).
11. **Drawing and annotations.** Text, annotations, drawings and pointers, with colours on request (F01, F18). Clearing is per kind, or per drawing with its X (F23).
12. **Takeover.** Mouse or keyboard input takes over, and it resumes on pause (F11, F24). This is best-effort: "some actions may continue".
13. **Settings.** Shortcut, custom instructions, model speed (Default or Fastest), mouse speed or action speed (Deliberate, Balanced, Fast), Keep Focus, reset memory (F04, F12, F25).
14. **Safety.** Real-time checks, blocking, a short pause before sensitive actions, and user priority (F15, F16, F17).
15. **Privacy.** No video or audio is kept and nothing is used for training. Text records may be kept if safety checks flag a concern (F21, F22).
16. **Disclosed architecture.** The GPT-6 family, streaming video plus audio tokens, with no STT stage (F20).
17. **Unknown internals.** The model and endpoint names, the frame rate, the drawing protocol, how the safety classifier works, how UI elements are recognised (pixels, accessibility tree or both), and the memory store. All **UNKNOWN**, and none of them was guessed.
18. **Evidence IDs.** In the table above, and in full in `test-results/rea-skydive/summary.json`.
19. **Screenshots and references.** `test-results/rea-skydive/<id>/target.png`, one per target. For T2 and T3 it shows the Cloudflare challenge. `report.md` and `evidence.json` are in each investigation folder.
20. **Limitations.**
    - REA observed only T1 in full. T2 and T3 are behind a bot check that was not bypassed.
    - The video in T4 could not be analysed.
    - No product UI was observed directly.
    - Web-fetch quotes are capped at about 125 characters, so some are given in part.
    - Nothing here describes OpenAI's implementation.

## What this changes for SPIDY COMPUTER

- **Confirmed gap, by design:** F20. Skydive streams video and audio into one native model. SPIDY captures the screen continuously on this computer but sends **one picture per planning turn**, and uses Parakeet for speech. Gemini Live could close this. It exists in SPIDY only as an evaluation (`providers/gemini-live.ts` is used only by `live-eval.ts`, per Graphify and the source), because the owner chose to keep Live separate. It also needs a Gemini key. SCR-02 stays **BLOCKED**.
- **Safety difference:** Skydive pauses "for a few seconds" before sensitive actions (F16). SPIDY waits for an explicit Allow. That is stricter, and it is kept.
- **Present in SPIDY and matching:** F07, F09–F13, F17–F19 and F23–F27, mapped feature by feature in `docs/SKYDIVE_VS_SPIDY_COMPARISON.md`.
