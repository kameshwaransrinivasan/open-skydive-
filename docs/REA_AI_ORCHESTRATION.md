# REA AI Orchestration — Skydive (Stage 1)

| Item | Finding | Label |
|---|---|---|
| Where reasoning runs | remote realtime model over WebRTC; no local LLM/VLM weights ship in `skydive\` | CONFIRMED BY REA (absence) |
| Model identity | client option "Default" / slug `sd-fast`, caption "For everyday work"; underlying model | UNKNOWN |
| Turn structure | continuous: reasoning items stream at ≈3–4 items/s while connected, even with no instruction (L02: 841 items in 228 s, 0 tasks) | OBSERVED (counts); content encrypted |
| Tasks | task records created by the model from speech (`source=spoken_summary`), states, history sessions | OBSERVED (metadata) |
| Tool protocol | data-channel JSON events (`session.created`, `tool.result.submit`); "Tool not declared by Skydive." | CONFIRMED BY REA |
| Action language | line-based text commands (see REA_INPUT_CONTROL_PIPELINE) | CONFIRMED BY REA |
| Feedback to model | verification messages and "fresh picture" requirements returned as tool results | CONFIRMED BY REA (strings) |
| Embedded instruction text | the binary contains model-facing instruction text (e.g. multi-display "peek"). Recorded as present; **not copied** | CONFIRMED BY REA |
| Reconnect | `RetrySession`, `skydive-session-end-reconnect`; overlapping peer connections seen live | CONFIRMED BY REA / INFERRED live |
| Memory | `memory.md`, `preferences.md`, custom instructions ≤ 32,768 B | CONFIRMED BY REA |
| Server prompts / planner | not reachable | NOT ACCESSIBLE |

## Relevance to SPIDY
SPIDY must stay local: Qwen3.5-2B (`qwen3.5:2b-q4_K_M`) on Ollama, no vision model, no cloud fallback. Transferable ideas are **structural**: a small, line-based action language; each action returning a verifiable result; "fresh observation required" after user input; task records with explicit states.
