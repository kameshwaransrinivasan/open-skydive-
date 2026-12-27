# Voice and wake word test plan

SPIDY COMPUTER 0.2.0, 23 December 2026. Covers VOI-01…08, TXT-03/04 and COL-05. Speech-to-text is Parakeet from `C:\SPIDY-STT` and the wake word comes from `C:\SPIDY-WakeWord`. Each runs in its own venv as a sidecar.

## Already proven on this machine (automated)

`tests/integration/spidy-voice.test.ts`: **6 of 6 passed** on 23 December 2026 at 08:30 (log: `test-results/spidy-voice.log`).
- **Microphone:** "Microphone Array (Realtek(R) Audio)" opened through WASAPI and gave 33 level events in 4 s, with a mean level of 0.067 (a real room signal).
- **Transcription:** real recordings from this microphone gave raw text identical to SPIDY-STT's own output.
- **Live path:** a recording replayed at real-time speed gave partials (each in 148–343 ms), then a stable prefix, then one final.
- **Wake word:** run on the 59 real recordings in the STT dataset's `audio/live_tests`.
  - All 35 recordings that say "Spidy" fired, and none of the 8 silent or empty ones did.
  - **14 recordings that have speech but no "Spidy" also fired.** This is a real false-positive signal, so it must be measured live (W5 below) before VOI-08 can be called verified.
  - These recordings are for testing only. Fine-tuning is not authorised.
- **Decisions:** "stop" and early-open decisions are made correctly on what Parakeet actually writes.

What is missing is the owner's live voice, which is why VOI-01 is BLOCKED.

## Live session (about 12 minutes)

The test is `tests/live/voice-live.test.ts`. It runs only when `SPIDY_LIVE_VOICE=1` is set. Prompts appear in the console; say each line while its window is open. **Audio is never saved.** Only transcripts and counts are written, to `test-results/voice-live-results.json` and `test-results/wakeword-results.json`.

```
$env:SPIDY_LIVE_VOICE='1'; npx vitest run tests/live/voice-live.test.ts --reporter=verbose; Remove-Item Env:SPIDY_LIVE_VOICE
```

Each block can be run alone with `-t "<block name>"`.

| Block | What you do | Measured | Pass when |
|---|---|---|---|
| 0 · capture | Stay quiet for 4 s | Device, level events, finals during silence | More than 10 level events and no final from silence |
| 1 · STT | Say the Tamil, Tanglish and code-switched lines, then "Open Calculator" with background noise, once with DeepFilterNet3 off and once on | Raw and normalized text kept apart; WER and CER of each; time to first partial and to the final | Every line is heard; the WER figures are recorded as the baseline (there is no fixed threshold yet) |
| 2 · interruption | "Stop Spidy", "Hey Spidy, stop", "நிறுத்து", "niruthu", "podhum, stop pannu" | Whether stop is recognised on a partial or on the final, and how fast | All five are recognised (VOI-05) |
| 3 · wake word | "Spidy" ×10 and "Hey Spidy" ×10; 5 from 2 m away; 5 quietly; 2 minutes of talk without "Spidy"; 3 quick repeats; 3 while muted, 3 after unmuting | Detections, false negatives, false positives per 2 minutes, cooldown gaps | No wake while muted (the test asserts this); the other figures are recorded |

## In the app (after the live session)

These are the same as TEST_REPORT, "Tests for you". First allow the microphone in Settings › Privacy and turn the wake word on in Settings › Voice.

| # | Steps | Expected | Feature |
|---|---|---|---|
| W1 | Say "Hey Spidy", then "Notepad open pannu" | Partial text while you speak; the normalized text, with the raw text in the tooltip; Notepad opens (no model needed) | VOI-01/02/04 |
| W2 | While it is listening, say "நிறுத்து" or "stop" | It stops listening | VOI-05 |
| W3 | Press mute, then say "Hey Spidy" | Nothing happens; mute shows on the panel and in the tray | VOI-07 |
| W4 | Speak, then type in the same task, and the other way round | Both join one session | TXT-03/04, VOI-06 |
| W5 | Leave the wake word on for 10 minutes of talk or video | Count how many times the panel appears without "Spidy" | VOI-08 |
| W6 | With a model: speak a task, then "actually, use Chrome" partway through | It changes course in the same task | COL-05, VOI-03 |

## How results change the matrix

- A row moves from TESTED to VERIFIED only on the owner's live result. VOI-01 moves from BLOCKED once block 0, block 1 and W1 pass.
- If W5 or block 3 shows false wakes, VOI-08 stays TESTED. The fix is in the SPIDY-WakeWord threshold or cooldown, and needs the owner's approval because that is their engine.
