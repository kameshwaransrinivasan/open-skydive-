# Deliverable 1: Existing codebase audit

IDs such as `E-M02` and `D-06` are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md). This describes the working tree on 28 December 2026, including uncommitted changes that were already present.

## 1. Main findings

1. **Most of a Decision Core's parts already exist, but they do not decide anything.** SPIDY has rules that split, classify and parse instructions in well under a millisecond (E-M01). Their output is used only as hints to Qwen or to start one step early.
2. **Every desktop task still goes to Qwen.** `Orchestrator.instruct` always enters the planning loop, so "Open Chrome" costs at least two model calls (E-M02, D-13), even when the early start has already opened Chrome.
3. **On this laptop, "Open Chrome" fails when Chrome is closed** (D-06). Removing the model calls would not fix that; the app lookup must change too.
4. **Five safety or honesty defects should be fixed first** (D-01 to D-05). A faster path would otherwise reach them faster.
5. **Several systems named in the brief are not in this repository**: Model Manager, tool registry, Hybrid RAG, Trading Engine, OpenJarvis integration and the Phase 5 blueprint (ledger, section 5).

## 2. Repository structure

SPIDY COMPUTER 0.3.0 is an Electron and TypeScript desktop app, with a C# helper for Windows control and a Python process for speech. Its only runtime libraries are `react` and `react-dom`.

```
src/main/
  main.ts                 application wiring, consent, confirmations, UI API
  helper.ts               client for the C# helper
  store.ts                settings and saved sessions
  agent/
    orchestrator.ts       task loop: look, plan (Qwen), check, act, verify
    decide.ts             safety gate and risk words
    resolve.ts            rule-based intent parsing and on-screen targets (hints only)
    commands.ts           the commands Qwen may write, and their parser
    execution.ts          action ledger: IDs, states, duplicate keys
    task-context.ts       short-term memory of the current task
    desktop.ts            Desktop interface; desktop-live.ts is the real one
    observer.ts, video.ts screen sampling
    prompt.ts             Qwen's instructions
  voice/
    intent.ts             clause splitting, classification, early start
    session.ts            speech and typed text to the orchestrator
  providers/              Ollama adapter, model checks, speed profiles
  spidy/
    voice.ts, sidecar.ts  speech process client
    bridge.ts             local named pipe for other programs
    memory.ts             short saved facts
    language.ts           stop, risk and wake words in English, Tamil, Tanglish
native/Helper.cs          mouse, keyboard, windows, UI Automation, app launch
sidecars/spidy_stt_service.py   speech recognition (Parakeet)
src/ui/                   panel, workspace, overlay, settings
tests/unit, tests/integration
```

## 3. Current request flow

```mermaid
flowchart TD
  V[Voice transcript] --> S[SegmentTracker: split into clauses]
  T[Typed text] --> W[One whole clause, not split: D-08]
  P[Named pipe] --> W
  S --> H[classify and add to TaskContext]
  W --> H
  H --> E{Known app or site?}
  E -- yes --> EA[Early start: open now]
  E --> D[dispatch, then prepare: consent]
  D --> I[Orchestrator.instruct]
  I --> RP[requirePlanner: status calls, 0.2-0.3 s]
  RP --> L[Look at the screen]
  L --> Q1[[Qwen: plan]]
  Q1 --> G[gate]
  G --> X[Run through ledger and helper]
  X --> L
  Q1 -- done --> Q2[[Qwen: check the screen]]
  Q2 --> R[Answer]
```

Two problems show in this picture:

- The early start branches off **before** the consent check in `dispatch` (D-01).
- There is no way to finish a task without passing through both Qwen boxes, except when Qwen says `done` having done nothing (D-02).

## 4. The sixteen audit areas

Status: **Implemented**, **Partial** or **Missing**. Action: **Keep**, **Reuse** (use as is from the new design), **Extend** or **Redesign**.

