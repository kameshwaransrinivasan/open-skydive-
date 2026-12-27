# Gemini Live models: comparison for SPIDY COMPUTER

**Date:** 23 December 2026.

**Measured:** nothing yet. No Gemini key is saved, so every measured column below is **NOT RUN**.

**Documented:** from Google's Live API documentation, read today. The ai.google.dev pages now redirect to `aistudio.google.com/docs/live-api`, `/capabilities`, `/tools`, `/session-management`, `/duplex`, `/live-interactions`, `/models`, `/pricing` and `/api-reference/live`.

The recommendations are **provisional and based on the documentation only**. None of these models is VERIFIED.

## Where Live fits in SPIDY (unchanged)

| Responsibility | Engine | Live API's role |
|---|---|---|
| Speech to text | **Parakeet Tamil Kili INT8** (`C:\SPIDY-STT`), then the Tanglish normaliser | None. Live's own transcripts are not used as STT. |
| Wake words "Spidy" / "Hey Spidy" | SPIDY WakeWord | None |
| Planning desktop actions | **Gemini `generateContent`**, the main model, through the local safety gate | None |
| Live interaction | Not wired in. Evaluation only (`live-eval.ts`). | Candidate for a future, explicitly started conversation mode |
| Local models | Ollama and LM Studio (optional) | None |

No STT engine was added, Qwen3-VL 2B was not installed, and the Qwen3.5-4B fine-tuning work was not touched.

## The models

| Model | Documented status | API | Kind | In → out | Tools | Barge-in | Languages | Session (documented) |
|---|---|---|---|---|---|---|---|---|
| **gemini-live-1** | Stable (GA) | BidiGenerateContent and Live Interactions | Native audio, turn-based | audio, video, picture, text → audio (+ transcripts) | Function calling, Google Search | Yes (VAD, `interrupted`) | "70+" (no list given) | About 60-min connection; 128K context; audio+video 2 min without context compression |
| **gemini-live-duplex-1** | Released (v1beta) | **Live Interactions only** | Full duplex, backchannels | continuous audio + video frames (1 FPS) → audio | Asynchronous function calls; no cancel | Yes (no `interrupted` event; it simply switches) | "Optimised for English" | 60 s idle timeout on WebSocket; documented as "not for always-on apps" |
| gemini-3.5-transcribe-live | Stable, previous generation; the docs recommend **gemini-transcribe-live-1** | BidiGenerateContent | **Transcription only** | audio → text | Not applicable | Not applicable | Unlisted | — |
| gemini-2.5-flash-native-audio-latest | **Not on the current documentation pages** | BidiGenerateContent | Native audio | — | — | — | — | — |
| gemini-2.5-flash-native-audio-preview-09-2025 | **Not on the current documentation pages.** Only `…-preview-12-2025` is documented, as a legacy preview shutting down 31 March 2027. | BidiGenerateContent | Native audio | — | — | — | — | — |
| gemini-4-live (not asked; for reference) | Stable (GA) | BidiGenerateContent | Native audio, proactive video | audio, video, text → audio | Yes | Yes | — | Like gemini-live-1 |

The two 2.5 models answered your key earlier, so they may still be served even though the current pages don't list them. Being undocumented, they can disappear without notice.

## Comparison against your criteria

Each cell gives what the documentation says, then the measured result.

| Criterion | gemini-live-1 | gemini-live-duplex-1 | gemini-3.5-transcribe-live | 2.5 native-audio (both) |
|---|---|---|---|---|
| Stability | GA · NOT RUN | v1beta · NOT RUN | Stable, previous generation · NOT RUN | Undocumented or legacy · NOT RUN |
| Latency | — · NOT RUN | — · NOT RUN | — · NOT RUN | — · NOT RUN |
| Tamil | "70+ languages", Tamil not named; `languageCode` can be set · NOT RUN | English-optimised · cannot be tested (no typed turns, no Tamil synthetic voice here) | 88 languages unnamed (newer model) · NOT RUN | Unknown · NOT RUN |
| English | Yes · NOT RUN | Optimised for English · NOT RUN | Yes · NOT RUN | Yes · NOT RUN |
| Vision | Pictures + video ≤1 FPS · NOT RUN | Video 1 FPS · NOT RUN | None | Video · earlier "Red and green" on a red/blue frame (one sample, wrong) |
| Tool calling | Yes · NOT RUN | Async only · NOT RUN | Not applicable | — · NOT RUN |
| Barge-in | Yes · NOT RUN | Yes (by design) · NOT RUN | Not applicable | — · NOT RUN |
| Session continuity | Resumption (state kept 1 h after disconnect), compression · NOT RUN | 60 s idle timeout · NOT RUN | — | About 10-min connections (earlier models) · NOT RUN |
| Cost (paid, per Google) | Audio in $0.005/min, out $0.018/min; video $0.015/min | **$0.09/min audio, $0.105/min with video, billed while connected**; standby $0.02/min | Audio in $0.005/min, text out $0.004/min | (12-2025) audio $3/$12 per 1M tokens |
| Available to your key | Unknown · NOT RUN | Unknown · NOT RUN | Answered earlier | Answered earlier |

## Recommendations (provisional, documentation only)

1. **Best general-purpose Live model: gemini-live-1.**
   - It is the only GA model that works on the BidiGenerateContent transport SPIDY already has.
   - It supports function calling, barge-in, pictures and video, resumption and long connections.
   - Google names it as the migration target for every older Live model.
   - Response speed is not a factor here: no latency has been measured.
2. **Best full-duplex model: gemini-live-duplex-1.** It is the only full-duplex model. For SPIDY it suits only an **explicitly started** conversation, for three documented reasons:
   - It is billed every connected minute, even in silence.
   - It is documented as not for always-on apps.
   - It is English-optimised and takes no typed turns.

   It must not replace the wake word or Parakeet.
3. **Best supported model for multilingual use: gemini-live-1, unconfirmed for Tamil.** The documentation doesn't name Tamil for any Live model. The *Tamil text* and *Tamil voice* checks decide this.
   - If both fail, Tamil stays where it works today: Parakeet STT, then the normaliser, then the `generateContent` planner, which handles Tamil text.
4. **Remaining limitations:**
   - No key is saved, so nothing is measured. These recommendations may change after the first real run.
   - Tamil is not in any Live model's documented language list.
   - Live models answer in audio. Text reaches SPIDY only as transcripts.
   - The duplex protocol is documented only through SDK code, so SPIDY's client is unconfirmed.
   - Audio+video sessions last 2 minutes without context compression.
   - Video is at most 1 FPS.
   - The test voice is a synthetic English voice. Real Tamil, Tanglish and accented speech, and noisy rooms, are not covered.
   - Latency will be measured from this one computer and connection.
   - The two 2.5 models are not in the current documentation.
   - Making Live a planner would need the safety gate applied to every streamed tool call. That is a design step, not done.
