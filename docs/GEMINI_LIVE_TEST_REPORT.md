# Gemini Live API — test report

**Date:** 23 December 2026 · **Status: NOT RUN against the real API.**

There is no Gemini model in Settings › Models (`models: []`), and Windows Credential Manager has no SPIDY key. Nothing has been sent to Gemini in this round, and **no model is VERIFIED**. `test-results/gemini-live.json` records this (`"status": "NOT RUN"`).

## 1. The earlier results

| Model | What was reported | What can be confirmed |
|---|---|---|
| gemini-3.5-transcribe-live | (from your screen) | No raw log exists |
| gemini-2.5-flash-native-audio-latest | (from your screen) | No raw log exists |
| gemini-2.5-flash-native-audio-preview-09-2025 | Video frame: "Red and green", marked failed | Explained below |

**Why there are no raw logs:** *Check Live API* only showed its results on screen. The integration test that writes `test-results/gemini-live.json` had never run with a key. The only things left to review are the code that produced the results and the test picture it sent.

**Why those three models:** the old check took the **first three Live models the key listed**, in the order Google listed them. It did not choose them for suitability, which is why gemini-live-1 was never tried.

### "Red and green" marked as a video failure: resolved

- **The test frame** was a fixed 64×64 JPEG, red on the left and blue on the right. Decoded today with Electron's own decoder, the left half is rgb(220, 20, 20) and the right half rgb(20, 41, 220). The halves meet in the middle.
- **The assertion** (old `gemini-live.ts`, line 64) was `/red/i.test(reply) && /blue/i.test(reply)`.
- **The reply** "Red and green" names a colour that is not in the frame and leaves out one that is. **The failure was correct.** The frame reached the model (it saw red), and it misread the blue half as green.
- **What was wrong with the test anyway:**
  1. The picture never changed, so an answer could be right by memory or luck.
  2. A tiny two-colour picture says little about reading a screen.
  3. It recorded no raw log.
  4. It had no category for transcription-only models, so a model like gemini-3.5-transcribe-live could only show "no answer". That is not an API failure.
  5. It didn't test audio in the app, tool calling, interruption, barge-in or Tamil.

All five are fixed in the new evaluation.

## 2. The new evaluation (built; real run pending)

Code: `src/main/providers/live-eval.ts`, `live-frame.ts`, `test-speech.ts`, on the transport in `gemini-live.ts`. Run it from **Settings › Models › Check Live API** (choose the models), or with **`npm run test:live`**.

**What is sent:** test prompts, random synthetic frames and Windows' synthetic English voice. Never the screen, the microphone or your voice. The key goes only in the `x-goog-api-key` header. The report and log are checked to contain no key.

**Unpredictable frames:** each frame is a random shape (circle, square, triangle, star, diamond, cross), in a random colour (red, green, blue, yellow, orange, purple), next to a random number from 10 to 99, at 640×360. Two frames in a row differ in every field.

**Strict grading:** the reply must name the right shape, colour and number. Naming a second colour or shape from the set fails, so "red and green" fails. The report says which field was wrong.

### The checks (BidiGenerateContent models)

| # | Check | How it is graded |
|---|---|---|
| 1 | Session | Four set-ups are tried in order: TEXT replies + tool + resumption, then AUDIO + transcript + tool + resumption, then AUDIO + transcript, then transcription only. The first one accepted is used. Every refusal is kept with Google's reason. |
| 2 | Audio | A spoken "What is *a* plus *b*?" with random numbers. An assistant must answer the sum. A transcription-only model must transcribe both numbers. |
| 3 | Text | "Reply with only the word *w*" (random word) |
| 4 | Picture | A random frame inside a normal turn (`inlineData`), graded strictly |
| 5 | Video frames | Two different random frames as `realtimeInput.video`, each followed by the question; both must be right |
| 6 | Streaming | Counting to 30: content messages before the turn ends (3 or more passes); first and last arrival times |
| 7 | Tool calling | The model must call `lookup_code`, then repeat the random code word the tool returns |
| 8 | Interruption | A typed "stop, reply with *w*" during a long answer: the interrupted flag, the story not finishing, and *w* given |
| 9 | Barge-in | Spoken "Stop. What is *a* plus *b*?" over a long answer: the server must report `interrupted`. The delay and whether the sum was answered are recorded. |
| 10 | Latency | Measured on arrival: set-up, first text, reply after speech, picture, video, tool call, barge-in |
| 11 | Stability | One session through every step. A code word planted in the first turn must be recalled at the end. Drops, goAway and resumption handles are recorded. |
| 12 | Errors | Every refusal or error carried a readable reason with no key. At endpoint level, an unknown model and a wrong key must both be refused. |
| + | Tamil text | A sum asked in Tamil: the answer must be in Tamil script and correct |
| + | Tamil voice | A session with `speechConfig.languageCode: ta-IN`: refused means *not supported*; accepted means audio with a Tamil-script transcript. Graded on the transcript only. |

**Transcription-only models** are graded on their transcript. Text, picture, video, streaming, tools, interruption, barge-in and Tamil are **not applicable** for them, not failures.

### Full duplex (gemini-live-duplex-1)

Google serves it only on the **Live Interactions API** (`wss://generativelanguage.googleapis.com/v1beta/interactions/live`), not on BidiGenerateContent. It takes **no typed turns**, so the evaluation asks every question by voice. It sends silence between questions, because the documentation says input must be continuous.

- **Text, picture-in-turn and typed interruption** are *not supported* by documentation.
- **Barge-in** is graded on the reply. The documentation says duplex sends no `interrupted` event.
- **Caveat:** the documentation shows this protocol only through SDK code, not raw messages. The opening message is tried in two shapes using the documented field names. If the server refuses both, the report gives the server's exact words and every event type it saw. **This client is unconfirmed until the first real run.**

## 3. What was verified in this round (locally, no API)

| What | Result |
|---|---|
| Old test frame decoded | Red (220,20,20) and blue (20,41,220), as described above |
| Random frame through Electron's JPEG encoder | Readable: a sample "blue cross, number 22" rendered correctly |
| Windows synthetic speech | "What is 7 plus 5?" gives 2.27 s of 16 kHz mono PCM |
| Unit tests (`tests/unit`) | **90 of 90 pass.** 7 new ones exercise the evaluation code against a scripted local WebSocket server. That server is not a model, and these tests produce no model results. |
| Real-API integration test | **Skipped**: no key saved |

## 4. Results

| Model | API | All checks |
|---|---|---|
| gemini-live-1 | BidiGenerateContent | NOT RUN (no key) |
| gemini-live-duplex-1 | Live Interactions | NOT RUN (no key) |
| gemini-3.5-transcribe-live | BidiGenerateContent | NOT RUN (no key) |
| gemini-2.5-flash-native-audio-latest | BidiGenerateContent | NOT RUN (no key) |
| gemini-2.5-flash-native-audio-preview-09-2025 | BidiGenerateContent | NOT RUN (no key) |

## 5. How to run it

1. In **Settings › Models › Add Gemini**, paste the new key, then *Find models*, choose a planning model, and *Save*.
2. Either use **Check Live API** (leave the box empty for the Live models your key lists, or type the model names), or run **`npm run test:live`**. Set `SPIDY_LIVE_MODELS=a,b` to choose models; the default is the five above.

**Duration:** about 2–3 minutes per model.

**Cost (paid tier, from Google's pricing page):**
- Each BidiGenerateContent model uses a few cents of audio and video tokens.
- Duplex is billed per minute while connected ($0.09/min audio, $0.105/min with video), so about $0.20 for one run.
- The free tier is free of charge.
