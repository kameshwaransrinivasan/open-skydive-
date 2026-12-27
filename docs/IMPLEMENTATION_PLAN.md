# Implementation plan and record

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** This records the 0.2.0 work. Under 0.3.0, Gemini, LM Studio, Qwen3-VL, Parakeet / SPIDY-STT and DeepFilterNet were removed; Qwen3.5-2B through local Ollama is the only model and there is no speech-to-text. See ARCHITECTURE_REPORT.md for the 0.3.0 plan.

How the master requirements (24 phases) were carried out on top of Slipstream 0.1.2. This was a change of the existing code, not a rewrite. `git status` was checked first, and the work started from a clean tree.

| Phase | Work | State |
|---|---|---|
| 0 Audit | Repo, external folders, models, hardware, existing data | Done. Found: SPIDY Brain missing, Ollama uninstalled, LM Studio absent, no Gemini key; STT and WakeWord models real (not LFS pointers) |
| 1 Graphify | Graph before and after; cycle removed | Done (GRAPHIFY_ARCHITECTURE_ANALYSIS.md) |
| 2 Skydive reference | Official pages read | Done (SKYDIVE_REFERENCE_AUDIT.md) |
| 3 Rename | SPIDY COMPUTER everywhere; data copied from Slipstream | Done |
| 4 Providers | Gemini, Ollama, LM Studio only; others removed; no silent switching | Done; live tests BLOCKED |
| 5 Gemini security | Credential Manager, delete key, no logs or pages | Done; `I-ui` |
| 6 STT | Parakeet sidecar, partial and final, raw and normalized, DeepFilterNet switch | Done; `I-spidy-voice` |
| 7 Wake word | Spidy / Hey Spidy host; not authentication | Done |
| 8 Language | Tamil, Tanglish and English stop, show-me, open and risk | Done; `U-spidy` |
| 9 Screen | Existing capture kept; sampled frames documented | Done; live video BLOCKED |
| 10 Control | Existing helper; Keep Focus added | Done; `I-desktop` |
| 11 Overlay | Separate clears; colours | Done; `I-ui` |
| 12 Collaboration and resume | Manual resume, voice "continue" | Done; `U-orchestrator` |
| 13 Settings | Stop shortcut, model speed, Keep Focus, resume, voice | Done |
| 14 Memory | Text preferences with a secret filter | Done |
| 15 Safety | Multilingual risk, wake ≠ auth | Done |
| 16 Privacy | No frames or audio stored | Done |
| 17 SPIDY Brain | Named-pipe link; Brain itself not found | Link done; Brain BLOCKED |
| 18 REA | Kept; tested | Done |
| 19 Craft Anything | Kept, with its builder requirement | Done |
| 20 Resources | Measured | Done |
| 21 Matrix | 82 rows | Done |
| 22 Testing | 25 kinds | Done, except where BLOCKED |
| 23 Docs | 18 documents | Done |
| 24 Packaging | Installer built and checked | Done |

## What would come next

1. With a model available (Ollama + qwen3-vl:2b, LM Studio, or a Gemini key): run `I-agent`, and repeat the hands-on tasks.
2. Live microphone and physical-input tests by the owner (TEST_REPORT, "Tests for you").
3. Gemini Live for continuous screen and audio, if a key is provided. It needs the gate applied to streamed tool calls.
4. Move the voice wiring out of `main.ts` `start()` (Graphify's biggest node).
5. Connect to SPIDY Brain once its location and interface are known.
