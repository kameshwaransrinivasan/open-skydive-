# Voice baseline report

> **Scope note (28 December 2026):** Text-to-Speech is intentionally excluded from SPIDY COMPUTER; the TTS lines below are history. SPIDY COMPUTER supports voice input through existing Parakeet STT and displays responses as text. Text-to-Speech is intentionally excluded.

27 December 2026. Phase 0 of the real-time voice directive. This covers the whole voice path as found. STT measurements are in `STT_BASELINE_REPORT.md`.

## Components
| Component | State on this computer | Evidence |
|---|---|---|
| Parakeet Tamil Kili INT8 STT | **Present** at `<synced drive>\SPIDY-STT`, with its venv and model. SPIDY COMPUTER 0.3.0 does not use it, because the earlier directive removed STT. The 0.2.0 integration is in commit `24cb357`. | `STT_BASELINE_REPORT.md` |
| SPIDY Tanglish Normalizer | Present in the STT workspace (`scripts/`). SPIDY COMPUTER also has its own `src/main/spidy/language.ts` for stop phrases and wake-word stripping. | Agent 1, Agent 2 |
| Wake word ("Spidy", "Hey Spidy") | **Engine missing.** `C:\SPIDY-WakeWord` is gone; only a shortcut last used on 17 Dec remains. `<synced drive>\SPIDY-WAKEWORD` (`spidy_multiwake_v0_1.onnx`) is absent too. Deep searches of C:, D:, G:, AppData and Program Files found nothing. The host `sidecars/spidy_wakeword_host.py` is still in the repo. | Agent 1 |
| TTS | **None exists.** The repo has no TTS calls, there is no `SPIDY-TTS` folder, and SPIDY Brain's `speak()` hook is empty. SPIDY-TRAINING's rules say the owner's friend makes the TTS. A separate OpenJarvis checkout has Kokoro and SAPI code; it is not SPIDY's approved TTS and is not used. `D:\SPIDY-JARVIS-VOICE-DATASET-0.2.2` prepares voice clips; it is not an engine. | Agents 1, 5 |
| SPIDY Brain | **Not running software.** It exists only as archived library code in `C:\SPIDY-TRAINING\archive\application\brain` (47 offline tests pass). It has no pipe client to SPIDY COMPUTER's `\\.\pipe\spidy-computer`, and its interface (one action at a time) differs from `bridge.ts` (whole tasks). | Agent 5 |
| Microphone | "Microphone Array (Realtek(R) Audio)", 48 kHz | Agent 1 |

## 0.2.0 voice pipeline (as it was)
1. **Capture:** WASAPI capture, then energy VAD.
2. **Partials:** every 0.7 s the whole utterance so far was decoded again. Cost grows with the square of the length, and early words flip.
3. **Final:** one final decode at the end of speech, then the normalizer.
4. **Early action:** `early.ts` opened an app from a partial transcript:
   - outside the orchestrator;
   - without `gate()`;
   - without a record in the task;
   - not tied to Stop.
5. **Instructions:** final text went to `instruct()`. Every new instruction cancelled the running action.

## Risks found (and the 0.3.0-voice answer)
| Risk | Answer in the new design |
|---|---|
| A partial transcript triggered an open without the safety gate | Early starts go through the same `gate()` and the action ledger. They cover known apps and sites the person named only. |
| "vendam" or "cancel" in a partial stopped everything | Only explicit stop phrases stop. Other negations are corrections that cancel the obsolete pending actions only. |
| Sound from a video SPIDY plays is heard as a command | While audio plays, each command needs the wake word. (The wake-word engine is missing, so on this computer voice input pauses during playback instead.) |
| SPIDY's own speech is heard as a command | There is no TTS today. When it exists, the mic is gated while SPIDY speaks. |
| The owner's own STT script saves recordings to Google Drive | SPIDY's sidecar keeps audio in memory for the session only. Keeping it is opt-in and stays local. |
| A spoken "yes" approves a sensitive action | Approval stays a click in the panel. A partial transcript never authorizes anything irreversible. |
| Running the engine from Google Drive costs ~3 s more at load | Accepted. The path is a setting. Copying the engine is the owner's choice. |
| RAM: STT ~1.0–1.35 GB plus Qwen on an 8 GB laptop | The STT sidecar runs only while voice is on. Qwen stays on the GPU at one fixed context, so it never reloads. Memory is measured in the test report. |
