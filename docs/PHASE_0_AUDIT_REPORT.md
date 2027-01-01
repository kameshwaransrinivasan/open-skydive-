# Phase 0: forensic audit (read-only)

> **Scope note (28 December 2026):** Text-to-Speech is intentionally excluded from SPIDY COMPUTER; the TTS lines below are history. SPIDY COMPUTER supports voice input through existing Parakeet STT and displays responses as text. Text-to-Speech is intentionally excluded.

SPIDY COMPUTER, 27 December 2026. Done by five specialist agents and reviewed by the team lead before any code changed. The audit worked against the tree as it was then: 0.2.0, uncommitted on top of commit 9b69cf0. That tree is now preserved as commit `24cb357` on branch `qwen35-migration`.

The full working reports are in the session scratchpad: `agent1_codebase_audit.md`, `agent2_model_compat.md`, `agent3_vision_overlay.md`, `agent4_automation.md` and `agent5_safety_qa.md`. This file gives their findings, checked and consolidated. Everything below is cited from the source. Anything nobody could confirm is marked **UNVERIFIED**.

## The directive being audited against

- **One model:** Qwen3.5-2B (`Qwen/Qwen3.5-2B`) is the only runtime model.
  - No Gemini, OpenAI, Anthropic, OpenRouter, DeepSeek or Qwen3-VL-2B.
  - No fallback model, and no cloud route.
- **Voice:**
  - No speech-to-text engine of any kind.
  - Keep the existing text-to-speech, and keep the wake word where that is technically sound.
- **Integrations:** REA and Craft Anything stay genuine and live inside Work. Graphify is for development only. No Freefall and no OpenSkydive.
- **Interface:** navigation is Work, Sessions and Settings only. No demo data. No buttons that do nothing.
- **Matrix:** all 82 rows keep their IDs and definitions, and statuses must rest on evidence.

## What was found

### Architecture (Agent 1, with Graphify)
- **Stack:**
  - Electron 45 with a React renderer and TypeScript.
  - A C# native helper (`native/Helper.cs`, about 780 lines) that speaks one JSON object per line over stdin and stdout.
  - Python sidecars for speech.
- **Graphify** (`graphify update .`): 1577 nodes, 3517 edges and 95 communities, with no import cycles.
  - The single most connected piece is `start()` in `src/main/main.ts`, one 328-line function.
  - There were no duplicate implementations.
  - Seven API calls are never used by the UI.
- **Preserved user data:**
  - `%APPDATA%\SPIDY COMPUTER`: settings, 9 sessions and the SPIDY link token.
  - `%APPDATA%\Slipstream`: 3 sessions, 1 investigation and 1 rebuild.
  - The engines in `%LOCALAPPDATA%\Slipstream\engines`.
  - The 23 December demo backup.
  - API keys in Credential Manager. Nothing in the user's data was deleted.

### Model routes that broke the directive (Agents 1, 2, 4)
- **Gemini:** a Gemini provider (`providers/gemini.ts`) and the Gemini Live evaluation (`gemini-live.ts`, `live-eval.ts`, `live-frame.ts`, `test-speech.ts`), reachable from Settings.
- **LM Studio:** an LM Studio provider that accepted any model and did **not** strip thinking text.
- **An automatic fallback model** (`orchestrator.ts:113`, `fallbackId`).
- **A second "checking" model** (`orchestrator.ts:290`). Worse, if the check errored, the code treated it as success: `.catch(() => 'YES')`.
- **Decisions made by code instead of the model:**
  - `plainOpen` opened apps from a regular expression.
  - `namedControl` drew a box on its own guess when the model forgot to point.
- **The saved main model was `qwen3-vl:2b-instruct`**, which is now forbidden, and Ollama had no models downloaded.

### Voice (Agents 1, 2, 5)
- **Speech-to-text was fully wired:**
  - the Parakeet sidecar `sidecars/spidy_stt_service.py`;
  - `SpidyStt` in `spidy/voice.ts`;
  - early action from partial transcripts in `spidy/early.ts`;
  - the panel microphone button and the Settings › Voice section.
