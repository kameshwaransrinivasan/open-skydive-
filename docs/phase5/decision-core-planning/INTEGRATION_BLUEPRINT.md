# Deliverable 7: Integration blueprint

**Status: proposed.** IDs are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md). Shared data types are in [DECISION_CORE_ARCHITECTURE.md](DECISION_CORE_ARCHITECTURE.md), section 4.

## 1. Boundaries

| System | In this repository? | Decision Core may | Decision Core must not |
|---|---|---|---|
| Speech recognition | Yes | Read final, stable and partial clauses | Change the engine, sidecar or audio handling |
| Text to speech | No | Return reply text that another system could speak | Produce speech |
| Model Manager | Not as a module; its job is done by `src/main/providers/` | Ask its state; request, cancel | Load, unload, choose or configure a model |
| Persistent Memory | Small fact store only | Read through `MemoryPort` | Write facts, except the existing "remember" request |
| Hybrid RAG | No | Read through `KnowledgePort` when it exists | Index or store documents |
| Trading Engine | No | Nothing. No interface is defined | Place, prepare or suggest running a live trade |
| Permission Gateway | Yes: consent, `gate`, confirmation | Submit every step | Decide permission itself |
| OpenJarvis | No | Receive requests through the pipe | Depend on it for any command |

```mermaid
flowchart LR
  STT[Speech] -->|clauses| DC[Decision Core]
  UI[Panel] -->|text| DC
  OJ[OpenJarvis, optional] -->|token and text| PIPE[Named pipe] --> DC
  DC -->|steps| ORCH[Orchestrator as executor]
  ORCH --> GATE[Permission Gateway] --> DESK[Desktop and helper]
  DC -->|only for model routes| MP[ModelPort] --> OLL[providers/ollama]
  DC -.->|read| MEM[MemoryPort] --> MS[memory.ts]
  DC -.->|read, not built| KP[KnowledgePort]
  DC -->|reply text| UI
```

## 2. Interfaces

### Model Manager

A thin wrapper over the existing functions. It moves nothing and adds no lifecycle.

```ts
interface ModelPort {
  state(): Promise<{ kind: 'warm' | 'cold' | 'constrained' | 'unavailable'; reason?: string; ramFreeMB?: number }>;
  adapter(): Promise<Adapter>;          // the existing one; assertQwen still applies
  expectSoon?(): void;                  // optional hint; the manager may ignore it
}
```

| Method | Existing code behind it |
|---|---|
| `state` | `status`, `src/main/providers/ollama.ts:144`, plus the RAM check in `src/main/main.ts:100`; cached for a few seconds |
| `adapter` | `createAdapter`, `src/main/providers/index.ts:25` |

If a real Model Manager is built later, it implements the same three methods.

### Context, memory and knowledge

```ts
interface ContextPort {
  recentApps(): Ref[]; recentChannels(): Ref[];
  lastTask(): TaskSummary | null;
}
interface TaskSummary { id: string; goal: string; done: string[]; remaining: string[]; state: 'done' | 'failed' | 'stopped' | 'unfinished'; endedAt: number }

interface MemoryPort { facts(query: string, limit: number): Promise<{ text: string; at: number }[]> }
interface KnowledgePort { search(query: string, limit: number): Promise<{ text: string; source: string }[]> }
```

- `TaskSummary` is saved with the existing session files (`src/main/store.ts`), using the same clearing controls.
- `MemoryPort` is filled by the present store with simple word matching.
- `KnowledgePort` has no implementation. If it is missing, SPIDY says that it has no document search. A test covers that.
- Everything returned is information for filling a name or for Qwen to read. It can never start an action.

### Desktop

`src/main/agent/desktop.ts` gains optional methods, so existing fakes still compile:

```ts
interface SystemControls {
  volume(change?: { set?: number; by?: number; mute?: boolean }): Promise<{ level: number; muted: boolean }>;
  closeWindow(hwnd: number): Promise<void>;
  saveScreenshot(): Promise<{ path: string }>;
}
```

### Helper additions (`native/Helper.cs`)

| Call | Input | Limits |
|---|---|---|
| `volume.get`, `volume.set` | Level 0–100, mute | Default output device only |
| `closeWindow` | Window handle | Normal close request; never SPIDY's own window; never ends a process |
| `apps` (extended) | | Also returns allowed App Paths entries, marked by source |
| `launch` (extended) | `apppath:` ID | Helper looks up the path; no arguments; rules in [FAST_EXECUTION_ARCHITECTURE.md](FAST_EXECUTION_ARCHITECTURE.md) section 5 |

A close call exists today for tests only (`native/Helper.cs:1011`). It is not opened up as it is; the new one has its own checks.

## 3. Request in, result out

The pipe and the panel keep their present methods. The result gains fields; none are removed.

```json
{ "id": "r42", "source": "text", "raw": "Chrome open panni YouTube po", "final": true, "at": 1798440000000 }
```

```json
{
  "requestId": "r42", "category": "B", "route": "workflow", "usesModel": false,
  "reason": "all_known", "state": "done",
  "steps": [
    { "tool": "open_app", "target": "Chrome", "result": "ok", "evidence": "chrome window in front" },
    { "tool": "go_site", "target": "youtube.com", "result": "ok", "evidence": "address host youtube.com" }
  ],
  "modelCalls": 0, "reply": "Chrome and YouTube are open."
}
```

