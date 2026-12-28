# Voice test report: wake accuracy on real recordings (28 December 2026)

## What was run

`tests/integration/wake-accuracy.test.ts` sent each of the owner's recordings through:

- the REAL STT sidecar in wake mode: Parakeet Tamil Kili INT8 from `C:\SPIDY-STT`, with the same VAD and live path as the microphone
- the app's REAL wake spotter (`src/main/spidy/language.ts`)
- the app's REAL wake session (`src/main/voice/session.ts`, mode `wake`)

The run covered 90 recordings, 23.9 minutes of speech, about 4 minutes of wall time. The recordings were read in place, and no audio was copied or kept. Results: `test-results/wake-accuracy.json`.

Wake works by spotting the phrase in the STT transcript. There is no dedicated wake-word engine on this computer.

## Ground truth, and its limits

No human reference transcript exists for these recordings. The `.txt` file next to each one was written by the owner's earlier live STT run, so it is model output, not a label. Whether a recording contains a wake phrase was decided by reading those files by hand:

- **wake (confirmed):** the text starts with an approved form plus a Spidy-like word.
- **inferred:** "Hey, <other word>" inside the owner's own wake-phrase test series. The owner almost certainly said "Hey Spidy" and the engine misheard it, but no human has confirmed this.
- **dey:** "Dey Spidy" is not an approved wake phrase. These recordings are reported separately.

## Results

| Set | Missed wakes (confirmed) | Missed wakes (incl. inferred) | False wakes (recordings) | False wakes (utterances) | Detected already at a partial |
|---|---|---|---|---|---|
| live | 4/27 (14.8%) | 9/34 (26.5%) | 5/21 (23.8%) | 5/99 (5.1%) | 17/23 (73.9%) |
| noise_reduced | 2/13 (15.4%) | 7/18 (38.9%) | 1/8 (12.5%) | 1/49 (2.0%) | 8/11 (72.7%) |

- The session's decision agreed with the spotter's on every recording. No false "stop" came from the wake session.
- After a wake, the command words that followed were kept in 9/10 live recordings (96.2% of words) and in 4/4 noise-reduced ones.
- "Dey Spidy" opened a session in 1/2 recordings. It is not an approved phrase, so this counts against the spotter.
- Recordings with no `.txt` file (noise comparison and mic tests) only report what the spotter did. Details are in the JSON.

## Not verified, and why

| Item | Reason |
|---|---|
| Live microphone rows V1–V8 (`REALTIME_VOICE_TEST_REPORT.md`) | Need the owner at the microphone. The live test exists (`tests/integration/wake-live-mic.test.ts`) but was not run. |
| Long-run false-wake rate (`tests/integration/wake-longrun.test.ts`) | Not run in this round |
| Human-confirmed accuracy | No human transcripts exist. The numbers above depend on the hand classification described above. |
