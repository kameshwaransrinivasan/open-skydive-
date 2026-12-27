# Known limitations: SPIDY COMPUTER 0.3.0

27 December 2026. Branch `qwen35-migration`. This is every known limit, with its cause and what reduces it. Measured figures come from `MODEL_COMPATIBILITY_REPORT.md` (on this laptop: i5-11400H, 8 GB RAM, RTX 3050 4 GB).

## Model: Qwen3.5-2B only

| Limit | Evidence | What reduces it |
|---|---|---|
| **Multi-step desktop tasks are weak.** With the shipped prompt, action mode picked the right control 14 times in 20. | §4 of the model report | Each step is checked before it runs (safety gate) and after (screen settle). `done` is verified on the screen by the same model, and is never reported as success if that check fails or is unclear. Guide mode (pointing and explaining) is the strong path: 20 of 20. |
| **It writes `done` in the same reply as an action 55% of the time**, ignoring the rule. | §4, finding 3 | The orchestrator never trusts that `done`. It looks at the screen again and verifies, up to 2 checks. |
| **It can copy the command menu** (`done "summary"`). | §2.3 | The prompt is in the measured compact form, and the parser rejects placeholder lines. |
| **It can lose the format** (a stray `</think>`, then the same plan again). | §2.3, §4 | `StreamGuard` ends the stream on a stray `</think>`, on 3 repeats of a line, on a line over 1200 characters, or on more than 6000 characters. Output is also capped at 400 tokens. |
| **It saved screen text to memory without being asked** (4 of 10). | §4, finding 4 | `remember` is offered and allowed only when the person's words ask to remember something. |
| **Raw coordinates are unreliable** (9/10 at 1024 px, 5/10 at other sizes). | §2.2 | Numbered tags (set-of-marks, 20/20) come first. Drawing is allowed on numbered controls only. A click by position with no named control under it asks the person first. |
| **The first load can be very slow.** With ~0.7 GB RAM free, the cold load took 4 min 20 s and the first answer more than 5 min. Later loads take 17–19 s. | §2.1 | The first-answer limit is 7 minutes. The status line says the model is loading and how much RAM is free. Closing other programs helps. Keep-alive is 2 min. |
| **No video input in Ollama.** | §1, §2.6 | The screen is understood as one sampled frame per step, and the time of the frame is given to the model. Continuous watching is never claimed. |
| **No other model.** A task fails rather than falling back. | Directive | By design: there is no cloud route and no fallback. The error says what to do (start Ollama, download the model). |

## Voice: BLOCKED by the directive
- **Spoken instructions are not available.** Qwen3.5-2B has no audio input (model card, config.json, chat template, Ollama "Text, Image"), and any speech-to-text engine is prohibited. These matrix rows are BLOCKED: VOI-02 to VOI-06, VOI-08, TXT-03, TXT-04 and COL-05.
- **The wake word** (a keyword spotter, not speech-to-text) is kept, and it opens the panel for typing. Its engine folder `C:\SPIDY-WakeWord` is not on this computer, so it cannot run here (VOI-07, CTRL-08). Settings says so.
- **No speech output in this app.** Speech belongs to the main SPIDY assistant, which talks to SPIDY COMPUTER over the local SPIDY link.

## Screen and overlay
- **Several monitors, rotation and mixed scaling** are handled in code (physical pixels, Per-Monitor-V2, negative origins), but they have not been tested on hardware. This laptop has one monitor.
- **Drawings do not follow a window that moves.** They are placed at the control's position when drawn. Clear them and ask again.
- **Apps without accessibility information** (some games, remote desktops, canvas-drawn apps) give no numbered controls. SPIDY can then only answer, ask, or click by position after confirmation. If the controls cannot be read at all, no picture of that window is sent, because password fields could not be found.

## Control and safety
- **Approval depends on names.** Sensitive actions are recognised from the control's name, the app and the keys (English, Tamil, Tanglish). An unlabelled control is treated as unknown and asks first, but a misleadingly labelled control could be misjudged.
- **Stop timing:** the helper checks for Stop before every injected event (about every 8 ms). The end-to-end trigger → last-input figure on this build is in `PERFORMANCE_REPORT.md`. Double-Esc and a physical takeover need the owner's own hands to verify.
- **Sign-ins, payments and CAPTCHAs** are never done for the person.

## Engines
- **Craft Anything builds with the same 2B model.** Whether a 2B model can complete a useful rebuild is not yet shown. The cloud coding-agent backends are turned off in SPIDY's private Craft settings, not deleted.
- **REA explanations** come from the 2B model. Every claim must cite an evidence id, and claims without one are marked unknown.

## Environment
- **Windows 10/11 x64 only.** Ollama must be installed, with `qwen3.5:2b-q4_K_M` downloaded (1.9 GB).
- **Hardware:** 8 GB RAM is the practical minimum. With under ~1.5 GB free the first load is slow (see above). VRAM use measured 2.6–2.7 GB on the 4 GB card.