Input checks at the edge: at most 4,000 characters (the pipe's present limit), a known source, and a valid token for the pipe.

## 4. Changes to existing files

None of these has been made. All wait for approval.

| File | Change | Risk |
|---|---|---|
| `src/main/voice/session.ts` | Check consent before early start; split typed text; call the Decision Core in place of `agent.instruct` | Medium: central path |
| `src/main/agent/orchestrator.ts` | Take steps from a `StepSource`; get the model only when Qwen is the source; require evidence for `done` | **High**: the most sensitive file |
| `src/main/main.ts` | Wire the ports; stop calling status at every start | Medium |
| `src/main/agent/decide.ts` | Confirm `alt+f4`, `ctrl+w`; provenance mark; effects for new tools | Medium: safety tests must grow with it |
| `src/main/agent/resolve.ts` | Require the channel's address in the latest-video logic | Low |
| `src/main/agent/task-context.ts` | Better channel names; recent references; summary | Low |
| `src/main/agent/desktop.ts`, `src/main/agent/desktop-live.ts` | App Paths source; keep the list on a miss; system controls | Medium |
| `native/Helper.cs` | Calls listed above | Medium: new native build |
| `src/main/store.ts`, `src/shared/types.ts`, `src/ui/settings.tsx` | Task summary, timing-log switch, project folder | Low |
| `src/main/providers/ollama.ts` | None planned; its timing data is finally used | None |
| Speech files | **None** | None |

**Uncommitted work:** several of these files already have uncommitted changes. They must be committed or set aside by the owner before MS0, so that the two sets of changes can be told apart.

## 5. Dependencies

- **New packages: none.**
- **New services: none.**
- **New models: none.**
- Between modules: `decision/` may import from `agent/`, `voice/intent` and the ports. Nothing in `agent/` imports from `decision/`, except the `StepSource` type. A test checks the direction.

## 6. OpenJarvis

**What exists:** a separate checkout, with no link to SPIDY in either direction. "Preserve the integration" is therefore understood as: leave a clean place for it, and do not block it (Q-06).

| Option | Assessment |
|---|---|
| **A. OpenJarvis calls SPIDY through the existing pipe** | **Chosen.** The pipe, token and tests exist. A small OpenJarvis tool sends `instruct`; SPIDY decides and applies its own gate |
| B. MCP between them | More parts to run and secure. Reconsider if several programs need to connect |
| C. SPIDY loads OpenJarvis as its engine | Rejected: Python, heavy dependencies, Alpha status, and its own routing between models |
| D. Copy OpenJarvis code into SPIDY | Rejected: duplicates existing functions |

Rules for option A:

1. Off by default.
2. A pipe request goes through the Decision Core and gateway like any other. The token identifies a program, **not the owner**.
3. OpenJarvis's own "confirmed" flag is ignored. SPIDY asks the person itself.
4. If both use Ollama, OpenJarvis must use the same model and `JARVIS_NUM_CTX=8192`. Its default of 16,384 would cause reloads (E-R09). It should preferably leave inference to SPIDY.
5. Its cloud engines and model-choosing router stay off.
6. If OpenJarvis is stopped or missing, nothing in SPIDY changes.

SPIDY's one-at-a-time lane covers only SPIDY's own requests. It cannot stop another program from using Ollama at the same moment, so rule 4 matters.

## 7. Security

### Separation of duties

| Duty | Owner | Can Qwen influence it? |
|---|---|---|
| Intent recognition | DC-03, rules | No |
| Planning | DC-05, or Qwen on the agent route | Yes: it proposes |
| Permission | Consent, `gate`, the person | **No** |
| Execution | Executor and helper | No |
| Result check | Direct checks; Qwen only where judgement is needed | Partly; the reply then says so |

### Threats

| Threat | Protection | Exists? |
|---|---|---|
| Untrusted input: odd characters, very long text, other programs | Length limits, normalising, pipe token | Mostly |
| Invalid tool arguments | `parse()` returns null and nothing runs; the helper checks again | Partly; the registry adds the first check |
| Unauthorised file access | No file tool today. The project reader: chosen folder, real-path check, secret files skipped | New |
| Duplicate execution | Ledger keys; no blind repeat of a launch or close | Yes |
| Destructive actions | No such tools; risky screen buttons need confirmation; closing never forces | Yes; D-05 to fix |
| Permission escalation | Effects are fixed in code; provenance can be set only by code; approval is for one action | Partly |
| Instructions hidden in web pages or files | Page text never reaches DC-01. Workflows read only names, addresses and states. The gate asks before opening addresses that the person did not name | Yes for Qwen; kept for workflows |
| A misleading page: a channel imitating the name | Channel address compared; similar names lead to a question | New (D-04) |
| Browser safety | No remote-control port; the person's own browser; no sign-in, payment, consent or CAPTCHA steps | Yes |
| Sensitive information | Password fields refused; pictures stay local; logs hold durations and codes, not words | Yes; the log is new |
| Consent bypass | Check inside the executor | D-01 to fix |
| Live trading | No tool exists; requests refused; no interface defined | Kept off |

### A remaining weakness

The gate judges by names on the screen. A button with a misleading label can still be misjudged (`docs/KNOWN_LIMITATIONS.md`). Known workflows reduce this, because they press only a few expected controls. Open-ended work by Qwen does not.

## 8. Switching over safely

| Stage | Behaviour |
|---|---|
| **Off** | Today's behaviour |
| **Shadow** | The Decision Core decides and records what it would do, but the present path acts |
| **On, per tool** | Listed tools use the new route; everything else is unchanged |
| **On** | The default after acceptance |

One setting returns to the earlier behaviour. The safety fixes of MS0 are not behind that switch.
