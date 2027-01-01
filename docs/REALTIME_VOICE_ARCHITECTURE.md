# Real-time voice architecture (SPIDY COMPUTER 0.4)

27 December 2026. This is the team lead's decision after the Phase 0 audit (`PHASE_0_AUDIT_REPORT.md` § Voice, `archive/STT_BASELINE_REPORT.md` and `archive/VOICE_BASELINE_REPORT.md`). It extends the 0.3.0 architecture (`ARCHITECTURE_REPORT.md`) and does not replace it.

Goal: **the person speaks step by step; SPIDY understands step by step, remembers everything and works step by step.**

## Pipeline
```
Mic (WASAPI, Realtek array) ── sidecar process, never blocked by anything else
  → energy VAD (pre-roll, end of speech after 500–600 ms of silence)
  → Parakeet Kili INT8, chunked rolling window: every 1 s of new audio, encode 6 s back + 1 s chunk + 2 s ahead
      committed words (inside the chunk, exact frame times) + tentative tail (look-ahead, may change)
  → SPIDY Tanglish Normalizer (raw and normalized kept apart, corrections audited)
  → events: partial · commit · revision · final · timing
──────────────────────────── main process (Electron), asynchronous ────────────────────────────
  → Stop check on EVERY partial (raw and normalized), before anything else
  → Segment tracker: a clause is STABLE when it is committed, or the same in 2 partials, or final
  → Intent rules: stop / correction / follow-up / new action / question (guide) / incomplete
  → Qwen3.5-2B (temperature 0, fixed context): rewrites ONE stable clause into a plain command; never chooses the type
  → Task context update (segments, corrections, actions)  ──▶ panel shows raw + normalized live
  → Early start: low-risk ledger actions (open a known app, go to a site the person named)
  → Orchestrator turn: OBSERVE → UNDERSTAND → PLAN (Qwen) → VALIDATE (gate) → EXECUTE (ledger + helper)
                       → OBSERVE AGAIN (observer) → VERIFY (Qwen + deterministic checks)
```
These are honest names. "Chunked rolling-window inference" is what the STT does, and it is never called native streaming. "Timestamped frame sequence" is what screen understanding uses, and it is never called video.

## Modules and ownership (Phase 1)
| Module | File(s) | Owner |
|---|---|---|
| STT sidecar: rolling windows, events, file and replay ops, in-memory audio | `sidecars/spidy_stt_service.py` (restored from `24cb357` and improved) | Agent 1 |
| STT client: process, protocol, mute, devices | `src/main/spidy/voice.ts`, `src/main/spidy/sidecar.ts` | Agent 1 |
| Segment tracker, intent rules, Qwen clause rewrite | `src/main/voice/intent.ts` (new) | Agent 2 |
| Task context: goal, segments, corrections, decisions, prompt block | `src/main/agent/task-context.ts` (new), `src/main/agent/prompt.ts` | Agent 2 |
| Stop phrases, Tamil and Tanglish words, wake stripping | `src/main/spidy/language.ts` | Agent 2 |
| Action ledger: IDs, states, dedup keys, correction cancel, early start | `src/main/agent/execution.ts` (new), `src/main/agent/orchestrator.ts` | Agent 4 |
| Helper: low-priority read lane for the observer | `native/Helper.cs`, `src/main/helper.ts` | Agent 4 |
| Observer: adaptive sampling, frame ring, before/after frames, UIA after settle | `src/main/agent/observer.ts` (new), `src/main/agent/desktop-live.ts`, `src/ui/capture.ts` | Agent 3 |
| Browser navigation in the existing Chrome (focus, Ctrl+L, type), link ranking, pointer, neighbours | `desktop-live.ts`, `src/ui/overlay.tsx`, `src/main/agent/commands.ts` | Agent 3 |
| Wiring: sidecar → intent → context → orchestrator; settings; panel live transcript; packaging | `src/main/main.ts`, `src/shared/*`, `src/ui/panel.tsx`, `src/ui/settings.tsx`, `src/main/store.ts`, `package.json` | Team lead |
| Tests, safety review, replay harness, matrix | `tests/**`, `docs/82_FEATURE_ACCEPTANCE_MATRIX.md` | Agent 5 |

## Rules that do not bend
1. **Qwen3.5-2B is the only LLM.** Parakeet is speech recognition, not a reasoning model.
2. **Partial speech never authorizes anything irreversible.**
   - Early starts are limited to opening a known app or going to a site the person named, through `gate()` and the ledger.
   - Everything the gate would ask about waits for the final transcript and a click.
   - The risk check runs on the person's own words, never on Qwen's rewrite. Measured: the rewrite once turned the question "stop button enga irukku?" into "press the stop button".
3. **Only explicit stop phrases stop.**
   - Phrases include "stop", "spidy stop", "niruthu", "நிறுத்து" and "எல்லாம் நிறுத்து".
   - "vendam", "illai", "wait" and "no" are corrections.
   - They cancel only the pending actions of the segment they negate. Chrome stays open, and Google opens in the same tab.
4. **No duplicates.**
   - Committed words have frame timestamps, so they are never counted twice.
   - Clauses are deduplicated by text and segment.
   - Actions are deduplicated by key: `open:app:chrome`, `nav:youtube.com/...`.
   - A revision of an already-acted word is shown, and leads to a correction only if the meaning changed.
5. **Follow-ups queue; they do not kill the running step.** "YouTube open pannu" waits for "open Chrome" to finish.
6. **The microphone is never blocked.** The sidecar is its own process, and actions, planning and observation are asynchronous.
7. **Privacy:**
   - Audio lives in memory for the session only.
   - Nothing is written unless the person turns on keeping recordings, and then only locally.
   - The microphone runs only while voice is on.
8. **Echo:** while SPIDY plays media it started, voice commands need the wake word. Without the wake-word engine, listening pauses until the person resumes it.

## Blocked by missing parts (not built by us)
| Part | Missing | Effect |
|---|---|---|
| Wake word | The engine (`C:\SPIDY-WakeWord` or `SPIDY-WAKEWORD`) | A voice session starts from the panel's mic button or the shortcut |
| Speech output | None: Text-to-Speech is intentionally excluded (owner's scope decision, 28 Dec 2026) | Answers are shown as text in the panel and the Work page. |
| SPIDY Brain | A running Brain process, an agreed pipe contract, and owner approval | The existing SPIDY link (`bridge.ts`) stays. The missing contract is documented. |

## Hardware budget (8 GB RAM, RTX 3050 4 GB)
| Part | Budget |
|---|---|
| STT sidecar | ~1.0 GB at rest, ~1.35 GB peak. It runs only while voice is on. |
| Qwen | ~1.6–1.7 GB on the GPU plus ~0.4 GB host memory, at one fixed num_ctx of 8192. Measured: changing num_ctx forced an 11.6 s reload, so it no longer changes. |
| STT CPU | ~30% of the CPU per 1 s step |
| Qwen GPU | GPU-bound, so STT and Qwen don't compete for the same processor |
| Measured totals | Reported in `archive/REALTIME_VOICE_TEST_REPORT.md` |
