# Architecture

SPIDY COMPUTER is an Electron app with one small native helper and two Python sidecars that use the existing SPIDY speech engines. It follows the publicly observable behaviour of OpenAI's Skydive (SKYDIVE_REFERENCE_AUDIT.md), but it is not an OpenAI product.

```
 panel  overlay(s)  workspace  capture (hidden)        renderer pages: sandboxed, one bundle, chosen by ?view=
   │        │          │           │ desktop stream → frames on demand
   └────────┴── api ───┴───────────┘
                 │
          main process (src/main/main.ts)
 ┌─────────────┬───────────────┬──────────────┬────────────────┬──────────────┬──────────┐
 Orchestrator  spidy/voice     providers/     engines/         spidy/memory   Store
 (agent/)      SpidyStt        gemini         REA, Craft       spidy/bridge   settings,
   │           SpidyWakeWord   ollama         (MCP on stdio)   (named pipe)   sessions
   │             │ JSON lines  lmstudio
   │           sidecars/spidy_stt_service.py ── C:\SPIDY-STT\.venv  (Parakeet INT8, normalizer, DeepFilterNet3)
   │           sidecars/spidy_wakeword_host.py ─ C:\SPIDY-WakeWord\.venv  (Spidy / Hey Spidy)
 LiveDesktop
   └── spidy-helper.exe (native/Helper.cs), JSON lines on stdio
       SendInput · low-level input hooks · Keep Focus · UI Automation · Credential Manager · epochs
```

## Main decisions

| Decision | Why |
|---|---|
| Electron and TypeScript, with a C# helper built by the compiler included in Windows | This computer has no Rust, MSVC or .NET SDK; building needs only Node |
| Speech runs in the SPIDY engines' **own** venvs as sidecars | No duplicated models or code, nothing copied into the app, and the engines stay owned by their folders. The installer carries only two small `.py` files. |
| The sidecar owns the microphone (WASAPI via sounddevice) | Raw 48 kHz audio straight from the Realtek array; no browser resampling or automatic gain control |
| Models receive **sampled frames**, not video | No allowed provider offers it in a testable way here. See MODEL_ARCHITECTURE. |
| One command per line, run as each line ends | Works with any text model, and the first action happens before the plan is complete. This parser shape was first seen in Freefall (MIT) during 0.1.x; no Freefall code or dependency exists, and Freefall was not consulted for 0.2.0. |
| Controls before coordinates | Commands name `#N` from the accessibility tree; the position is read again just before the click |
| Epochs | Every action carries the number of the moment it was planned in. Stop, takeover or a new instruction raises the number, and the helper refuses older ones. |
| Local safety gate | Every command is judged in code before it runs (English, Tamil and Tanglish), whatever the model says |

## The loop (`agent/orchestrator.ts`)

1. **Observe**: windows, controls and one frame. Password boxes are blacked out before the picture leaves the capture window.
2. **Plan**: the prompt holds the task, anything added since, results so far, controls, custom instructions and remembered preferences. The reply streams into `LineParser`.
3. **Gate**: `gate()` in `agent/decide.ts` allows, asks or refuses.
4. **Act** through the helper, limited to the intended window. With Keep Focus, keyboard steps wait while you are typing to SPIDY, and focus returns to the panel after each step.
5. **Settle and verify**: wait for the picture to settle, read fields back, and record the outcome.
6. **Continue or recover**: a repeated command with no effect is refused; a `done` right after a failure is challenged.

**Voice.** Partial transcripts go to the panel. A stable "stop" stops at once; a stable "open X" clause opens X early. The final, with the wake phrase removed and confirmed if the normalizer was unsure, goes to `instruct()` exactly as typing does. The raw transcript is kept with it.

**Takeover.** Input that is not SPIDY's own cancels the current step. The task resumes after the quiet time, or waits for Resume or "continue" if automatic resume is off.

## Data on disk

`%APPDATA%\SPIDY COMPUTER` holds:

- `settings.json`
- `sessions/` (text only)
- `memory.json` (text preferences)
- `spidy-link.token`
- `investigations/`, `rebuilds/`

On first start, Slipstream's settings and history are **copied** from `%APPDATA%\Slipstream`; that folder is left in place. Frames and audio are never written. Keys are in Windows Credential Manager under `SPIDY COMPUTER/model-<id>`; old `Slipstream/` keys are still read and are deleted together with the model. Engines stay in `%LOCALAPPDATA%\Slipstream\engines` when already there. Rebuilt projects go to `Documents\SPIDY COMPUTER Projects`.
