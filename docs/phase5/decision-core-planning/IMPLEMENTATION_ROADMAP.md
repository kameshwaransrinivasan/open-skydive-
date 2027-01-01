# Deliverable 10: Implementation roadmap

**Status: proposed. Work starts only after the owner approves it.** IDs are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md).

## 1. Order

```mermaid
flowchart LR
  MS0[MS0 Safety fixes and timing] --> MS1[MS1 Decision Core in shadow]
  MS1 --> MS2[MS2 Fast path live]
  MS2 --> MS3[MS3 System tools]
  MS2 --> MS4[MS4 Workflows and YouTube]
  MS2 --> MS5[MS5 Context and clarification]
  MS2 --> MS6[MS6 Model routes]
  MS6 --> MS7[MS7 Project analysis]
  MS2 --> MS8[MS8 OpenJarvis, optional]
  MS3 --> MS9[MS9 Release check]
  MS4 --> MS9
  MS5 --> MS9
  MS6 --> MS9
```

Safety comes first because a faster route would otherwise reach the same holes sooner. MS2 gives the largest benefit; after it, SPIDY is already useful, and each later milestone can be accepted, delayed or dropped on its own.

## 2. Milestones

### MS0: Safety fixes and baseline

| | |
|---|---|
| **Work** | Consent check before early start and inside the executor (D-01). Evidence required for `done` (D-02), with a rule that needs no new classifier: if the task is not in guide mode, is not a question by today's rules and is not picture-only, and the ledger holds no finished action, the reply is "I haven't done anything for this" unless Qwen used `answer`. It is recorded as not confirmed, never as done. MS2 replaces this with the route and its checks. Report a finished action correctly when the model is down (D-03). Channel address required (D-04). Confirm `alt+f4` and `ctrl+w` (D-05). Timing marks and model-call counter (D-14) |
| **Files** | `session.ts`, `orchestrator.ts`, `resolve.ts`, `decide.ts`, `main.ts`, new `trace.ts` |
| **Needs** | Existing uncommitted changes committed or set aside by the owner |
| **Tests** | AC-01 to AC-06, H-T01, H-T02, H-T06 |
| **Integration** | Baseline benchmarks BM-01 to BM-06, BM-08, BM-09 on the unchanged planning path |
| **Done when** | Each defect has a test that failed before and passes now, and the baseline is saved |

### MS1: Decision Core in shadow mode

| | |
|---|---|
| **Work** | `types`, `input`, `intents`, `vocabulary`, `context` (current task only), `classify`, `plan`, `route`. It decides and records, but does not act |
| **Needs** | MS0; ideally Q-01 and the owner's phrases |
| **Tests** | Suite B without B-T06, D-T09, G-T01 to G-T05, BM-01 |
| **Integration** | Runs beside the present path; differences are listed |
| **Done when** | AC-10, AC-13, AC-14 and LT-01 pass, and the difference list has been reviewed |

### MS2: Fast path live

| | |
|---|---|
| **Work** | `StepSource` in the orchestrator; model fetched only for Qwen; `tools`, `checks`, `runner`, `replies`; App Paths launch (D-06); keep the app list (D-15); typed text split (D-08); simple chains such as "open Chrome and YouTube" |
| **Needs** | MS1; new helper build |
| **Tests** | A-T01 to A-T05, A-T11, C-T01, C-T09, C-T10, F-T01, F-T02, F-T06, F-T07, G-T06, G-T08, H suite |
| **Integration** | First with apps, then sites, then chains |
| **Done when** | AC-T01 to AC-T05, AC-T13 and AC-30 (for these) pass on the laptop |

### MS3: System tools

| | |
|---|---|
| **Work** | Volume, mute, screenshot, close app, close tab |
| **Needs** | MS2; Q-03 |
| **Tests** | A-T06 to A-T10, C-T08, B-T04 |
| **Done when** | AC-T07 passes; no unsaved work is lost in the tests |

### MS4: Workflows and YouTube

| | |
|---|---|
| **Work** | **Spike first**, then the YouTube template, channel names (D-07), saved screens |
| **Needs** | MS2; Q-04; the owner's Chrome and internet |
| **Tests** | C-T02 to C-T07, E-T04, F-T03 to F-T05, F-T10, S-T01, S-T02 |
| **Done when** | AC-T06 passes. If the spike fails: a report, and an owner decision about a browser extension |

### MS5: Context and clarification

| | |
|---|---|
| **Work** | References, clarification with a waiting plan, saved task summary (D-18), "continue my last task", queue rules |
| **Needs** | MS2 |
| **Tests** | Suite E, CT-T01 to CT-T10, G-T03, G-T10, G-T11 |
| **Done when** | AC-11, AC-16, AC-T10, AC-T11, AC-T15 pass |

### MS6: Model routes

| | |
|---|---|
| **Work** | `ModelPort`; `answer` route without a picture; memory states and question (Q-08); direct checks on the agent route; hand-over from a workflow |
| **Needs** | MS2 |
| **Tests** | D-T01, D-T02, D-T04 to D-T08, F-T08, F-T09, G-T07; BM-08 to BM-10, BM-13 |
| **Done when** | AC-19, AC-34, AC-T08, AC-T14 pass |

