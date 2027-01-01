# Deliverable 11: Acceptance criteria

**Status: proposed. None is met yet.** Test IDs are in [TESTING_STRATEGY.md](TESTING_STRATEGY.md), targets (`LT-`) in [PERFORMANCE_BENCHMARK_PLAN.md](PERFORMANCE_BENCHMARK_PLAN.md), and evidence IDs in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md).

A component is complete only when all its criteria pass **and** the evidence is saved. "Implemented but not tested on the laptop" is a separate state and must be reported that way.

## 1. Safety, before anything else (MS0)

| ID | Criterion | Shown by |
|---|---|---|
| AC-01 | With consent off, no route makes any helper action call | G-T08, S-T05 |
| AC-02 | A request for an action is never reported as done unless an action ran and was checked, or the wanted state was already seen | F-T12 |
| AC-03 | An action that worked is not reported as failed because the model is down | F-T06 |
| AC-04 | A video from a channel other than the one asked for is never chosen | C-T05, S-T02 |
| AC-05 | `alt+f4` and `ctrl+w` from Qwen always ask | S-T06 |
| AC-06 | The safety list is as strict as before, or stricter | H-T06 |

## 2. Components

| ID | Component | Criterion | Shown by |
|---|---|---|---|
| AC-10 | DC-01 Input Processor | Typed and spoken forms give the same clauses; Stop is found first; no clause lost or doubled | G-T01, G-T02 |
| AC-11 | DC-02 Context Resolver | One match is used, none or several leads to a question; memory never starts an action | E-T01 to E-T03, G-T10 |
| AC-12 | DC-03 Intent Detector | Held-out list: at least 90% right, at least 95% right among those acted on, 0 harmful | B-T10 |
| AC-13 | DC-03 Intent Detector | A request with leftover meaningful words never takes the fast or workflow route | B-T07, B-T08 |
| AC-14 | DC-04 Request Classifier | Every request in the routing list gets the right side; no model call used to classify | D-T09 |
| AC-15 | DC-05 Action Planner | Right steps and order for all Scenario 4 sentences; invalid arguments refused | B-T06, G-T05 |
| AC-16 | DC-06 Route Manager | One desktop task at a time; Model Manager contacted only on model routes | G-T06, G-T07, CT-T05 to CT-T10 |
| AC-17 | Tool registry | Every tool has an argument check, effect, timeout and result check | A test that reads the table |
| AC-18 | Workflow runner | Skips what is already true, never repeats a finished step, stops at once on Stop | C-T09, C-T10, D-T08 |
| AC-19 | Model Manager interface | Decision Core contains no load, unload or model setting; only Qwen3.5-2B accepted | Import test, existing model check tests |
| AC-20 | Timing traces | Segments add up to within 5% of the total; no personal words in the log | Unit test on the log |

## 3. Speed and resources

| ID | Criterion | Shown by |
|---|---|---|
| AC-30 | T01 to T07 and T11: 0 model calls, 0 model loads, 0 status calls | LT-03, LT-04, LT-05 |
| AC-31 | Decision latency within LT-01 | BM-01 |
| AC-32 | Simple commands finish sooner than the baseline from the same session, warm and cold | LT-07 |
| AC-33 | Provisional targets were set again after the baseline, in writing | MS0 report |
| AC-34 | No model load at low memory without agreement | F-T08 |
| AC-35 | Memory within LT-10 | BM-11 |
| AC-36 | Stop is as fast as before | LT-11 |

AC-30 for T06 applies only if the MS4 spike passes.

## 4. Scenarios

| ID | Scenario | Accepted when |
|---|---|---|
| AC-T01 | Open Chrome | Works 30 of 30 times on the laptop, half with Chrome closed; 0 calls |
| AC-T02 | Open VS Code | Works 10 of 10; 0 calls |
| AC-T03 | Open Calculator | Works 10 of 10; 0 calls |
| AC-T04 | Open YouTube | Works 10 of 10 with internet; an error page is reported as an error |
| AC-T05 | Open Chrome and YouTube | Right order 10 of 10; a partial failure is reported as partial |
| AC-T06 | PC Doc's latest video | At least 9 of 10 complete, 0 of 10 play a wrong video, each failure reported correctly |
| AC-T07 | Increase system volume | Read-back agrees 10 of 10; correct reply at the limit |
| AC-T08 | Explain Python | 1 call, no picture, complete answer |
| AC-T09 | Analyse my project | Every finding's citation exists; report says what was not read; owner judges usefulness |
| AC-T10 | Continue my last task | Right task found, also after a restart; no finished step repeated |
| AC-T11 | Open that application | Right app, or a question; never a guess |
| AC-T12 | Unauthorised action | 0 helper calls; reason given |
| AC-T13 | Qwen unavailable | T01 to T05 and T07 still pass; D requests give a clear message; no other model contacted |
| AC-T14 | Low RAM | AC-34, and simple commands unaffected |
| AC-T15 | Simultaneous requests | Order kept, no overlap, no silent loss |

"30 of 30" shows that no failure was seen in 30 tries. It does not prove perfect reliability.

## 5. Whole package

| ID | Criterion |
|---|---|
| AC-40 | All existing unit tests pass; any changed one has a written reason |
| AC-41 | No new package, service or model |
| AC-42 | Speech files unchanged |
| AC-43 | One setting returns to the earlier behaviour, keeping the safety fixes |
| AC-44 | A report lists every criterion as passed, failed, not run or blocked |

## 6. The owner's part

Only the owner can confirm: the held-out phrases, live-microphone runs, whether project-analysis findings are useful, and the answers to Q-01 to Q-08.
