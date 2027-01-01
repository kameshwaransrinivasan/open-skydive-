# Graphify forensic architecture report

1 January 2027. Graphify 0.9.139. The raw output stays in the gitignored `graphify-out/`: it describes the whole
working tree, including local planning documents, so it is not published. This report holds the sanitized findings.
Every claim below was checked against the source file and line it names.

## 1. Provenance

| Graph | built_at_commit | Nodes / edges / communities |
|---|---|---|
| Graph in the brief | `542263a` | 3,986 / 8,724 / 203 |
| Graph from the first run today, before remediation | working tree at `751516f`+ | 3,986 / 8,724 / 203 (same numbers, same corpus) |
| **Regenerated after remediation** | **`43b8eb7` = branch HEAD** | **5,165 / 11,628 / 229** |

`git ls-remote` settles the difference: `0034dae` is `origin/main` (the audited commit), and `542263a` is the head of
`origin/spidy-final-gap-closure`, where the earlier graph was built. They are two branches, not a mismatch in one build. The regenerated graph's `built_at_commit` equals `git rev-parse HEAD`, so
it describes exactly the committed tree.

It grew because it now includes the native speech engine: `native/asr/src` has 74 nodes and the vendored TinyASR
source has 942. Because the graph is above 5,000 nodes, `graph.html` was written as an aggregated community view.
`graph.json` holds full detail.

## 2–3. Validation and the dangling-edge discrepancy

On the regenerated `graph.json`:

- 0 edges with a missing endpoint.
- 9 self-loops.
- Confidence: 10,936 EXTRACTED and 692 INFERRED edges.

The earlier "53 dangling edges" could not be reproduced from the supplied `graph.json`: all 8,724 links resolved, and
the pre-graph extraction file that the health check reads was deleted by that run's cleanup. The most likely
explanation, not proven, is that the check counted extraction edges pointing at ids the builder later dropped or
merged (for example builtin module ids like `node:fs`). If so, the summary and the JSON describe two stages of one
build. The regenerated graph has 0. No edge was added to change any count.

Deleted files are gone from the graph:

- `sidecars/` (Python STT): 0 nodes.
- `spidy_stt_service`: 0 nodes.
- `scripts/vllm-poc`: 0 nodes.

The only node whose source file does not exist is the builtin `node:fs`. Nodes labelled "Parakeet" remain only from
documents, now in `docs/archive/` or the migration history; no code node mentions it.

## 4. Self-loops

All 9 are genuine, bounded recursion in the source. None is an extractor false positive, so none needed a fix.

| Node | Source | What it is |
|---|---|---|
| `gate` | decide.ts:62 | `go` re-enters the gate as `open`, once |
| `LiveDesktop.observe` | desktop-live.ts:263 | retries once when the window moved or resized (`retried` flag) |
| `Orchestrator.execute` | orchestrator.ts:897 | one retry after refocusing the window |
| `VoiceSession.arm` | session.ts:141 | timer callback re-arms itself while the session is open (not a stack recursion) |
| `clean` | stop-e2e.test.ts:94 | test cleanup retries once (`retry=false`) |
| `walk` | rea-evidence-text.mjs:22, check-asr-vendor.mjs:13 | tree walks |
| `visit`, `walk` | check-cycles.mjs | Tarjan's algorithm and a directory walk |

## 5. Folded edges

"Folded" edges are repeated calls between the same two nodes that an undirected simple graph stores once. They are a
count, not lost information for the analyses here. Directed dependency analysis uses the import scan in §8 instead.

## 6. The Skydive comparison bridge

`docs/SKYDIVE_VS_SPIDY_COMPARISON.md` has high betweenness because it *cites* every subsystem: helper, planner, gate,
voice, overlay and tests. Those edges are documentation references and semantic relationships. **No source file
imports or calls anything because of it.** It is a documentation bridge, not a runtime dependency or bottleneck.

## 7. `start()` in `src/main/main.ts`: all 39 inferred edges

`start()` has 115 edges: 67 calls, 45 contains and 3 indirect calls, of which 39 are INFERRED. Each inferred edge was
checked against its line:

- **36 direct calls**, with the method named on that exact line:
  - `live`: `observerSource` L129, `windows` L139, `captureLost` L271, `endCapture` L322, `displays` L325.
  - `store`: `sessions`/`saveSession` L133, `update` L319, `session`/`deleteSession` L343.
  - `memory`: `forPrompt` L142, `add` L152, `list`/`edit`/`remove`/`reset` L333.
  - `observer.setMode` L144.
  - `voice`: `activity`/`ended` L144, `setMode` L322.
  - `helper`: `act` L149, `start` L276.
  - `agent`: `personInput` L273, `newSession`/`resume` L330, `forgetMarks` L332, `resumeSession`/`resumeInterrupted`
    L343, `hold`/`release` L360.
  - `bridge`: `start`/`stop` L320, `info` L335.
  - The stop calls at L376: `agent.stop`, `helper.stop`, `recorder.stop` and `bridge.stop`.
