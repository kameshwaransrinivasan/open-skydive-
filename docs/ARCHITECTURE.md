# Architecture

_1 January 2027: speech-to-text is TinyASR in SPIDY's own native engine (`native/asr`, `spidy-asr.exe`); Parakeet and the Python sidecar were removed (TINYASR_COMPLETE_INTEGRATION_REPORT.md). Updated 29 December 2026 (diagram: screen-change pipeline, safety gate, window module; separate wake engine removed). 28 December 2026: Qwen3.5-2B through local Ollama is the only reasoning model. The owner's existing Parakeet Tamil Kili STT is kept and improved (incremental voice, transcript-based wake word). Gemini, LM Studio, the checking model, the fallback model, REA and Craft Anything are removed._

**SPIDY COMPUTER supports voice input through TinyASR and displays responses as text. Text-to-Speech is intentionally excluded.**

SPIDY COMPUTER is an Electron app with one small native helper and a native speech engine (`spidy-asr.exe`: Rust, WASAPI, TinyASR Tamil model, JSON Lines over stdio); the voice path is described in TINYASR_COMPLETE_INTEGRATION_REPORT.md (REALTIME_VOICE_ARCHITECTURE.md describes the earlier Parakeet design). It follows the publicly observable behaviour of OpenAI's Skydive (SKYDIVE_REFERENCE_AUDIT.md), but it is not an OpenAI product. The detailed 0.3.0 design and its reasons are in ARCHITECTURE_REPORT.md and MODEL_COMPATIBILITY_REPORT.md.

```
 panel  overlay(s)  workspace  capture (hidden)        renderer pages: sandboxed, one bundle, chosen by ?view=
   │        │          │           │ desktop stream → frames on demand
   └────────┴── api ───┴───────────┘
                 │
          main process (src/main/main.ts)
 ┌─────────────┬───────────────┬──────────────┬──────────────┬──────────┐
 Orchestrator  spidy/voice     providers/     spidy/memory   Store
 (agent/)      SpidyStt        ollama         spidy/bridge   settings,
   │             │ JSON lines  (+ guard)      (named pipe)   sessions
   │           bin/spidy-asr.exe ─ models/tinyasr (TinyASR Tamil, SHA-256 checked; wake "Spidy" / "Hey Spidy" from its transcript)
   │                           │
   │                           └── Ollama on this computer (127.0.0.1:11434 by default) ── qwen3.5:2b-q4_K_M
   ├── observer.ts (timestamped frame ring, 8 MB) → video.ts / changes.ts / compare.ts (earlier + current frames, Windows facts, Qwen reading)
   ├── decide.ts + approval.ts (fail-closed gate, approvals bound to the exact action)
   ├── windows/ locate · monitors · frames · dialogs · lifecycle (one window module for every consumer)
 LiveDesktop
   └── spidy-helper.exe (native/Helper.cs), JSON lines on stdio
       SendInput · low-level input hooks · Keep Focus · UI Automation · epochs
```

## Main decisions

| Decision | Why |
|---|---|
| Electron and TypeScript, with a C# helper built by the compiler included in Windows | This computer has no Rust, MSVC or .NET SDK; building needs only Node |
| **One model: Qwen3.5-2B in Ollama on this computer** | Owner directive. `createAdapter` refuses any other kind, any tag that is not `qwen3.5:2b[-quant]` (cloud tags included) and any address that is not 127.0.0.1, localhost or [::1] (`providers/index.ts` `assertQwen`). There is no fallback. |
| **One speech-to-text engine: TinyASR** (27 Dec: none; 28 Dec: Parakeet; 1 Jan: TinyASR) | Qwen3.5-2B has no audio input, so speech becomes text on this computer first; no fallback engine. |
| The wake word is spotted in the speech engine's own transcript (no separate wake engine) | One engine, one model; the recognizer is biased towards "Spidy" / "Hey Spidy". |
| A stream guard between the model and the parser (`providers/guard.ts`) | Removes `<think>` text, and stops a looping, endless or over-long answer before it can act twice |
| Models receive **sampled frames**, not video | Ollama takes images; one JPEG per planning turn, only if the model reports vision |
| One command per line, run as each line ends | The first action happens before the plan is complete. This parser shape was first seen in Freefall (MIT) during 0.1.x; no Freefall code or dependency exists. |
| Controls before coordinates | Commands name `#N` from the accessibility tree; the position is read again just before the click. Drawings must be on a numbered control. A click where no named control is asks first. |
| Epochs | Every action carries the number of the moment it was planned in. Stop, takeover or a new instruction raises the number, and the helper refuses older ones. |
| Local safety gate | Every command is judged in code before it runs (English, Tamil and Tanglish), whatever the model says |

## The loop (`agent/orchestrator.ts`)

1. **Observe**: windows, controls and one frame. Password boxes are blacked out before the picture leaves the capture window.
2. **Plan**: the prompt holds the task, anything added since, results so far, controls, custom instructions and remembered preferences. The reply streams through the guard into `LineParser`.
3. **Gate**: `gate()` in `agent/decide.ts` allows, asks or refuses.
4. **Act** through the helper, limited to the intended window. With Keep Focus, keyboard steps wait while you are typing to SPIDY, and focus returns to the panel after each step.
5. **Settle and verify**: wait for the picture to settle and record the outcome. A step Windows does not answer in time is reported as "outcome unknown".
6. **Finish**: when actions were taken, Qwen3.5-2B checks the final screen against the task. A NO sends it back to work; without a YES the answer says it could not be confirmed.

**Wake word.** "Spidy" / "Hey Spidy" shows the panel. Nothing is transcribed.

**Takeover.** Input that is not SPIDY's own cancels the current step. The task resumes after the quiet time, or waits for Resume or a typed "continue" if automatic resume is off.

## Data on disk

`%APPDATA%\SPIDY COMPUTER` holds:

- `settings.json` (one model: Qwen3.5-2B)
- `sessions/` (text only; kept in memory only when history is off)
- `memory.json` (text preferences)
- `spidy-link.token`
- `investigations/`, `rebuilds/`

On first start, Slipstream's settings and history are **copied** from `%APPDATA%\Slipstream`; that folder is left in place. Frames and audio are never written. SPIDY COMPUTER stores no keys; keys saved by earlier versions for removed models stay in Windows Credential Manager untouched (the start-up notice says so). Engines stay in `%LOCALAPPDATA%\Slipstream\engines` when already there. Rebuilt projects go to `Documents\SPIDY COMPUTER Projects`.