| # | Area | Status | What is there | Action |
|---|---|---|---|---|
| 1 | Backend architecture | Implemented | Electron main process, C# helper, speech process. Wiring in `src/main/main.ts:86-147` | Keep |
| 2 | Request flow | Implemented | Section 3 above. `src/main/voice/session.ts:227-270`, `src/main/agent/orchestrator.ts:232-260` | Redesign the entry: decide before planning |
| 3 | Intent detection | Partial | `parseIntent`, 15 kinds, `src/main/agent/resolve.ts:63-105`; `classify`, `src/main/voice/intent.ts:199` | Extend: missing intents (D-11), order-free matching |
| 4 | Command recognition | Partial | `earlyAction`, `src/main/voice/intent.ts:274-289`; app and site tables at lines 256-263 | Reuse the tables; replace the patterns |
| 5 | LLM invocation points | Implemented | Section 5 below | Redesign: call only on escalation |
| 6 | Qwen integration | Implemented | `src/main/providers/ollama.ts`; fixed context, one request at a time (lines 15-17), cancel, out-of-memory retry | Keep, behind a small interface |
| 7 | Tool registry | **Missing** | Tools exist only as the `Command` type, `src/main/agent/commands.ts:10-22`, and helper calls | Add a small typed table |
| 8 | Computer automation | Implemented | `src/main/agent/desktop-live.ts`, `native/Helper.cs:1030-1078` | Reuse; add volume, close, App Paths launch |
| 9 | Browser automation | Partial | `navigate` through the address bar with a check of the result, `src/main/agent/desktop-live.ts:215`; YouTube tile and channel reading in `src/main/agent/resolve.ts:181-237` | Reuse; the full YouTube flow is unproven |
| 10 | Memory interfaces | Partial | `src/main/spidy/memory.ts`: up to 200 short facts, no search | Keep separate; read through an interface |
| 11 | Conversation context | Partial | `src/main/agent/task-context.ts`: segments, actions, app, channel; follow-up window 2 minutes (line 50) | Extend: named references; survive a restart (D-18) |
| 12 | Voice integration | Implemented | `src/main/voice/session.ts`, `src/main/spidy/voice.ts` | Keep. Speech recognition is not touched |
| 13 | Request queue | Partial | A serial promise chain with a stop counter, `src/main/voice/session.ts:222-225` | Reuse; add a length limit and clear rules |
| 14 | Permission system | Implemented, with holes | `gate`, `src/main/agent/decide.ts:45-122`; consent in `src/main/main.ts:132-138`; confirmation times out to No, `src/main/main.ts:102-105` | Reuse as the only gate; fix D-01 and D-05 |
| 15 | Logging and monitoring | Partial | Session event log. No timings (D-14) | Add timing traces |
| 16 | Test infrastructure | Implemented | 19 unit files (E-M03), 20+ integration files, fakes for the desktop and planner | Reuse; add a Qwen call counter |

## 5. Where Qwen is called today

| # | Call | Location | Needed? |
|---|---|---|---|
| 1 | Plan the next commands, up to 40 turns | `src/main/agent/orchestrator.ts:327` | **Unnecessary** for known apps, sites and system commands, and for the known YouTube flow. Needed for open-ended desktop work |
| 2 | Judge whether the task is finished, up to 2 per task | `src/main/agent/orchestrator.ts:527-545` | **Unnecessary** when a direct check exists: is the window in front, is the address right |
| 3 | Rewrite a clause into a plain command | `rewrite`, `src/main/voice/intent.ts:232` | Not used in the live path. Leave unused |

`requirePlanner` (`src/main/main.ts:99-100`) is not a model call, but it makes every task wait for the status calls (D-12).

**There is no warm-up.** A search of `src` found no code that loads the model at start, on the wake word or while typing. The model loads on the first planning call only. So "no model load for Open Chrome" needs only that the planning call is not made.

### Why this matters more for a 2B model

The model is weakest exactly where rules are strongest: 0 of 15 on channel, latest-video and similar steps (E-R08), and about half of first commands correct (E-R06). Rules beat it at choosing the type of an instruction (E-R17). So skipping the model for these requests should improve reliability as well as speed.

## 6. What can be reused

| Part | Location | Use in the Decision Core |
|---|---|---|
| Clause splitting | `src/main/voice/intent.ts:56-63` | DC-01, for typed text too |
| Wake-word and filler removal, stop words | `src/main/spidy/language.ts`, `src/main/agent/decide.ts:7-11` | DC-01 |
| `classify` | `src/main/voice/intent.ts:199` | DC-03: follow-up, correction, question |
| `parseIntent`, app and site tables | `src/main/agent/resolve.ts:63-105` | DC-03, as a starting vocabulary |
| `nameScore` | `src/main/agent/resolve.ts:111` | Matching names |
| `videoTiles`, `channelHits` | `src/main/agent/resolve.ts:181`, `src/main/agent/resolve.ts:214` | YouTube workflow |
| `TaskContext` | `src/main/agent/task-context.ts` | DC-02 |
| `gate`, `riskOf` | `src/main/agent/decide.ts` | Permission Gateway, unchanged in role |
| Ledger and duplicate keys | `src/main/agent/execution.ts:37-135` | Execution on every path |
| `open`, `navigate` with built-in checks | `src/main/agent/desktop-live.ts` | Tools |
| Stop, epoch, takeover detection | `src/main/agent/orchestrator.ts`, helper | Unchanged on every path |
| Ollama adapter | `src/main/providers/ollama.ts` | Behind the Model Manager interface |

## 7. What is missing

| Missing | Needed for |
|---|---|
| A decision step before planning | All of Category A and B |
| Tools: volume, mute, screenshot to file, close app or tab | T07 and the Category A examples |
| Launching an app that has no Start menu entry | T01 on this laptop |
| Direct result checks without the model | Zero-call completion |
| Workflow templates and a runner | T05, T06 |
| Reference resolution ("that application", "that channel") | T11 |
| A saved summary of the last task | T10 |
| A read-only project reader | T09 |
| Timing records | Every benchmark |

## 8. What must be redesigned

1. **The orchestrator's entry.** Planning by Qwen becomes one of two sources of steps. The other is rules. Both feed the same execution, gate and ledger. See [DECISION_CORE_ARCHITECTURE.md](DECISION_CORE_ARCHITECTURE.md).
2. **`done` handling.** A result must be backed by evidence. A `done` with no action, for a request that asks for one, is not success (D-02).
3. **App lookup** (D-06).
4. **Order of consent and early start** (D-01).

