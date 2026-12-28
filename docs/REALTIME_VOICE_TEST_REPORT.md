# Real-time voice test report

28 December 2026. Results are split into what was run here and what only the person at the computer can run.

## Run here (recorded audio, real engine, no microphone)
`tests/integration/stt-replay.test.ts`: 7 of 7 pass. The timings and findings are in `INCREMENTAL_EXECUTION_REPORT.md` § Evidence.

| Measure | Result |
|---|---|
| First partial after speech starts | 735–922 ms |
| Rolling step (1 s chunk, 6 s back, 2 s ahead) | 201–444 ms mean, 731 ms max (8.7 s utterance) |
| Final (full decode of the utterance) | 184–729 ms |
| Committed text only grows; no committed word twice | Holds in every utterance |
| Real STT events through VoiceSession | One task per recording, no false stop, no duplicate |
| Engine memory | 981 MB RSS after load |

## Tests for you (live microphone): NOT RUN
Turn on Settings › Privacy › Microphone, then press the mic button on the panel.

| # | Say | Expected |
|---|---|---|
| V1 | "Chrome open pannu" | Chrome opens before you finish the sentence (early start). The panel shows your words as you speak. |
| V2 | "Chrome open pannu … YouTube open pannu" (pause between) | YouTube opens in the same Chrome tab. Chrome is not opened twice. |
| V3 | "YouTube vendam, Google open pannu" while V2 runs | YouTube's pending step is dropped, Chrome stays open, Google opens in the same tab. |
| V4 | "stop" in the middle of a step | The step stops within about 1 s of saying it. Nothing more happens. |
| V5 | "delete all files pannu" | Nothing starts early. After you finish, an Allow/Don't card appears. |
| V6 | Speak while SPIDY is acting | The microphone keeps hearing; the panel text keeps updating. |
| V7 | Mute, then speak | Nothing is heard. Unmute: hearing resumes at once. |
| V8 | "pudhu task, calculator open pannu" | The running task ends and Calculator opens as a new task. |

Write the result of each row here with the date. A row passes only when it was seen on this computer.
