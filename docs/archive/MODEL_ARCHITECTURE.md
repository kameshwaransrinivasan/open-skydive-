# Model architecture

## Providers

Only three exist in 0.2.0. Anything else, including settings left from Slipstream, is refused and listed once at startup.

| Provider | Where | Key | Adapter | Notes |
|---|---|---|---|---|
| **Google Gemini API** | Cloud (the only cloud provider) | Required; Windows Credential Manager | `providers/gemini.ts` | Streaming `streamGenerateContent`, images, tools, JSON schema output, thinking control |
| **Ollama** | This computer | None | `providers/ollama.ts` | `/api/chat` streaming, images, tools |
| **LM Studio** | This computer only (`127.0.0.1` / `localhost`; other hosts are refused) | None | `providers/lmstudio.ts` | OpenAI-compatible `/v1/chat/completions`. `/api/v0/models` reports vision, tool use and load state. |

Removed: OpenAI, Anthropic, OpenRouter, "compatible" endpoints, DeepSeek, and the Anthropic SDK. The Claude Code, Codex and Gemini CLIs are **not** model providers for SPIDY. Craft Anything needs one of them as its own builder; that is Craft's requirement (CRAFT_ANYTHING_INTEGRATION.md).

**Routing.** Every model request (planner, picture understanding, REA's explanations) goes to the model chosen as **Main model**. The optional checking model and fallback are used only if you choose them. A failure names the model, its provider and, for local servers, the address. When Gemini is the main model, nothing is sent to a local address; when a local model is the main model, one quick request at start checks that its server answers. Tested in `I-routing`.

**No silent switching.** A task uses the model you chose. A fallback model runs only if you add it yourself in Settings. The panel and Settings always show the active model as "Gemini · cloud" or "Ollama · local". If a model fails, the task fails and says so; it never moves to another provider.

## Current configuration (owner's decision, 23 December 2026)

- **Active model: Google Gemini**, entered by the owner in Settings › Models. Its key goes to Credential Manager.
- **Local model (owner's decision, 23 December 2026):** Ollama 0.40.25 is installed with `qwen3-vl:2b-instruct` (Q4_K_M, 1.7B, vision and tools). It is available in Settings › Models but is the main model only if you choose it there; your settings were not changed. LM Studio stays supported. The owner's Qwen3.5-4B fine-tuning is untouched. See [QWEN3_VL_INTEGRATION.md](QWEN3_VL_INTEGRATION.md).
- **Speech is unchanged:** Parakeet Tamil Kili INT8 is the only STT, with the SPIDY Tanglish normalizer and SPIDY WakeWord.

## Model discovery (no model ID in the code)

*Find models* calls `models.list`, following every page. For each model it shows exactly what Google lists:

- display name
- input and output token limits
- `supportedGenerationMethods`
- the `thinking` flag

`generateContent` means the model can be SPIDY's main model. `bidiGenerateContent` means the Live API. Models that offer only the Live API are counted but cannot be chosen to plan. SPIDY never picks a model itself.

*Test connection* then really tries each ability and shows the result. A listing is never taken as proof.

| Ability | How it is tried |
|---|---|
| Streaming | "Count from 1 to 40": number of streamed pieces, and time to the first text |
| Text | The same reply must not be empty |
| Pictures | A red and blue test picture: the reply must name both colours |
| Tools | `get_weather`: the model must call it, with Paris as the city |
| Structured output | A JSON schema; the reply must parse and contain the field |

The model ID is checked against the discovered list by `tests/integration/gemini-live.test.ts`.

## Pictures (image understanding)

- **Screen:** with *Send pictures* on, one screen picture goes with each planning turn. It starts **on** when settings are copied from Slipstream, whose test runs had left it off.
- **Pictures from you:** paste, drop, or 📎 up to 3 pictures in the panel. Each is re-drawn in the panel as a JPEG of at most 1600 px, which also drops photo metadata. They are sent after the screen picture with the instruction, and kept **in memory for that task only**; the session history records only how many there were. Text inside them is treated as data, not instructions. A model whose test showed it cannot see pictures refuses them instead of silently ignoring them.

## Gemini Live API: what was built, and why it is not the planner

The Live evaluation is in `providers/live-eval.ts`, on the transport in `providers/gemini-live.ts`. The key goes in the `x-goog-api-key` header, never in the URL. *Check Live API* in Settings › Models and `npm run test:live` both run it. It checks 14 things per model: session, audio, text, picture, video frames, streaming, tool calling, interruption, barge-in, latency, stability, errors, Tamil text and Tamil voice.

- Every check is graded against values picked at random for that run: sums to add, code words, and **random test frames** (a shape, a colour and a two-digit number, drawn by `live-frame.ts`; never the screen). Grading is strict: naming a second colour fails.
- Transcription-only models are graded on their transcript. Their assistant checks are *not applicable*, not failures.
- The full-duplex model is served only on the **Live Interactions API**. It is evaluated there with spoken questions, because it takes no typed turns.
- Results and method: [GEMINI_LIVE_TEST_REPORT.md](GEMINI_LIVE_TEST_REPORT.md). Comparison: [GEMINI_LIVE_COMPARISON.md](GEMINI_LIVE_COMPARISON.md).

Even if Live works, SPIDY keeps planning through `generateContent` for now. Every command must pass the local safety gate before it runs, and the planner's line-per-command stream is built for that. Using Live as the planner would need the gate on each streamed tool call and a way to stop the session's own actions. That is a design step to take only after the probe shows which models and modalities the key really has.

## How the model sees the screen

| Part | What it does |
|---|---|
| Local capture (`ui/capture.ts`) | A continuous Chromium desktop stream, held in a hidden window. Frames are drawn on demand. |
| Change tracking (`desktop-live.ts`) | A 96×54 brightness signature after each action, to know when the screen has settled and whether anything changed |
| Model input | **One JPEG per planning turn**, plus the accessibility control list and window titles. With *Send pictures* off, the control list only. |

This is **sampled frames, not live video**. The local capture is continuous; the model's view is not. SCR-02 is therefore BLOCKED, not VERIFIED.

### What continuous model viewing would need

The only allowed provider with a real-time video interface is Gemini, through the Live API. A session probe now exists (above). It shows whether a model accepts video frames and audio, but it is not used for tasks, for two reasons:

1. The real API has not been tried yet (no key so far).
2. Planning, the safety gate and verification work in turns, where each command is judged before it runs.

SCR-02 stays as it is in the acceptance matrix until both are resolved.

Ollama and LM Studio models have no streaming video input. Measured with qwen3-vl:2b on this card: ~1.1 s to encode each picture plus the answer, so a frame every few seconds at most.

## Model speed

`speedConfig(model, speed)` in `gemini.ts`:

| Model | Default | Fastest |
|---|---|---|
| gemini-3.x | provider default | `thinkingLevel: "low"` |
| gemini-2.5-pro | default | `thinkingBudget: 128` (its minimum) |
| gemini-2.5-flash, flash-lite | default | `thinkingBudget: 0` |
| Others, and Ollama and LM Studio | — | No change; Settings says so |

## Hardware rules (8 GB memory, 4 GB VRAM)

- Only one planner model is used at a time. If you add an optional checking model, use the same local model or Gemini: two different local models would not both fit in 4 GB of VRAM.
- Parakeet STT runs on the CPU (onnxruntime CPU) and takes about 1 GB of memory, so it never competes for VRAM with a local vision model.
- Model replies stream; there is one request in flight per task. Each new instruction aborts the old stream.
- Installed local model: qwen3-vl:2b-instruct at Q4_K_M. At context 4096 it is 100% on the GPU (1.8 GB); at 6144 and above about a quarter moves to the CPU.
- Local limits (Settings › Models, per model): context 4096, answer 512 tokens, unload after 2 min. Out of memory: unload, wait, retry once, then explain.

## Status on this computer

| | |
|---|---|
| Gemini | Implemented: discovery, streaming, pictures, tools, JSON, Live probe. Unit-tested against local servers. **Real API: not yet tested. The owner is entering a new key in Settings › Models.** Then `npx vitest run tests/integration/gemini-live.test.ts`. |
| Ollama | **Verified on the real model** (`qwen3-vl:2b-instruct`, Ollama 0.40.25): text, streaming, pictures (10 of 11 checks), tools, status, unload, offline message, reload after restart. The fixture agent suite passes 8 of 8 with it. Desktop tasks are weak; see QWEN3_VL_INTEGRATION.md. |
| LM Studio | Implemented; unit-tested; kept for future local use. Not installed, and not required. |
