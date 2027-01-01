# Deliverable 3: Decision Core architecture

**Status: proposed. Nothing here is implemented.** IDs are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md).

## 1. The design in short

1. Every request is first decided by rules, in the main process, before any model, status or screen call.
2. The decision picks one of seven routes. Only two of them use Qwen.
3. **There is one executor and two sources of steps.** Rules produce steps for known work; Qwen produces steps for open-ended work. Both go through the same consent, gate, ledger, stop handling and helper.
4. A request takes the fast route only if **every meaningful word was understood**. Anything left over blocks it.
5. Success is reported only from an observed result.

Point 3 is the main structural choice. It means the fast route cannot skip a safety check, because it has no separate way to act.

## 2. Architecture

```mermaid
flowchart TB
  subgraph IN[Inputs, existing]
    STT[Speech transcript]
    TXT[Typed text]
    PIPE[Local pipe]
  end
  subgraph DC[Decision Core, new: rules only]
    DC01[DC-01 Input Processor]
    DC02[DC-02 Context Resolver]
    DC03[DC-03 Intent Detector]
    DC04[DC-04 Request Classifier]
    DC05[DC-05 Action Planner]
    DC06[DC-06 Route Manager]
    DC01 --> DC03
    DC02 <--> DC03
    DC03 --> DC04 --> DC05 --> DC06
  end
  STT --> DC01
  TXT --> DC01
  PIPE --> DC01
  subgraph SRC[Step sources]
    RULES[Workflow runner, new]
    QWEN[Qwen planning loop, existing]
  end
  subgraph EX[One executor, existing]
    PG[Permission Gateway: consent and gate]
    LED[Action ledger]
    TOOLS[Tool registry, new table]
    HELP[Windows helper]
    VER[Result checks, new]
    PG --> LED --> TOOLS --> HELP --> VER
  end
  DC06 -- fast / workflow --> RULES
  DC06 -- agent --> QWEN
  DC06 -- answer --> MP
  DC06 -- clarify / refuse / control --> REP[Reply]
  RULES --> PG
  QWEN --> PG
  QWEN <--> MP[Model Manager interface]
  VER --> RULES
  VER --> QWEN
  VER --> REP
  RULES -. cannot continue .-> QWEN
  MP --> OLL[Ollama: Qwen3.5-2B]
  DC02 <--> CTX[(Task context)]
  DC02 -. read only .-> MEM[(Memory, RAG: separate systems)]
```

## 3. The six components

The brief gives only names for DC-01 to DC-06 and no blueprint was found (Q-01). These definitions are my proposal. All six are plain functions in one process: no services, no workers, no message bus.

| Component | Job | Input | Output | Rules or Qwen | Built from |
|---|---|---|---|---|---|
| **DC-01 Input Processor** | Clean the words, catch Stop, drop fillers, split into clauses, remove duplicates | Raw text, source, final or partial | `Request` with `Clause[]` | Rules | `splitClauses`, `isStop`, `isFillerOnly`, wake-word removal |
| **DC-02 Context Resolver** | Replace "that app", "that channel", "my last task" with a real thing, or say it cannot | Reference, `TaskContext` | One referent, several, or none | Rules | `TaskContext`, later saved task summary and memory interface |
| **DC-03 Intent Detector** | Find the action, its object and details in each clause; record leftover words | `Clause` | `Frame` | Rules | `classify`, `parseIntent`, `nameScore`, app and site tables |
| **DC-04 Request Classifier** | Choose category A to E for the whole request | `Frame[]` | Category and reason | Rules | New |
| **DC-05 Action Planner** | Turn frames into ordered steps with checks; fill in a workflow template | `Frame[]`, category | `Plan` | Rules. For open-ended work the plan is Qwen's and is made one turn at a time | New, plus templates |
| **DC-06 Route Manager** | Pick the route; own the queue; start, hand over or end the work; contact the Model Manager only for a model route | `Plan` or category | `Decision` | Rules | Replaces the choice made in `dispatch` |

