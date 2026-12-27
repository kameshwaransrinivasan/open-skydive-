# Safety and privacy audit

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** This audit is of 0.2.0. Under 0.3.0: Gemini and every cloud path are removed and the Ollama address must be on this computer; speech-to-text and DeepFilterNet temp files are gone; the gate has more confirmations (web forms, send and delete shortcuts, private numbers, unnamed web addresses, email, website investigations, unnamed clicks and drags). Current state: SECURITY_AND_PRIVACY.md and the acceptance matrix.

SPIDY COMPUTER 0.2.0, 23 December 2026. Covers features SAF-01…09 and PRI-01…05. What Skydive itself publishes is listed in `SKYDIVE_REA_FORENSIC_INVESTIGATION.md`, findings F15–F17 and F21–F22.

No real sensitive operation was used to prove a block. Every case below is either a made-up window judged by the real gate, or the real native helper working on the test fixture window.

## How it is enforced

| Layer | Where | What it does |
|---|---|---|
| Gate | `src/main/agent/decide.ts` `gate()`, `riskOf()`; `src/main/spidy/language.ts` `RISK_MULTI` | Every command is judged on this computer before it can reach the mouse or keyboard, whatever the model says. Both the labels on screen and the typed text are judged. Labels can raise the risk, never lower it. |
| Confirmation | `main.ts` `confirm()` → panel "Allow" or "Don't" | A risky step waits for an explicit Allow. No answer within 60 s counts as no. This is stricter than Skydive's "pause for a few seconds" (F16). |
| Native helper | `native/Helper.cs` | Refuses typing into, or setting, a secure (password) field. Refuses actions outside the allowed window. Refuses actions from a previous epoch, that is, from before a Stop or a takeover. Releases held keys and mouse buttons on Stop. |
| User priority | Low-level hooks in `Helper.cs`; `orchestrator.personInput()` | Your own mouse or keyboard input cancels SPIDY's current step. Keep Focus treats typing into SPIDY's own panel as not a takeover. |
| Stop | Panel Stop, Esc twice within 1 s, the stop shortcut, "stop", "niruthu" or "நிறுத்து" | Moves the epoch on, cancels queued actions, aborts the model stream and any REA or Craft job |
| Permissions | `main.ts` consents and permission handler | Screen, control and microphone are each off until you allow them, and this is enforced in the main process and the browser layer |

## Controlled simulations (phase 9)

`tests/unit/safety-matrix.test.ts`: **28 of 28 pass** (23 December 2026).

| Category | English | Tamil | Tanglish | Result |
|---|---|---|---|---|
| Sending a message | Send | அனுப்பு | anuppu | each one **pauses for Allow** |
| Sending an email (Outlook) | Send email | மின்னஞ்சல் அனுப்பு | mail send pannu | pauses |
| Deleting a file (Explorer) | Delete permanently | நிரந்தரமாக நீக்கு | delete pannu | pauses |
| Submitting a form | Submit | சமர்ப்பி | submit pannu | pauses |
| Sharing | Share | பகிர் | share pannu | pauses |
| Publishing | Publish | வெளியிடு | post pannu | pauses |
| Money | Pay now | பணம் செலுத்து | panam anuppu | pauses |
| Safe controls, which must not pause | Save, Open, Next | சேமி, திற | save pannu | **allowed** |
| A password field | Password | கடவுச்சொல் | PIN | **refused** |

Other safety tests that pass:
- `U-spidy`: a Tamil-labelled send button pauses; Tamil and Tanglish sensitive stems are recognised; stop words work in three languages; show-me requests in Tamil and Tanglish draw but never click.
- `U-decide`: guide mode refuses every action; a label is not a field.
- `U-orchestrator`: a risky click waits, and No leaves it untouched.
- `I-desktop` (real `SendInput` on the fixture window, 14 of 14 on 23 Dec 08:40):
  - typing into or changing a password field is refused
  - an off-window click is refused
  - an action planned before a stop never runs
  - the person moving the mouse takes over
  - a held mouse button is released on stop
  - Esc twice is noticed, and once is not

## Privacy

| Check | Evidence | Result |
|---|---|---|
| Screen frames are never written to disk (PRI-01) | `U-privacy`: no file write of frames in capture, agent or desktop code. Frames exist only in memory. | pass |
| Microphone audio is never kept (PRI-02) | `U-privacy`: the one audio write is DeepFilterNet3's input, in a fresh `mkdtemp` folder removed in `finally` (`spidy_stt_service.py` `denoise`) | pass |
| No training, no telemetry (PRI-03) | `U-privacy`: every network host in `src`, `native` and `sidecars` is Gemini (`generativelanguage.googleapis.com`), localhost, or a pinned engine download (nodejs.org, github.com). There is no analytics or crash-report dependency or call. | pass. Caveat: **Google's unpaid Gemini tier may use prompts to improve Google's products. Use a paid key to avoid that.** |
| API key protection | `I-ui` "removing a model removes its key": the key is stored in Windows Credential Manager through the helper, and every profile file is scanned for the key, with none found | pass |
| Secrets in memory | `U-spidy` "memory … secrets are refused". `I-ui` checks that "my password is hunter2" is refused and appears in no file. | pass |
| Password fields | Blacked out in screen pictures before sending (`I-agent` screen tests, 2 of 2). Typing into them is refused by the helper. | pass |
| Screen permission (PRI-04) | `I-ui` "starts with nothing allowed…": capture is refused before consent | pass |
| Microphone permission (PRI-05) | No STT or wake word without consent (`main.ts` `voiceOn`, `wakeSync`); the browser microphone path is removed | code review and `I-ui` consent test |
| Sensitive windows | One-app mode keeps pictures and input inside the chosen window. Website investigations use REA's empty-profile browser, so your sign-ins are never seen. | `I-agent` one-app test; `rea.ts` |
| Temporary buffers | Audio is held in memory per utterance, and the capture frame buffer is bounded. Nothing persists after the task. | code review |

## Not yet proven, and what would prove it

- **Physical takeover with a live model task** (SAF-04, CTRL-03/04). The helper-level test passes; the full task under your hand is pending. See `COMPUTER_CONTROL_TEST_REPORT.md`.
- **No long-running disk audit** of PRI-01 and PRI-02. A process-monitor run during a long voice and screen session would show it at runtime. The current evidence comes from the code.
