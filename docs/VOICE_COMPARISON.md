# Voice and microphone: Skydive against SPIDY (round 12, 1 Jan 2027)

This is the last parity round, following the method in `.claude/skills/skydive-parity`. It compares how Skydive and SPIDY start listening, stop, steer a task by voice, and handle microphone faults. It uses Skydive.exe strings only (read only, static). By the owner's rule of 30 Dec, Skydive's audio was not instrumented, and no live Skydive voice run was made.

## 1. Sources

| Id | What | Evidence |
|---|---|---|
| S1 | Keyword scan of Skydive.exe (sha256 `ece36075…`), 64 voice strings | `python -I` read-only scan, confirmed with REA below |
| S2 | Microphone device lifecycle, offsets 11440368–11444064 | REA `ev_3739be83…` |
| S3 | Steering and interruption, offsets 11355424–11355505 | REA `ev_959912d2…` |
| S4 | "The voice task cannot accept another instruction.", offset 11118352 | REA `ev_a662efa1…` |
| S5 | Privacy notice and the Esc Esc rule, offsets 11159776–11160192 | REA `ev_6f0bbcb7…` |
| S6 | Earlier audio work: WASAPI, Opus, WebRTC to the remote model, no local STT, no wake word | `docs/REA_AUDIO_PIPELINE.md` |

## 2. How Skydive does it (CONFIRMED BY REA unless marked)

- **Listening:** the microphone streams to OpenAI's realtime model while it is on ("When your mic is on, Skydive sends audio to OpenAI. This can include conversations nearby."). It has no wake word. A session starts from the pill or a shortcut (INFERRED, S6).
- **Stop:** "double-tap Esc outside Skydive's text box to stop Skydive from taking actions, listening, and seeing your screen." One stop ends all three (S5).
- **Windows privacy:** "Microphone access is off", "Allow microphone access to use voice.", "Allow ChatGPT Desktop to use your microphone in Windows Settings, or type your request." (offsets 11340160–11413248).
- **Device faults:** the app follows the default microphone ("Watch the default microphone", "Create the microphone change event", `MicrophoneChanged`, `FreshMicrophoneRequired`). It waits for a device ("Wait for the default microphone"), and gives these messages: "Timed out starting the microphone.", "The microphone disconnected. Check the input in Windows Settings.", "The microphone stopped sending audio. Check the device and microphone access in Windows Settings.", "Windows could not verify microphone timing." (S2).
- **Back-pressure:** "TC has not consumed 30 seconds of microphone audio. Reconnect to continue." (offset 11451280).
- **Steering:** "Commands interrupted for launcher steering." and "Blocked or interrupted by user input." New words cut the running command short. "An interrupted command may have partially executed. Completed actions stay in effect." (S3, offset 11627872).
- **Busy guard:** "The voice task cannot accept another instruction." (S4).
- **Task title:** a spoken request is summarised into at most 512 UTF-8 bytes (`<spoken_request_summary task=`, offset 11294880).
- **Recordings:** an option to include the microphone (offset 11139104).

## 3. Point by point