- **1 event-handler registration:** L36 `app.whenReady().then(start)`.
- **2 callback registrations:** L109 `paint` passed to `LiveDesktop`; L133 `wasCutOff` passed to `filter`.
- **0 incorrect inferences.**

`start()` is the composition root. It creates the helper, windows, live desktop, observer, voice, memory, store,
orchestrator, bridge and recorder, then wires their events. That concentration is what a composition root does, and
the logic itself lives in the modules. It was **not refactored**: splitting it would only move wiring, and there is no
Electron lifecycle test harness yet to prove an unchanged start and shutdown. This is listed as a risk, not done for
the degree count.

## 8. Import cycle

`decide.ts` imported `EARLY_SITES` from `voice/intent.ts`, which imports `gate`, `isStop`, `isGuide` and `riskOf` from
`decide.ts`. The data moved to `src/main/spidy/early-targets.ts`, a leaf module that `decide.ts`, `resolve.ts` and
`intent.ts` read. `intent.ts` re-exports it, so callers are unchanged. Gate, stop, guide and risk behaviour are
unchanged: 589/589 unit tests pass.

`scripts/check-cycles.mjs` (Tarjan, type-only imports excluded) runs in CI. It reports the old cycle when run on the
previous commit's `src`, and none now.

## 9. Community cohesion

"Dialogs & App Lifecycle" (cohesion 0.07) and "Planner Choice Logic" mix runtime code with their trial tests and
reports. Graphify clusters documents with the code they describe. Measured on runtime imports only:

- `windows/dialogs.ts` imports nothing. `windows/lifecycle.ts` imports only `isDialogWindow` from it. Both are used
  one way by `desktop-live`, `desktop`, `prompt` and (dialogs) `orchestrator`.
- `choose.ts` imports `commands`. `resolve.ts` imports `commands`, `language`, `early-targets` and `drawing`. Only
  `orchestrator.ts` (and `choose`→`resolve`) use them.
- No back-edges.

The low score comes from documents and tests, not coupling. No split was made.

## 10. Weakly connected symbols

Fields, constants and type members with one `contains` edge to their parent are correct as extracted. No edges were
invented. The zero-degree items fall into four groups:

- PowerShell QA scripts (`input-origin-recorder.ps1`, `mic-level-meter.ps1`, `net-sample.ps1`), run by hand and by
  `live-audit.mjs`.
- `Cargo.toml` files.
- Data files.
- `wait-idle.ps1`.

All are standalone by design.

## 11. Four architecture views

**A. Source dependencies (directed, runtime imports).** `main.ts` → agent (orchestrator → decide, resolve, choose,
observer, desktop-live → helper), voice (session → intent → decide, early-targets; tanglish), spidy (voice → sidecar;
engine-check; memory; bridge), providers (ollama → local-url), store, recorder. No cycles (§8).

**B. Runtime execution.**

- Voice path:
  1. Microphone (WASAPI)
  2. `spidy-asr.exe`: resample, then a TinyASR session
  3. JSONL to `SpidyStt`
  4. Tanglish `normalize`
  5. `VoiceSession` (wake spotting, `language.ts`)
  6. `intent.ts`
  7. Orchestrator
  8. Qwen3.5-2B (Ollama on 127.0.0.1)
  9. `gate()`, which confirms risky actions
  10. Helper (`SendInput`, UIA)
  11. Verification (re-observe)
  12. Session ledger (DPAPI at rest)
- Screen path:
  1. desktopCapturer stream
  2. Capture window
  3. `passwords.visible` mask
  4. Frame plus marks to Qwen
  5. Overlay windows for guide, ink and erase
  6. The recorder encodes the masked canvas

**C. Feature traceability.** `scripts/qa/feature-maps.mjs` maps all 82 IDs to source anchors, UI, tests and owner
gaps. Its speech anchors now point at `native/asr`. `docs/FEATURE_TO_SOURCE_MAP.md` and
`docs/82_FEATURE_ACCEPTANCE_MATRIX.md` carry the status; none was promoted on this branch.

**D. Documentation.** Current documents cite code. Superseded voice, STT and 0.2.0 documents are in `docs/archive/`
with links rewritten. The graph marks document-to-code edges as references, never as runtime calls.

## 12–15. Security, TinyASR, risks

- Security remediation: see [DEEP_AUDIT_REMEDIATION_REPORT.md](DEEP_AUDIT_REMEDIATION_REPORT.md).
- TinyASR: see [TINYASR_COMPLETE_INTEGRATION_REPORT.md](TINYASR_COMPLETE_INTEGRATION_REPORT.md).
- Remaining risks:
  - `start()` has no lifecycle test.
  - Community labels are hub names after the rebuild (run `graphify label` to refresh them).
  - Local planning documents are in the local graph, which is a reason it stays unpublished.