**Qwen never chooses the category or the route.** The recorded comparison favours rules for this (E-R17), and a model call to decide whether to call the model would defeat the purpose.

## 4. Data passed between components

```ts
type Source = 'voice' | 'text' | 'bridge';

interface Request { id: string; source: Source; raw: string; clauses: Clause[]; final: boolean; at: number; attachments: number }
interface Clause  { id: string; raw: string; text: string; tokens: string[] }

interface Frame {
  clauseId: string;
  act: 'open' | 'close' | 'go' | 'search' | 'play' | 'volume' | 'mute' | 'screenshot' | 'save' | 'scroll'
     | 'type' | 'click' | 'explain' | 'analyse' | 'continue' | 'stop' | 'unknown';
  slots: { app?: Ref; site?: Ref; channel?: Ref; pick?: 'latest' | 'another' | number; text?: string; amount?: Amount };
  leftover: string[];                 // meaningful words nothing accounted for
  match: 'exact' | 'partial' | 'none';
}
interface Ref { said: string; id?: string; state: 'resolved' | 'several' | 'unresolved'; options?: string[] }

interface Decision {
  requestId: string; category: 'A' | 'B' | 'C' | 'D' | 'E';
  route: 'control' | 'fast' | 'workflow' | 'clarify' | 'answer' | 'agent' | 'refuse';
  plan?: Plan; question?: { text: string; options: string[] };
  usesModel: boolean; reason: string; // a fixed code, for logs and tests
}

interface Plan { id: string; steps: Step[]; origin: 'rules' | 'template' }
interface Step { id: string; tool: ToolName; args: unknown; after: string[]; pre: Check[]; post: Check[]; timeoutMs: number; retries: 0 | 1 }
```

`match` is one of three words, not a percentage. The rules have no honest way to produce a probability, and a made-up 0.87 would look like a measurement.

## 5. The coverage rule

This is what makes a fast route safe.

> A request is eligible for the fast or workflow route only if, in every clause, each word is either part of the action, part of a resolved name, or on a short list of harmless words ("please", "konjam", "for me", "da").

| Request | Leftover | Result |
|---|---|---|
| "Chrome open pannu" | none | Fast |
| "Open Chrome and delete my history" | "delete my history" | Not fast. Risk word; goes to the gate through the open-ended route |
| "Open the Chrome settings page about privacy" | "settings page about privacy" | Not fast. Qwen |
| "Don't open Chrome" | "don't" is a negation | Not an open request |

Today's code does the opposite in some cases: it opens what it recognised and leaves the rest to Qwen. That is fine for early start in speech, but not for declaring a task finished.

## 6. The twelve stages and what can be skipped

| # | Stage | Component | Fast | Workflow | Context | Answer | Agent |
|---|---|---|---|---|---|---|---|
| 1 | Input processing | DC-01 | Yes | Yes | Yes | Yes | Yes |
| 2 | Fast command detection | DC-03 | Combined with 3 and 4 | Combined | Combined | Combined | Combined |
| 3 | Intent recognition | DC-03 | Yes | Yes | Yes | Yes | Yes |
| 4 | Entity extraction | DC-03 | Yes | Yes | Yes | Skip | Partial |
| 5 | Context resolution | DC-02 | **Skip** unless a reference is present | Only if a reference is present | Yes | Only if a reference is present | Yes |
| 6 | Policy evaluation | DC-04 | Yes | Yes | Yes | Yes | Yes |
| 7 | Workflow planning | DC-05 | **Skip**: one step | Yes | Depends | Skip | Qwen, per turn |
| 8 | Tool selection | DC-05 | Table lookup | Table lookup | Table lookup | Skip | Qwen writes a command |
| 9 | Permission check | Gateway | **Never skipped** | Every step | Every step | No action, so nothing to permit | Every step |
| 10 | Execution | Executor | Yes | Yes | Yes | Skip | Yes |
| 11 | Result check | Checks | One direct check | After every step | Yes | Skip | Direct check if one exists, otherwise Qwen |
| 12 | Reply | Templates or Qwen | Fixed sentence | Fixed sentence | Fixed sentence | Qwen's text | Qwen's text plus the checked result |

