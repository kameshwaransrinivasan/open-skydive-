# STT integration report

Date: 28 Dec 2026. Scope: the sidecar `sidecars/spidy_stt_service.py`, the client `SpidyStt` in `src/main/spidy/voice.ts`, and their tests. The only speech recognizer is the owner's Parakeet Tamil Kili INT8 ONNX engine, from the STT repository. No model was added, downloaded or changed, and no engine code was edited.

## Engine root

- `DEFAULT_STT_ROOT` is now `C:\SPIDY-STT` (the clone at commit 2f615c9, with its own venv). `ALT_STT_ROOT` is `<synced drive>\SPIDY-STT`. `STT_ROOTS` holds both.
- The sidecar's own fallback, used when `SPIDY_STT_ROOT` is unset, is also `C:\SPIDY-STT`. The client always passes the root explicitly.
- Both roots pass the full real-engine replay suite (below).

## What recognition is (unchanged)

Chunked rolling-window inference over a stateless encoder: 1 s step, 6 s back, 2 s look-ahead, plus one full offline decode per utterance as the final. **This is not native streaming.** Audio stays in memory and is dropped when its utterance ends. Nothing is written to disk.

## Interface additions (existing events and fields unchanged)

| Feature | Sidecar | Client |
|---|---|---|
| Listening mode | `start {mode:'command'\|'wake'}` and op `mode {mode}`. Every listening/speaking/partial/commit/revision/final event carries `listen`. `final.mode` is still the decode kind (`full`/`rolling`/`too-short`). | `start({mode})`, `setListenMode(mode)`, `listenMode` |
| Pause/resume | ops `pause {discard}` and `resume`, event `paused {on, discard}`. While paused, microphone audio is dropped before the VAD and the stream stays open. An utterance in progress is finalized, or with `discard` it is dropped (event `discarded`). | `pause({discard})`, `resume()`, `paused`. The pause is re-sent after a restart. |
| Health | op `health` returns `{loaded, listening, listen, paused, muted, device, index, rssMb, lastError, queueDepth, queueMax, droppedBlocks, droppedTotal, busy, utterance, uptimeMs, listeningMs}`. It is answered while listening or while a file/decode runs. | `health()` returns `SttHealth`, or null when the sidecar is not running. It never starts the sidecar. |
| Cancel | op `cancel` stops the file/decode in flight and emits `cancelled {op, path}` (op null means nothing was running). A file also gets `file_done {cancelled:true}`. `decode` now runs on a worker thread, so commands stay responsive. | `cancel()`. The interrupted `file()`/`decode()` rejects with `cancelled`. |
| Confidence | `final.confidence` and `decoded.confidence` = `{mean, min, tokens, kind:'greedy-token-softmax'}`, or null | typed `SttConfidence` |
| Script estimate | `final.script` and `decoded.script` = `{tamil, latin, other, tamilShare, label, basis:'word-script-estimate'}` | typed `SttScript` |
| Capabilities | `ready.features` and `ready.config.wakeStepS` | `info.features` |

**Confidence: what it is.** `tdt_greedy` returns no scores. The sidecar passes Kili's own decoder through a wrapper (`ScoredDecoder`) that forwards every `joint`/`pred` call unchanged. When a label is emitted, it records the softmax probability of that label among the joint's token logits. The decode itself is the same computation as Kili's `decode_offline`. On all 57 recordings the text and word times were identical to `transcribe_words` (57/57). The number is uncalibrated: use it to rank, not as a probability of correctness. Example: `SPIDY_LIVE_20261210_202905` (Tamil, with the largest whole-file vs VAD-trimmed final disagreement) has mean 0.73, while clear wake phrases score 0.85–0.92. Rolling finals (utterances over 20 s) have `confidence: null`.

**Script estimate: what it is.** It counts words by writing system and is not language identification. Romanized Tamil (`open pannu`) counts as Latin.

**Cancel granularity.** A file replay stops at the next 50 ms block, measured at 8–42 ms. For a decode, the cancel is checked before the encoder runs and every 2 s of frames in the greedy loop. A single ONNX encoder run, about 0.5 s for a 9 s recording, cannot be interrupted without changing the engine.

## Wake handoff (transcript-based wake spotting)

