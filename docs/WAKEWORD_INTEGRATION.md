# Wake word integration

_Updated for 0.3.0 (27 December 2026): the wake word is a keyword spotter that only opens the panel. There is no listening mode after it, because speech-to-text is not allowed. At the 27 December review `C:\SPIDY-WakeWord` was not on this computer, so the wake word cannot run here until the folder is restored._

## What is used

`C:\SPIDY-WakeWord`, through its own venv (`PyAudio 0.2.14`, onnxruntime 1.32) and its own service class `spidy_wakeword.brain_adapter.WakeWordService`. Nothing in that folder was changed.

| Setting (from its `config.json`) | Value |
|---|---|
| Approved phrases | **"Spidy", "Hey Spidy"**, frozen. The host checks this at start and refuses to run if the list differs. |
| Excluded | "Dey Spidy" (not added) |
| Model | spidy_v2 ONNX (v1 also present, real files) |
| Threshold, cooldown | 0.5, 2 s |

## How it runs (`sidecars/spidy_wakeword_host.py`, `src/main/spidy/voice.ts` `SpidyWakeWord`)

- It starts only if Settings › Voice › Wake word is on, the microphone is allowed and not muted (`main.ts` `wakeSync`). The folder is fixed at `C:\SPIDY-WakeWord`; a setting cannot point it at another program. If its `.venv` is missing it does not start, and Settings › Voice says the engine is not installed.
- On a wake: the panel appears (without taking focus) with the status "Wake word heard. Type what you want me to do." Nothing is transcribed; no instruction comes from the microphone.
- Mute pauses it (its audio stream is closed); unmute resumes it. It restarts by itself up to three times if it fails.
- Its `hello` event says `authenticates: false`. **A wake is never treated as owner authentication.** It does not unlock protected data or apps, and owner voice verification is not run by SPIDY COMPUTER. That belongs to SPIDY Brain (SPIDY_INTEGRATION.md).
- No new voice identity was invented and no voice was cloned or trained.

## Tests

| Test | Result |
|---|---|
| `spidy.py --check --model 2` (the repo's own check) | PASS; load 361 ms, 2.5 ms per 80 ms chunk |
| `I-spidy-voice` "wake word" (0.2.0; that test was removed in 0.3.0 with speech-to-text): the same engine and detector settings on all 59 real recordings in `C:\SPIDY-STT\dataset\audio\live_tests` | **35 of 35** recordings whose transcript mentions Spidy fired. **0 of 8** silent or empty recordings fired. |
| Fired on recordings whose transcript does not say "spidy" | 14. Most of those 0.2.0 transcripts show the speech-to-text engine of that version mishearing Spidy ("spy", "spray", "hey spadi", "hey side"). One reads "டேய் spy", which may be the excluded "Dey Spidy". |
| Host memory | about 62 MB |

**Not measured:** the false-alarm rate over hours of ordinary speech. There are no labelled negative recordings. A live test with the real microphone needs the engine folder back. In 0.3.0, `I-qwen-agent` test E scores a recording (`SPIDY_WAKE_RECORDING`) with this engine while Qwen3.5-2B runs a task.