- **`C:\SPIDY-STT` and `C:\SPIDY-WakeWord` no longer exist on this computer**, so the voice evidence from 23 December cannot be reproduced.
- **The wake word is a keyword spotter, not speech-to-text.** It works from a score per audio frame against a threshold and produces no text. Its only action was to start speech-to-text.
- **The model cannot hear.**
  - The Qwen3.5-2B model card says nothing about audio.
  - `config.json` has no `audio_config`.
  - The official chat template accepts only image, image_url, video and text, and raises an error on anything else.
  - Ollama lists the model's inputs as "Text, Image".

  **Voice input is BLOCKED.**
- **No text-to-speech exists in this repo.** The only speech synthesis was the Windows synthetic voice used to make test audio for the Gemini Live checks. The text-to-speech to preserve belongs to the main SPIDY assistant, which talks to SPIDY COMPUTER through the local named pipe (`spidy/bridge.ts`). That link is kept.

### Screen and overlay (Agent 3)
- **Capture:** a live Chromium desktop stream (1–15 fps) held by a hidden window. Each planning turn takes one frame, scaled to 1024 or 1366 px and JPEG-encoded, kept in memory only.
- **Privacy in capture:** password fields are blacked out, and if the controls cannot be read, no picture is sent. SPIDY's own windows use `setContentProtection` so they are left out of the capture.
- **Change detection:** a 96×54 brightness signature.
- **Missing pieces:**
  - no choice of monitor;
  - no relevant-frame selection;
  - the frame's time was never given to the model.
- **Grounding:**
  - The UI Automation tree supplies up to 220 elements, numbered `#N`.
  - Drawings could also use raw coordinates from the model, checked only for being inside the picture. That breaks "never draw from guessed coordinates".
- **DPI and monitors:** the helper is Per-Monitor-V2 aware. Input coordinates span the whole virtual screen, so negative-origin monitors are handled. Multiple monitors and rotation were never tested (**UNVERIFIED**).

### Automation and control (Agent 4)
- **The helper:**
  - SendInput with SPIDY's own tag on every event;
  - UI Automation invoke, set value and focus;
  - launches limited to installed apps and http, https, mailto and ms-settings addresses;
  - window list, element snapshots and a credential vault.
- **Stop:** every route reaches one `stopAll`. The model stream is aborted, the helper's epoch moves on, and the helper checks the epoch before each injected event, about every 8 ms.
- **Gaps found:**
  - No per-call timeouts, so a hung UI Automation call could block Stop.
  - Moving the mouse while SPIDY was thinking did not pause it.
  - The reported 3 ms and 8 ms stop figures measured only the inside of the cancel function, not the full path.
  - A Freefall credit comment in `Helper.cs` and `commands.ts`.

### Safety and privacy (Agent 5)
- **Type check and tests:** `tsc` passed, and the unit tests passed 132 of 132.
- **Data leaving the computer:** Gemini received screenshots. Ollama was not restricted to this computer. REA findings went to the main model, whichever it was. Craft Anything's builder was a cloud coding agent (Claude Code, Codex or Gemini).
- **Ways past the safety check:**

  | | Bypass |
  |---|---|
  | B1 | A click by position where Windows reports no control |
  | B2 | Enter in a web form, and send shortcuts outside the known messaging apps |
  | B3 | Any web address opened without asking |
  | B4 | A REA website investigation started without asking |
  | B5 | Typed private numbers |

- **Electron:** context isolation, sandboxing and a strict content security policy are on. But the speech engine folder was a free-text setting that chose which `python.exe` to run.
- **Disk:** sessions are written to disk with no "don't keep history" mode. `store.ts:72` forced "Send pictures" back on.

### The 82 rows
- Every source and test file the matrix cited exists.
- The VERIFIED evidence was gathered before the current code changed, so it no longer counts until re-run.
- 15 rows depend on speech-to-text, and 2 rest on Gemini-only evidence.
- Several inconsistencies were corrected; see the matrix's own change list.

