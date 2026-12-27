# Skydive reference audit

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** The Skydive behaviour described is unaffected. SPIDY's side changed in 0.3.0: no Gemini, no Parakeet / speech-to-text, no early action; Qwen3.5-2B through local Ollama is the only model, and instructions are typed.

Sources, read on 23 December 2026 (all three loaded):

- **L**: learn.chatgpt.com/docs/features/skydive
- **H**: help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows
- **B**: openai.com/index/meet-skydive/ (14 December 2026, Windows update 18 December)

Only publicly observable behaviour is used. No OpenAI code, assets, branding or private interfaces were used, and SPIDY COMPUTER is not an OpenAI product. No other recreation (OpenSkydive) was looked at.

## Behaviour and how SPIDY COMPUTER matches it

| Skydive behaviour (source) | SPIDY COMPUTER | Feature IDs |
|---|---|---|
| A small floating panel opened by a shortcut. Windows default Ctrl+Shift+Space (L). It can be minimized (H). | Floating panel. Ctrl+Shift+Space by default, changeable. × minimizes, and the shortcut reopens it. | CTRL-06, CTRL-07, SET-02 |
| Type, or select the microphone. Text and voice can be mixed in one session (L, B). | Text field and microphone in one panel; one session covers both | TXT-01…04 |
| Voice: "sees live video of your screen and hears audio from your microphone in real time" (L). A live video feed streamed continuously; audio as tokens (B). | Audio: continuous local capture with partial transcripts every 0.7 s (Parakeet). Screen: continuous local capture, **but the model gets one frame per planning turn, not video.** This is the largest difference; see MODEL_ARCHITECTURE. | VOI-02, SCR-02 |
| Early action: "can start clicking, typing, or scrolling while you're still talking" (L) | A safe "open X" clause in the stable part of a partial transcript runs at once. Everything else waits for the end of the sentence. | VOI-04 |
| Steering: "keep talking and tell it what to do differently" (L) | New words join the running task; the current plan is dropped and rebuilt | COL-01…08, VOI-06, TXT-05 |
| Text, drawings, annotations and pointers on the screen; it "can point to the switch"; colours can be changed by request (B, H). A drawing is cleared by asking or with its "X" (H). | Overlay with box, circle, line, arrow, label, numbered step and SPIDY's cursor; text and background colours; separate Clear for drawings, pointers and notes | VIS-01…12 |
| "Stop cancels the current action" and ends the task without closing (L, H) | Stop: 3 ms to cancel; the panel stays | CTRL-01, SAF-08 |
| "press Esc twice within 1 second", outside the text box on Windows (L, H) | Same rule; holding Esc does not count | CTRL-02 |
| "Move your mouse or start typing in another app to take over". It may continue when you stop. "Skydive will always prioritize user inputs over agent inputs" (L, H, B). | Mouse or keyboard input that is not SPIDY's own cancels the current step; it resumes after the set quiet time | CTRL-03…05, SAF-04 |
| Resume with "Continue", or with the microphone; the draft is kept (H) | Resume button, or say or type "continue / thodaru / தொடரு". The microphone resumes with listening. | CTRL-05 |
| Settings: custom instructions; Model speed Default/Fastest; Mouse speed (L), called Action speed Deliberate/Balanced/Fast in H; Keep Focus "Type to Skydive while it controls your apps"; Reset memory (L, H) | All present. Model speed works only where the provider allows it (Gemini thinking level). SPIDY keeps **cursor speed and action pace separate**, because the two sources disagree. | SET-01…08 |
| Permissions: screen recording, accessibility, microphone (L, H) | Screen, control and microphone consents, each off until allowed | SAF-09, PRI-04, PRI-05 |
| Watch before it sends or shares sensitive information. It pauses before sending a message or deleting files permanently. Safeguards can block an action (H, B). | A local gate judges every step. Sending, deleting, paying, posting, signing in and terminal commands wait for your yes; password fields are refused. | SAF-01…07 |
| "We do not retain any video or audio data… we do not train on any data" (H). A transcript or text summary may be kept for safety (B). | No frames or audio are written. Session text history is kept locally until you delete it. Nothing is sent to SPIDY's makers. | PRI-01…03 |
| Windows 10 2004 or later (L) | Built and tested on Windows 11 26200; Windows 10 2004+ expected | WINDOWS_COMPATIBILITY |

## Not reproduced, and why

| Skydive | Reason |
|---|---|
| Continuous live video and audio streamed to the model | Needs a realtime multimodal API. Of the allowed providers only Gemini Live could do it; it is not implemented, and there is no key to test it. Local models cannot do it on a 4 GB card. |
| Usage metering and credits | Not applicable: local models are free, and Gemini is billed by Google. |
| ChatGPT sidebar entry and Codex hand-off | SPIDY is its own app, and can be reached by the SPIDY assistant over a local pipe instead |
| macOS | Windows only, by brief |