Stages 2, 3 and 4 are one pass over the words, not three.

## 7. The routes

### 7.1 Fast path

```mermaid
sequenceDiagram
  participant P as Person
  participant DC as Decision Core
  participant G as Permission Gateway
  participant T as Tool and helper
  P->>DC: "Chrome open pannu"
  DC->>DC: clean, detect, classify A
  DC->>G: consent? gate(open Chrome)?
  G-->>DC: allow
  DC->>T: open Chrome
  T-->>DC: Chrome window in front
  DC-->>P: "Chrome is open."
  Note over DC,T: No model, no status call, no picture
```

### 7.2 Multi-step workflow path

```mermaid
flowchart TD
  A[Plan with ordered steps] --> B{Step already true?}
  B -- yes --> N[Next step]
  B -- no --> C[Gate]
  C -- allow --> D[Run the tool]
  C -- confirm --> U[Ask the person] -- yes --> D
  C -- refuse --> F[Stop and report]
  D --> E{Check passed?}
  E -- yes --> N
  E -- no --> R[Recovery, 7.6]
  N --> Z{More steps?}
  Z -- yes --> B
  Z -- no --> OK[Report what was observed]
```

Details: [MULTI_STEP_WORKFLOW_DESIGN.md](MULTI_STEP_WORKFLOW_DESIGN.md).

### 7.3 Context-dependent path

1. DC-03 marks a reference ("that application", "my last task").
2. DC-02 looks in this order: the current task, the last task within the follow-up window, the saved task summary, then the memory interface.
3. Exactly one match: put it in the frame and continue as A or B.
4. Several, or none: clarification.
5. Only if the context is found **and** the work itself needs interpretation does it go to Qwen.

Memory text is treated as information. It can fill in a name; it can never add an action.

### 7.4 LLM path

Two forms:

- **Answer**: a question needing no action. One call. No picture unless the question is about the screen.
- **Agent**: open-ended desktop work. The existing loop, entered only from here.

```mermaid
sequenceDiagram
  participant DC as Route Manager
  participant MM as Model Manager interface
  participant Q as Qwen3.5-2B
  participant E as Executor
  DC->>MM: state()
  MM-->>DC: warm / cold / constrained / unavailable
  alt unavailable
    DC-->>DC: tell the person, try no other model
  else usable
    DC->>MM: stream(request)
    MM->>Q: one request at a time
    Q-->>E: proposed command
    E->>E: gate, then run, then check
  end
```

### 7.5 Clarification path

- One question, naming the choices found: "Which channel: PC Doc (@…) or PC Doctor (@…)?"
- The unfinished plan waits, with its place kept.
- The answer fills the missing slot. An unrelated new command replaces the waiting plan and says so.
- The question expires with the follow-up window (2 minutes today). An answer after that starts a new request.
- The choices shown come from the screen or the context, never from the model.

### 7.6 Failure and recovery path

```mermaid
flowchart TD
  F[Check failed] --> O[Look again: did it work late?]
  O -- yes --> OK[Continue]
  O -- no --> S{Safe to repeat?}
  S -- yes, not repeated yet --> R[Try once more]
  R --> C{Check}
  C -- pass --> OK
  C -- fail --> K
  S -- no --> K{Known cause?}
  K -- yes --> H[Report the exact cause and what was done]
  K -- no --> Q{Would Qwen help, and is it usable?}
  Q -- yes --> A[Hand over to the agent route with the steps already done]
  Q -- no --> H
```

- **Hand-over keeps the ledger**, so Qwen does not repeat finished steps.
- **Not everything is handed over.** "Chrome is not installed", "the site cannot be reached" and "no such channel" are answers, not problems for a model.
- **An unclear outcome is reported as unclear**, using the ledger's existing `unknown` state.