### MS7: Project analysis

| | |
|---|---|
| **Work** | **Trial first:** can the model find real issues in this repository when given facts and short files? Then the read-only reader, citation check and report |
| **Needs** | MS6, BM-13, Q-05 |
| **Tests** | D-T03, S-T09 to S-T11 |
| **Done when** | AC-T09 passes, including the owner's judgement. If the trial fails: deliver the fact report only, and say why |

### MS8: OpenJarvis connection (optional)

| | |
|---|---|
| **Work** | A small tool on the OpenJarvis side calling the existing pipe; settings guide |
| **Needs** | MS2; Q-06; separate approval, because it changes another repository |
| **Tests** | G-T12, and a run with OpenJarvis stopped |
| **Done when** | A request works end to end and SPIDY's rules apply to it |

### MS9: Release check

| | |
|---|---|
| **Work** | All suites, before-and-after benchmark, installer, update of existing documents, conflict list C-01 to C-05 |
| **Done when** | Every criterion has a recorded result. The new core becomes the default only if the owner agrees |

## 3. Dependencies

| Component | Depends on |
|---|---|
| DC-01, DC-03 | Nothing new |
| DC-02 | DC-03's references, `TaskContext` |
| DC-04 | DC-02, DC-03 |
| DC-05 | DC-04, tool registry |
| DC-06 | DC-05, `ModelPort` |
| Workflow runner | Tool registry, checks, `StepSource` |
| New tools | Helper build |
| YouTube template | Runner, spike result |
| Project analysis | `ModelPort`, project reader, trial result |

## 4. What can run in parallel

| Together | Why it is safe |
|---|---|
| MS0's `decide.ts` and `resolve.ts` fixes, and `trace.ts` | Different files |
| MS1 rules, and the helper's App Paths and volume calls | TypeScript and C#, with an agreed interface |
| MS1 rules, and collecting the owner's phrases | Different people |
| After MS2: MS3, MS5, and MS4's template on saved screens | Mostly separate files |

**Not in parallel:** changes to `orchestrator.ts` and `session.ts` (one at a time), and any real desktop or model run, because there is one mouse and one GPU.

## 5. Time estimates

These are my own working times, since I would do the work.

**Basis:** this planning task, with the audit, probes, research, 14 documents and their checks, took about 24 minutes of working time by the session's timestamps. Each milestone is scaled from that by its amount of code, plus repeated test runs (17 seconds each, E-M03) and type checks. This is one data point from planning, not coding, so **the ranges are rough**. They will be corrected after MS0.

| Milestone | My work | Needs the laptop free | Main uncertainty |
|---|---|---|---|
| MS0 | 20–40 min | 30–45 min | Changing `done` may affect existing tests |
| MS1 | 20–40 min | None | Vocabulary |
| MS2 | 30–60 min | 30–45 min | App Paths launch; the orchestrator change |
| MS3 | 20–40 min | 15–20 min | Closing tabs |
| MS4 | Spike 15–30 min; build 30–60 min | 45–60 min | YouTube's page. **Least certain** |
| MS5 | 20–40 min | None | |
| MS6 | 20–35 min | 45–60 min | Cold loads are slow to repeat |
| MS7 | Trial 15–25 min; build 30–50 min | 30–60 min | Model quality |
| MS8 | 10–20 min | 10–15 min | Another repository |
| MS9 | 20–45 min | 60–90 min | Problems found late |
| **All** | **About 4–8 hours** | **About 4.5–6.5 hours** | |

"Needs the laptop free" is time when tests use the mouse, Chrome or the GPU and the owner should not. It is based on the run counts in the benchmark plan, partly overlaps with my work, and can be split into sessions.

The owner's own time (answering questions, writing phrases, speaking to the microphone, reviewing) is not included, and will probably decide the calendar.

**Shortest useful version:** MS0, MS1 and MS2. This gives zero-call opening of apps and sites, about 1 to 2.5 hours of my work, plus 1 to 1.5 hours with the laptop free.

## 6. Ways of working

1. A branch for the work, with one or more commits per milestone. Nothing is pushed unless asked.
2. A failing test first for each defect.
3. A stop for approval after MS0, MS2 and MS4, and before MS7 and MS8.
4. A short result report for each milestone, including what failed.

## 7. Roadmap risks

| Risk | Early sign | Response |
|---|---|---|
| The orchestrator change breaks voice follow-ups | H-T05 fails | Shadow mode and the off switch; smaller steps |
| App Paths launch does not work | First MS2 test | A manual Start menu shortcut, and another look at the options |
| YouTube is not readable enough | Spike | Stop MS4; the rest continues |
| Vocabulary keeps growing | Many misses in the trace log | Add only frequent phrases; the rest go to Qwen or a question |
| Uncommitted work mixes with new work | Now | Settle it before MS0 |
