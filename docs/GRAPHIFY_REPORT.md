# Graphify report (developer audit tool only)

Graphify is used only to audit the code. It is not part of SPIDY COMPUTER, and nothing in the app calls it.

Refreshed on 28 December 2026 with `graphify update . --force`, after the REA and Craft removal and the team round. The extraction is code-only AST, with no model call. Output is in `graphify-out/`, which git ignores and is regenerated on demand.

| | Before (27 Dec) | After (28 Dec) |
|---|---|---|
| Nodes | 1422 | 1971 |
| Edges | 3052 | 4142 |
| Communities | — | 105 |

## What the graph confirms

- **No REA or Craft code is left:** the graph has 0 nodes from `src/main/engines/`.
- **The new voice path is connected:**
  - `VoiceSession`: 31 links.
  - `TaskContext`: 29 links.
  - `SpidyStt`: 31 links.
  - `VisualObserver`: 24 links. It is now created in `main.ts` and given to the orchestrator; before this round, nothing in `src/` created it.
- **Most-connected code nodes:** `orchestrator.ts` (73), `intent.ts` (65), `main.ts` (60), `shared/types.ts` (55) and `Orchestrator.execute()` (50). Change these with the most care.
- **No symbols extracted** (the extractor models nothing in them): `src/preload.ts`, `src/ui/index.tsx` and two unit-test files. Graph metrics say nothing about these files.

## Limits

- The community names were recomputed from their hubs, not relabelled with a model.
- Docs and images were not re-extracted. Only code was updated.