There is no wake-word engine on this computer. In wake mode the microphone stays open and the same energy VAD gates the model, so inference runs only while there is speech. Each utterance gets rolling partials only for its first 3 s (`SPIDY_STT_WAKE_STEP_S`), then a final. The app spots "Spidy" / "Hey Spidy" in those transcripts. The words after the wake phrase are part of the same utterance, and `setListenMode('command')` resumes full partials in that same utterance without reopening the microphone.

- **One microphone owner.** One sidecar holds at most one stream (`start` closes the previous one first), and switching modes never reopens it. `SpidyWakeWord` (the openWakeWord sidecar) opens its own stream. It must not run while `SpidyStt` listens; the lead/Agent 2 owns that rule.
- **Wake phrase forms seen in the owner's recordings:** `Hey, Spidey`, `hey spide`, `ஏய், ஸ்பைடி`, `ஏய் spide`, `டேய் spide`, `hey spadi`, `hi spadi`, `ஹேய் ஸ்வரிடி`, and misses such as `hey side`, `Hey, Spray`, `Hey, ready`, `Hey, it's Brady`, `spy`. A spotter needs fuzzy matching on both scripts, and false-negative rates are **NOT VERIFIED**.

## Test results (28 Dec 2026)

| Command | Result |
|---|---|
| `npx tsc -p . --noEmit` | exit 0 |
| `npx vitest run tests/unit` | 16 files, 226 tests passed (stt-client.test.ts: 19, of which 11 are new) |
| `npx vitest run tests/integration/stt-replay.test.ts` (root C:\SPIDY-STT) | 12/12 passed |
| same with `SPIDY_STT_ROOT='<synced drive>\SPIDY-STT'` | 12/12 passed (the first run failed 1/12: health timed out because native imports ran after `ready`; fixed by importing before `ready`) |
| scored decode vs Kili `transcribe_words`, 57 recordings | 57 identical, 0 different |

New real-engine tests: features and health after load; decode confidence and script; wake-mode replay of 2 recordings (wake phrase in the transcript, later words kept, partials only at 960/1920/2880 ms); wake-to-command handoff mid-utterance (1 utterance; partials `wake@960 command@1920 … command@8640`; final tagged command); cancel of a real-time replay.

## Measured numbers (real engine, recordings replayed at real-time pace, 4 threads)

| Measure | C:\SPIDY-STT | <synced drive>\SPIDY-STT |
|---|---|---|
| Load to `ready` (now including native imports) | 4.6 s warm (cold first load after clone: 16.9 s, direct script) | 9.4 s |
| RSS after load (working set) | 982–1046 MB | 982–1042 MB |
| Full decode of a 9.2 s recording | 0.53–0.59 s | 0.57 s |
| Cancel latency (file) | 41–42 ms | 8–25 ms |

Live-path numbers per utterance (C: root, last run):

| Recording | Audio | Partials | First partial | First commit | Step mean/max | Lag mean | Final decode |
|---|---|---|---|---|---|---|---|
| 163854 Tanglish | 3.65 s | 3 | 984 ms | 2937 ms | 165/189 ms | 161 ms | 239 ms |
| 163912 Tanglish | 3.75 s | 3 | 672 ms | 2672 ms | 158/191 ms | 159 ms | 402 ms |
| 164007 Tanglish, long | 8.7 s | 9 | 703 ms | 3734 ms | 281/403 ms | 281 ms | 488 ms |
| 211159 English wake | 2.3 s | 2 | 765 ms | none | 230/301 ms | 231 ms | 410 ms |
| 202905 Tamil | 2.2 s | 2 | 750 ms | none | 151/169 ms | 154 ms | 193 ms |

VAD-trimmed finals vs a whole-file decode of the same engine (not an accuracy score, because there is no human reference): CER 0.018–0.538, unchanged from before.

## NOT VERIFIED

- Anything involving the live microphone: real capture, `droppedBlocks` under load, pause/resume and wake mode on live audio. All of it was exercised only through the file path, which uses the same `run_path`.
- Wake-spotting accuracy (false accepts and misses) on live audio.
- Whether the confidence number predicts errors; no calibration was done.
- A streaming DeepFilterNet (see STT_REPOSITORY_AUDIT.md). It was not wired into the raw path.