| Point | Skydive | SPIDY before | Change | Status |
|---|---|---|---|---|
| Where speech is recognised | Remote realtime model (S6) | Local Parakeet Tamil Kili in its own sidecar; audio never leaves the laptop | none: the owner's rule is local STT only | Different by design |
| Start listening | Pill or shortcut; no wake word | Shortcut, mic button, or wake words "Spidy" / "Hey Spidy" (`main.ts` `voiceShortcut`, `language.ts`) | none | SPIDY ahead (wake word) |
| Esc Esc stops listening too | Yes: actions, listening and seeing (S5) | Esc Esc stopped the task and the screen watch only, and only while a task ran (`main.ts` `esc_esc`, `stopAll`). The spoken-command session stayed open. | **V4:** Esc Esc, the stop shortcut, the Stop button and closing the session also end a spoken-command session (`voice/stop-policy.ts`, `main.ts stopAll`). Esc Esc now also works while SPIDY is only listening. With the wake word on, the microphone goes back to waiting for "Hey Spidy". A spoken "stop" keeps listening, because the next instruction usually follows. | Equal, CONFIRMED BY TEST (unit); live NOT TESTED |
| Windows microphone privacy off | Refuses, says to allow it in Windows Settings or type (offsets 11340160–11413248) | Not checked. Windows opens a desktop app's stream but fills it with silence, so SPIDY would sit "listening" and hear nothing. | **V1:** `voice/mic-access.ts` reads the three Windows switches (device, user, desktop apps) before the microphone opens. If one is off, voice does not start, and the panel names the switch and says "or type your instruction". In the sidecar, exact digital silence for 4 s while not muted gives one warning ("only silence… microphone access"). | Equal, CONFIRMED BY TEST (unit + fake-device test) |
| Microphone unplugged or stops sending | Waits for the default microphone; "stopped sending audio" (S2) | 3 s watchdog; then reported and listening closed (`spidy_stt_service.py` `mic_feed`) | **V2:** after 3 s with no audio, the sidecar looks for a microphone again for up to 10 s. It re-reads the device list each second, then picks the same device or the fallback. It carries on in the same session ("The microphone is back (…). Listening again."). Only then does it give up. Found and fixed while testing: after giving up, the sidecar did not report `stopped`, so the panel would have kept showing "listening". | Equal, CONFIRMED BY TEST (fake device); real unplug NOT TESTED |
| Follow a new default microphone | Yes (`MicrophoneChanged`) | Uses the device chosen in Settings, or the Realtek array | none: the owner's measured microphone is the Realtek array, and an explicit choice is kept. A lost device does fall back (V2). | Different by design |
| Timed out starting | "Timed out starting the microphone." | 15 s wait; "The microphone could not be opened: …" (`spidy/voice.ts`) | none | Equal |
| Back-pressure | Reconnect after 30 s not consumed | Queue of 10 s; old blocks dropped and counted (`QUEUE_MAX`, `droppedBlocks` in health) | none: local engine, no reconnect needed | Equal by design |
| Steering while a task runs | New words interrupt the running command | A follow-up joins the running task, and the running step finishes. A correction cancels only what it negates. "Stop" cuts at once. (`voice/session.ts`) | none: SPIDY keeps half-done steps from being cut mid-action. The ledger still records an interrupted step as unknown. | Different by design |
| Busy guard | "The voice task cannot accept another instruction." | Clauses are queued and dispatched in order; new-task words stop the old task first | none | Equal |
| Spoken task title | Summary of at most 512 bytes | Session title: the first instruction, cut to 80 characters (`orchestrator.ts` line 186) | none | Equal |
| Microphone in recordings | Optional | Never (the owner's rule) | none | Different by design |
| Privacy notice | Audio is sent to OpenAI | Audio stays in the sidecar's memory; nothing is sent | none | SPIDY ahead |

## 4. Measured results (1 Jan 2027)

| Check | Result |
|---|---|
| `npx tsc -p . --noEmit` | clean |
| Unit (`tests/unit`) | **566 passed**, 1 skipped (new `voice-round.test.ts`: 6) |
| New `tests/integration/stt-mic-recovery.test.ts`: the real sidecar code in the owner's STT Python with a fake `sounddevice` (no microphone, no model) | first run 3/4 (found the missing `stopped`, fixed); then **4/4**: replug within the wait carries on, gone for good stops with the message, zeros warn once, SPIDY's own mute is not reported |
| Real Parakeet on the owner's recordings: `stt-replay.test.ts` + `wake-dey.test.ts` | **14/14** (the sidecar change did not disturb recognition) |
| `node scripts/build.mjs` | built |

## 5. What still needs the owner

Nothing below was run, because each opens the real microphone or presses real keys:
1. `SPIDY_VOICE_SHORTCUT=1 npx vitest run tests/integration/voice-shortcut.test.ts`: the real app and microphone, no speech needed.
2. Esc Esc while listening: the mic turns off, and the panel says "Stopped with Esc Esc. Listening ended too".
3. Unplug a USB or headset microphone while listening, then plug it back within 10 s: the panel says "The microphone is back".
4. Windows Settings › Privacy & security › Microphone › "Let desktop apps access your microphone" off: the panel shows the reason, and listening does not start. Turn it back on afterwards.
5. The Phase 6 voice steps (`SPIDY_OWNER=1 node scripts/qa/owner-live.mjs --phase6`), including the "Dey Spidy" retest.