## Decisions taken from this audit
1. **Runtime:** Ollama 0.40.26 on this computer with `qwen3.5:2b-q4_K_M` (1.9 GB) is the only model. The owner approved the download. Everything else is removed: Gemini, LM Studio, the fallback model and the checking model. See `MODEL_COMPATIBILITY_REPORT.md`.
2. **Speech-to-text and voice:** speech-to-text is removed. The voice-input rows are BLOCKED with the evidence above. The wake word is kept as a keyword spotter that opens the panel for typing, but its engine is missing on this computer, so it can't run here. The SPIDY link to the main assistant, which has its own text-to-speech, is kept.
3. **Craft Anything:** it builds with the same local Qwen3.5-2B through Ollama's OpenAI-compatible endpoint, which Craft supports as `openai_compatible`. The cloud agent backends in SPIDY's private Craft settings are turned off, not deleted.
4. **Grounding:** the model chooses a number on a numbered set of marks, and the deterministic code supplies the coordinates. Drawings are allowed on numbered controls only.
5. **Safety:** B1–B5 are closed with confirmations. Verification uses the same model, and an error or an unclear answer is never counted as success.
6. **Test evidence:** all VERIFIED rows move to TESTED until the integration suites are re-run on the new build.

The architecture that follows from these decisions is in `ARCHITECTURE_REPORT.md`.

---

# Phase 0, round 2: real-time voice directive (27 December 2026, night)

The owner's newest directive **reverses** the "no STT" decision above. Its requirements:
- Keep and improve the existing Parakeet Tamil Kili INT8 STT, adding incremental listening, early safe actions and continuous task context.
- Keep Qwen3.5-2B as the only LLM.

Five agents audited read-only. Their reports are in the session scratchpad (`voice\agent1_stt_baseline.md` … `agent5_safety_brain_qa.md`).

| Area | Finding | Detail |
|---|---|---|
| STT | The engine is present at `<synced drive>\SPIDY-STT`. Native streaming is **not possible** (encoder has no cache tensors; upstream says so). Rolling 1 s chunks with 6 s back and 2 s ahead: 280 ms per step, 18.8% word difference. 0.2.0's re-decode grows with the square of the length. | `archive/STT_BASELINE_REPORT.md` |
| Wake word, TTS, Brain | All three **missing** on this computer. TTS is reserved to the owner's friend. Brain exists only as archived library code with no pipe client. | `archive/VOICE_BASELINE_REPORT.md` |
| Intent (Qwen) | Qwen3.5-2B classifies speech types poorly (33–54% across 52 cases; 0 of 10 partials marked incomplete). It rewrites a stable clause well (21/24, ~180 ms). Rules pick the correction target 12/12. **Rules classify, Qwen rewrites.** Native tool calls parse correctly on 0.40.26, but the model chose wrongly 3 of 6 times, so the line protocol stays. | Agent 2 |
| Execution | Actions have no IDs or memory past a turn. Every new instruction cancels the running step. Interrupted effects go unrecorded, so they get repeated. Website addresses open in the default browser in a new tab. Stop does not block a task that is already starting. | Agent 4 |
| Observation | There is no observation while acting and no frame history. YouTube links lose their numbers (45 kept, links ranked last). There is no separate pointer and no neighbour lookup. Grabbing a frame costs 29 ms and 107 KB; a UIA snapshot of a Chromium page took up to 5 s. | Agent 3 |
| Safety | 0.2.0's early open skipped `gate()` and Stop. "vendam" counted as a full stop. Audio from the media SPIDY plays can be heard as commands. Approval must stay a click. Audio must stay in memory only. | Agent 5 |

**Bugs found and fixed during the audit** (commit `42c8d73`):
1. **Helper restart:** after a helper restart the app's epoch was never reset, so every action was refused. Fixed in `helper.ts`.
2. **Context size:** the context size changed per request, so Ollama reloaded the model (11.6 s each time). It is now one fixed num_ctx.

**Conflict for the owner:** `C:\SPIDY-TRAINING\CLAUDE.md` says "Do not run any Qwen inference on my laptop", while SPIDY COMPUTER runs Qwen3.5-2B locally by the newer directive.

The architecture that follows is in `REALTIME_VOICE_ARCHITECTURE.md` and `TASK_CONTEXT_DESIGN.md`.
