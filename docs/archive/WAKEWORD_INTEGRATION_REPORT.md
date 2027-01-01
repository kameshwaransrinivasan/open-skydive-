# Wake phrase integration report (Agent 2)

28 December 2026. Scope: the wake session in `src/main/voice/session.ts`, and the wake phrase rules in `src/main/spidy/language.ts`.

## What there is and what there isn't
- No wake-word engine is installed on this computer: `C:\SPIDY-WakeWord` is missing.
- Agent 1's sidecar has a `wake` listening mode, where the microphone stays open and every VAD-gated utterance is transcribed. The events are the same: partial, commit and final, with utterance ids.
- The wake phrase is therefore spotted in the transcript, by rules. No model is involved.

## Behaviour (`VoiceSession`, option `{ mode: 'wake', quietMs }`)
| Rule | Implementation |
|---|---|
| Outside a session, an utterance counts only if it begins with "Spidy" or "Hey Spidy" | `startsWithWake()`. "Hey" may be written hey, hay, ஹே, ஹேய் or ஏய். "Spidy" may be any spelling in `SPIDY_NAMES`. A hum before it ("ம்.") is allowed. "hi Spidy", "Dey Spidy", "ok Spidy" and "Spider-Man" do not wake. |
| The words after the wake phrase are kept | Events of the utterance are buffered until the wake phrase appears, then replayed to the segment tracker. This covers "Hey" in one commit and "Spidy Chrome open pannu" in the next. `stripWake` removes the phrase from the instruction. |
| The session stays open while the person talks or SPIDY works | It closes after `quietMs` (default 15 s) from the last speech or the last `activity()` call. It never closes during an admitted utterance or while `agent.active` is true. The timer is checked lazily on every event, and a `setTimeout` reports the close. |
| Stop always stops | In a session, the tracker checks stop on every partial. Outside a session, `admit()` checks every event of an unadmitted utterance with `isStop`, with or without the wake phrase. Stop also closes the session. |
| `push` mode (mic button) | Unchanged: every utterance counts. This is the default, so existing callers behave as before. |
| State for the panel | Hooks `session({open, reason})`, where reason is `wake`, `quiet`, `stop`, `mode` or `closed`, and `ignored(text)`. The getter `sessionOpen`. |
| Echo guard | `closeSession('closed')` makes the wake phrase required again, which replaces pausing the mic in wake mode (architecture rule 8). |

## Evidence
**Unit tests:** `tests/unit/voice-session.test.ts`, 12 new tests, using fake STT events and a fake orchestrator.
- The owner's flow works step by step through a wake session, and also said in one breath with growing partial and commit events.
- It works in Tamil script.
- A phrase that is not an approved wake phrase is ignored.
- The wake phrase is detected across events, and after a hum.
- The quiet window works by clock and by timer, and activity and a running task keep the session open.
- A stop phrase stops outside a session, in 5 phrasings.
- The echo-guard close and the switch to push mode work.

**Real recordings:** the owner's live-test WAVs, run through the real sidecar with `stt.file(..., {mode:'wake'})` and then `VoiceSession({mode:'wake'})`. This was a one-off probe; the test file was not kept.

| Recording | Final transcript | Result |
|---|---|---|
| 211159 | "Hey, SPIDY." | Session opened, nothing dispatched |
| 163854 | "ம்." then "ஹேய் ஸ்வரிடி என் mail-அ check பண்ணி …" | "ம்." ignored. Session opened; 2 clauses dispatched, the first as `instruct` and the second as `append`. |
| 163912 | "ஏய், ஸ்பைடி என் mail-அ check பண்ணி …" | Session opened, 2 clauses dispatched |
| 164007 | "hi spadi என் mail-அ …" | Session opened. An earlier event of this utterance started with the wake phrase, so it was admitted. The final alone ("hi …") would not have been. |
| 202905 | Tamil sentence without the wake phrase | Ignored, no session |

The existing `tests/integration/stt-replay.test.ts` (push mode, real engine) still passes 12/12.

## Not verified (needs the owner)
- **Live microphone in wake mode:** false wake rate in a room with TV or other speech, the latency from "Hey Spidy" to session open, and whether 15 s suits the owner.
- **The full owner flow with the real microphone and Chrome:** all tests above use fake agents or recorded files.
- **"hi Spidy" handling:** whether the owner's "Hey" is ever transcribed as "hi" as the first word of the final. If it is, "hi" would need approval before it is added.
- **Media echo in wake mode:** a "stop" spoken in a playing video will stop SPIDY, because stop always stops. This is the safe direction, but it can annoy.