## 9. What should stay unchanged

- Speech recognition and its sidecar.
- The helper's stop and epoch design; it is fast (E-R15).
- One fixed context size of 8,192 tokens; changing it reloads the model (E-R09).
- One model request at a time.
- The model check `assertQwen` (`src/main/providers/index.ts:19`), which refuses any other model.
- The line protocol for Qwen's commands; it measured better than JSON or tool calls (E-R07).
- The rule that text on screen is data, never instructions.

## 10. Latency bottlenecks

| Rank | Bottleneck | Size | Removed by |
|---|---|---|---|
| 1 | Cold model load on a simple command | 10.5–15.3 s (E-R01, E-R02); once 4 min 20 s (E-R11) | Not calling the model |
| 2 | Planning and checking calls, warm | Whole planning reply 1.1 s median (E-R05), up to about 2 s (E-R04); the checking call was not measured separately | Rules and direct checks |
| 3 | Waiting for the app or page itself | 2.3 s for Calculator with no model, including reading the app list (E-R14) | Cannot be removed; measured separately |
| 4 | Status calls at task start | 0.2–0.3 s (E-M04) | Asking for status only when escalating |
| 5 | Reading the controls | 0.1–0.3 s (E-R16) | Checking windows first; reading controls only when needed |
| 6 | First read of the app list | Under 2.3 s in the helper (E-R14); 3.8 s in PowerShell (E-M05) | Reading it in the background once, and not clearing it on a miss (D-15) |
| 7 | The rules themselves | Under 1 ms (E-M01) | Nothing to do |

## 11. Inventory of present commands and limits

| Item | Present state | Location |
|---|---|---|
| Commands Qwen may write | `open`, `focus`, `go`, `click`, `move`, `drag`, `scroll`, `type`, `set`, `press`, `wait`, `hold`, `release`; drawing: `box`, `circle`, `arrow`, `label`, `step`, `pointer`, `clear`; talking: `say`, `answer`, `ask`, `note`, `remember`, `done`, `fail` | `src/main/agent/commands.ts:10-22` |
| Planner limits | 40 turns; 14 commands and 6 actions per turn; 400 output tokens; ends after 3 empty turns or 3 errors | `src/main/agent/orchestrator.ts:232-260`, `src/main/agent/orchestrator.ts:306-364` |
| Helper reads | `ping`, `cancel`, `timing`, `takeover`, `windows`, `cursor`, `apps`, `monitors`, `elements`, `elementRect`, `focused`, `vault.*`, and test-only calls | `native/Helper.cs:966-1011` |
| Helper actions | `move`, `click`, `drag`, `scroll`, `type`, `press`, `hold`, `release`, `invoke`, `setValue`, `focusElement`, `focusWindow`, `launch` | `native/Helper.cs:1030-1078` |
| Launch limits | Only a Start apps ID, or an `http`, `https`, `mailto` or `ms-settings` address. Never a command line | `native/Helper.cs:1059-1070` |
| Local pipe | `status`, `instruct` (4,000 characters), `stop`, `show`; 64-character token compared in constant time; connection dropped above 64,000 characters | `src/main/spidy/bridge.ts` |
| UI access | Each window has a role. The panel and overlay may call only a listed set; the capture window may call nothing | `src/main/main.ts:245-293` |
| Consent | Microphone, screen and control are three separate switches, all off at first | `src/main/store.ts:16`, `src/main/main.ts:133`, `src/main/main.ts:205` |
| Confirmation | Shown in the panel; No after 60 seconds | `src/main/main.ts:102-105` |
| Follow-up window | 2 minutes | `src/main/agent/task-context.ts:50` |
| Model request | One running, one waiting, others refused | `src/main/providers/ollama.ts:15-24` |

## 12. OpenJarvis: what was inspected

A local checkout exists at `%LOCALAPPDATA%\OpenJarvis\src` (commit `aa0faf8`, Apache-2.0, Python 3.11–3.13, marked Alpha). It has uncommitted local speech changes, which were left alone.

| Interface | Relevance |
|---|---|
| `InferenceEngine` (`openjarvis/engine/_stubs.py`) and `OllamaEngine` (`openjarvis/engine/ollama.py`, line 107) | Its Ollama engine defaults to a 16,384-token context (`JARVIS_NUM_CTX`, line 81). Sharing the model with SPIDY's 8,192 would force a reload on each switch (E-R09). It must be set to 8,192 |
| `BaseTool`, `ToolSpec`, `ToolExecutor` (`openjarvis/tools/_stubs.py`), registered through `openjarvis/core/registry.py` | The cleanest place to connect: a small OpenJarvis tool that calls SPIDY's pipe |
| MCP client and server | An alternative connection; heavier than the pipe |
| Model-choosing router and cloud engines | **Must not be used.** They conflict with the one-model rule |

Nothing in SPIDY calls OpenJarvis today, so there is no working integration to break. The plan is in [INTEGRATION_BLUEPRINT.md](INTEGRATION_BLUEPRINT.md).