## 8. Decision flow

```mermaid
flowchart TD
  S([Request]) --> ST{Stop?}
  ST -- yes --> CTL[control: stop everything now]
  ST -- no --> F[Frames from DC-03]
  F --> REF{Reference to resolve?}
  REF -- yes --> CR[DC-02] --> M{How many matches?}
  M -- one --> COV
  M -- none or several --> CL[clarify]
  REF -- no --> COV{All words covered and all names resolved?}
  COV -- yes --> FT{Forbidden or no such tool?}
  FT -- forbidden --> RF[refuse]
  FT -- allowed --> N{How many steps?}
  N -- one --> FA[fast]
  N -- several --> WF[workflow]
  COV -- no --> W{Why?}
  W -- known action, missing name --> CL
  W -- question or explanation --> AN[answer]
  W -- analysis or unknown action --> AG[agent]
```

A known action with a missing object always becomes a question to the person. It is never passed to Qwen to guess.

## 9. How the two step sources share one executor

```ts
interface StepSource { next(seen: Observed, history: StepResult[]): Promise<Next> }
type Next =
  | { kind: 'step'; step: Step }
  | { kind: 'finished'; reply: string; evidence: string[] }
  | { kind: 'clarify'; question: string; options: string[] }
  | { kind: 'escalate'; why: string }
  | { kind: 'failed'; why: string };
```

- `RuleSource` wraps a `Plan`.
- `QwenSource` wraps today's `plan()` and gets its model **only when first asked for a step**. That one change removes the status calls from simple commands (D-12).
- `Orchestrator.loop` asks the current source for the next step and passes it to the existing `execute()`.

What stays as it is: `execute()`, the gate, the ledger, epochs, Stop, takeover and the observer.

## 10. Rules that must always hold

| # | Rule | How it is checked |
|---|---|---|
| 1 | No tool runs without consent and a gate decision | A test that calls every tool with consent off, by every route |
| 2 | Qwen's text never changes a permission | The gate reads only the person's words, the screen labels and the tool's fixed effect |
| 3 | Routes `control`, `fast`, `workflow`, `clarify` and `refuse` make zero model calls. A hand-over (7.6) is a **recorded change of route** to `agent`, with its reason; calls after it count for `agent` | A counter in the adapter, asserted in tests |
| 4 | "Done" needs evidence | Every action's check result is stored with the reply |
| 5 | The same step is not run twice | Existing ledger keys |
| 6 | Stop wins at every point | Existing epoch design, extended to workflow waits |
| 7 | Only `qwen3.5:2b` can ever be called | Existing `assertQwen` |
| 8 | Live trading is not a tool | It is not in the registry; a request for it is refused |

## 11. Concurrency

- **One desktop task at a time.** There is one mouse, one keyboard and one front window.
- New words while a task runs: a follow-up joins it, a correction changes it, Stop ends it. This is existing behaviour.
- An unrelated request waits in a queue of at most 5 (proposed). When full, SPIDY says so.
- **Steps run side by side only when both are read-only or neither uses focus**, for example reading the volume while a page loads. Opening two apps stays in order, because each steals focus from the other.

## 12. Where the code would live

```
src/main/decision/
  types.ts        section 4
  input.ts        DC-01
  context.ts      DC-02
  intents.ts      DC-03, with vocabulary.ts (words, apps, sites)
  classify.ts     DC-04
  plan.ts         DC-05
  route.ts        DC-06 and the queue
  tools.ts        tool registry
  checks.ts       result checks
  runner.ts       RuleSource
  workflows/      youtube.ts, open-and-go.ts
  replies.ts      fixed sentences
  trace.ts        timings
```

Rough size: 1,200 to 1,600 lines including the workflow templates. This is an estimate from the size of similar existing files, not a measurement. Changes to existing files are listed in [INTEGRATION_BLUEPRINT.md](INTEGRATION_BLUEPRINT.md).
