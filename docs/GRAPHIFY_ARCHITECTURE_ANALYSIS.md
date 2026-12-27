# Graphify architecture analysis

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** The graph analysed here includes `providers/gemini.ts` and `providers/lmstudio.ts` and the speech-to-text path, which 0.3.0 removed. A current graph is in `graphify-out/`.

Graphify (https://github.com/Graphify-Labs/graphify) CLI 0.9.132 is a **development tool only**. It is not bundled, not shipped, and nothing in SPIDY COMPUTER's interface mentions it. It was run with `graphify update .`, which works from the code's syntax tree only. No model was used and no code was sent anywhere.

Output: `graphify-out/graph.html`, `graph.json`, `GRAPH_REPORT.md`.

## Graph (after the 0.2.0 changes)

| | Before (Phase 1, 0.1.2) | After (0.2.0) |
|---|---|---|
| Nodes / edges | 945 / 2286 | 1065 / 2590 for the code (1120 / 2667 once these docs were added) |
| Communities | 43 | 52 |
| Edge provenance | 96% EXTRACTED, 4% INFERRED (101) | 94% EXTRACTED, **6% INFERRED (147, average confidence 0.85)** |
| Import cycles | 1: `ui/settings.tsx` ↔ `ui/workspace.tsx` | **0**. Shared field, problem and action helpers moved to `ui/common.tsx`. |

INFERRED edges keep that label in `graph.json`. Nothing below relies on an inferred edge unless it says so.

## Most-connected nodes

| Node | Edges | Reading |
|---|---|---|
| `start()` in `main.ts` | 111 (was 81) | The composition root. It grew because the SPIDY speech, wake word, memory, bridge and Keep Focus wiring live there. **It is the main maintenance risk**; the next step would be to move the voice wiring into `spidy/voice-session.ts`. |
| `Api` | 53 | The typed window ↔ main contract (`shared/api.ts`) |
| `Native` | 49 | P/Invoke declarations in `Helper.cs` |
| `Orchestrator` | 30 | The agent loop |
| `Craft`, `Engines` | 25, 22 | Engine management |
| `Adapter` | 24 | Provider interface. It went down from 27 because two providers were removed. |

## Modules and their tests (from `graphify importers`, EXTRACTED edges)

| Module | Imported by | Feature IDs |
|---|---|---|
| `spidy/voice.ts` (+ `sidecar.ts`) | `main.ts`, `I-spidy-voice` | VOI-01…08 |
| `spidy/early.ts` | `main.ts`, `U-spidy`, `I-spidy-voice` | VOI-04 |
| `spidy/language.ts` | `agent/decide.ts`, `main.ts`, `U-spidy` | VOI-05, TXT-06, SAF-05, CMP-06, VIS-07 |
| `spidy/memory.ts` | `main.ts`, `U-spidy` | SET-07, SET-08 |
| `spidy/bridge.ts` | `main.ts`, `U-spidy` | SPIDY link |
| `agent/decide.ts` | `orchestrator.ts`, `main.ts`, `U-decide`, `U-spidy`, `I-spidy-voice` | SAF-01…07 |
| `agent/orchestrator.ts` | `main.ts`, `desktop-live.ts` (type), `U-orchestrator` | CMP-09, COL-*, CTRL-05, SCR-05…08 |
| `helper.ts` → `Helper.cs` | `desktop-live.ts`, `main.ts`, `I-desktop` | CMP-01…05, CTRL-02…04, SET-06, SAF-02/03/08, SCR-04 |
| `providers/gemini.ts` | `providers/index.ts`, `U-providers` | SET-05, model input |
| `providers/lmstudio.ts` | `providers/index.ts` (tested through `createAdapter` in `U-providers`) | model input |
| `store.ts` | `main.ts`, engines, `memory.ts`, `U-misc` | settings, migration |

`providers/index.ts` importers after the change: orchestrator, rea, main, the unit tests. There are no importers of the removed `anthropic.ts`, `openai.ts` or `voice.ts`.

## Where Graphify was wrong or incomplete (checked by hand)

- **Name collision.** `graphify importers src/main/spidy/bridge.ts` lists `ui/index.tsx`, `overlay.tsx`, `panel.tsx`, `settings.tsx` and `workspace.tsx`. They import `ui/bridge.ts`, a different file with the same name. Only `main.ts` and `U-spidy` really import the SPIDY bridge.
- **Test coverage lookup.** `graphify tests earlyOpen` (also `riskOf`, `speedConfig`, `MemoryStore`…) reports "no tests found", although `U-spidy` and `U-providers` call them. Calls made inside vitest `test(…)` callbacks are not linked. The table above uses import edges instead.
- Two files are not in the graph (`.example`, one file without an extension).
