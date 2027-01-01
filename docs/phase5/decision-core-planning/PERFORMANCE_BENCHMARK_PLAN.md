# Deliverable 8: Performance and optimisation plan

**Status: proposed. No target below has been met or tested.** Existing measurements are in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md).

## 1. Three separate times

| Time | From | To | Who is responsible |
|---|---|---|---|
| **Decision latency** | Final words received | Route and plan chosen | Decision Core only |
| **Time to action start** | Final words received | First tool call sent to Windows | Decision Core, consent, gate, ledger |
| **Total completion** | Final words received | Reply shown after the check | All of the above, plus the app, website and model |

For voice, the time from the end of speech to the final transcript is reported on its own. It belongs to speech recognition.

A slow website makes the third time long. It cannot make the first two long, so it cannot be mistaken for a slow Decision Core.

## 2. Timing marks

Each request gets one trace with these marks, from a monotonic clock:

| Mark | When |
|---|---|
| `t0` | Final words received |
| `t1` | DC-01 finished |
| `t2` | Frames ready (DC-02, DC-03) |
| `t3` | Decision made (DC-04 to DC-06) |
| `t4` | Consent and gate passed |
| `t5` | Tool call sent |
| `t6` | Tool returned |
| `t7` | Check finished |
| `t8` | Reply shown |

`t4` to `t7` repeat for each step. Time spent waiting for the person (confirmation, clarification) is recorded separately and left out of the totals.

Model calls add the values the Ollama adapter already provides and the orchestrator drops today (D-14): load, prompt, generation and total time, plus time to first text.

### Finding the cause of a delay

| Segment | Blame |
|---|---|
| `t0`–`t1` | Input processing |
| `t1`–`t2` | Intent and context |
| `t2`–`t3` | Routing and planning |
| `t3`–`t4` | Permission checks |
| `t4`–`t5` | Queue, ledger, focus |
| `t5`–`t6` | Helper, Windows, app or website |
| `t6`–`t7` | Result check, including page readiness |
| Model load / prompt / generation | Model Manager and Qwen |

For web steps, `t5`–`t7` is split again: address entered, address accepted, page readable. Every report names the largest segment. A segment sum that differs from the total by more than 5% marks the trace as unreliable.

### Log privacy

One line per request, on this laptop only (Q-07): route, reason code, tool names, durations, counts and memory figures. **No words, names, addresses or titles.** 30 days, then deleted.

## 3. What is measured

| Metric | Method | Unit |
|---|---|---|
| Input processing | `t1 - t0` | ms |
| Intent recognition | `t2 - t1` | ms |
| Decision routing | `t3 - t2` | ms |
| LLM invocations | Counter inside the adapter, so no caller can avoid it | count |
| Model cold start | Ollama load time after an unload confirmed through `/api/ps` | ms |
| First token | Request sent to first text | ms |
| Inference | Prompt and generation times from Ollama | ms, tokens/s |
| Tool execution | `t6 - t5`, per tool | ms |
| End to end | `t8 - t0`, without waiting for the person | ms |
| RAM peak and average | Windows counters each second: available RAM, commit, and working set per process group (SPIDY, speech, Ollama, Chrome) | MB |
| VRAM peak and average | One `nvidia-smi` process in loop mode, started before the run | MB |
| CPU | Same sampler, total and per group | % |
| GPU | Same `nvidia-smi` process | % |

Starting `nvidia-smi` once avoids adding 159–235 ms (E-M04) inside a measured task. The sampler's own CPU use is measured with nothing running and reported. `test-results/qa/` already holds samples in a similar form, so that sampler can probably be reused.

## 4. Samples needed

| Statistic | At least | Reason |
|---|---|---|
| P50 | 20 | |
| P95 | 100 | About 5 samples lie beyond it |
| P99 | 500 | Same |

With fewer samples the report gives the median, minimum, maximum and count, and **leaves P95 or P99 blank**.

| Test type | Runs | Statistics possible |
|---|---|---|
| Decision only, no desktop | 10,000 | P50, P95, P99 |
| Fake desktop, complete path | 1,000 | P50, P95, P99 |
| Real app or volume command | 30 each | P50 |
| Real YouTube workflow | 20 | P50 and success rate |
| Model, warm | 30 | P50 |
| Model, cold | 10 | Median, range |

## 5. Procedure

1. Record the build, Git state, power mode, charger, free RAM, commit, VRAM and the largest open programs.
2. Use two conditions: **normal use** (developer tools closed) and **loaded** (as in E-M06). Never mix them.
3. Warm up once and discard it. Cold runs unload the model first and confirm that it is gone.
4. Alternate old and new versions in the same session, so that drift affects both.
5. Close apps between launch runs. Record "already open" as its own case.
6. Keep raw results in `test-results/decision-core/`, with one summary produced by script.
7. Real desktop runs happen only while the owner is away from the mouse and has agreed.

**Baseline first.** MS0 adds the marks to today's code and records the "before" figures. Without that, no improvement can be claimed.

## 6. Benchmark cases

| ID | Case | Conditions |
|---|---|---|
| BM-01 | Decision only: all test phrases | CPU |
| BM-02 | Open Chrome: closed, and already open | Model cold and warm |
| BM-03 | Open Calculator, open VS Code | Model cold |
| BM-04 | Open YouTube | Chrome open and closed |
| BM-05 | Volume up | |
| BM-06 | Open Chrome and YouTube | |
| BM-07 | PC Doc latest video | After the MS4 spike |
| BM-08 | Explain Python | Cold and warm; with and without a picture |
| BM-09 | An open-ended desktop task | Warm; before and after |
| BM-10 | Cold load at different free-RAM levels | Sets the limits in [HARDWARE_ANALYSIS.md](HARDWARE_ANALYSIS.md) section 3 |
| BM-11 | One hour idle | Memory growth, wake-ups |
| BM-12 | Stop during each kind of wait | |
| BM-13 | Prompt reading speed at 1,000, 3,000 and 5,000 tokens | Decides MS7 |

## 7. Proposed targets

Each says where it comes from. **Provisional** targets must be set again after the MS0 baseline.

| ID | Target | Basis | Status |
|---|---|---|---|
| LT-01 | Decision latency P95 ≤ 5 ms, P99 ≤ 10 ms, no phrase above 50 ms | Existing rules: P95 0.18 ms (E-M01). Leaves room for more words, context and Electron | Firm goal |
| LT-02 | Time to action start, typed, simple command: P95 ≤ 100 ms | No measurement yet of the window check before a task | **Provisional** |
| LT-03 | **0** model calls on T01 to T07 and T11, in runs that stay on their route. Hand-overs are counted and reported separately | Counted | Absolute |
| LT-04 | **0** model loads caused by those requests | Ollama `/api/ps` before and after | Absolute |
| LT-05 | **0** Ollama or `nvidia-smi` status calls on those requests | Counted | Absolute |
| LT-06 | SPIDY's own share of a simple command (total minus `t5`–`t6`): P50 ≤ 500 ms | One window check and a reply; compare E-R16 | **Provisional** |
| LT-07 | Total completion for simple commands: lower than the baseline in the same session, warm and cold | At least two model calls removed (E-M02) | Relative |
| LT-08 | YouTube workflow time | No complete run exists | **No target until the spike** |
| LT-09 | Warm first text for a question without a picture: no slower than today | E-R03, E-R05 | Relative |
| LT-10 | Decision Core memory: ≤ 20 MB over the baseline after 1,000 requests, and no steady growth | Small tables and bounded queues | **Provisional** |
| LT-11 | Stop latency: no worse than today (P95 about 1 ms) | E-R15 | Relative |

There is deliberately no promise such as "Chrome opens in one second". That time belongs to Chrome, Windows and the disk.

## 8. Optimisations, in order of value

| # | Change | Removes | Milestone |
|---|---|---|---|
| 1 | Rules finish known commands | 2–3 model calls, and a cold load | MS2 |
| 2 | Direct checks in place of a model check | 1 call per task | MS2 |
| 3 | Status only when escalating | 0.2–0.3 s | MS2 |
| 4 | No picture or control list for simple commands | 0.1–0.3 s and GPU work | MS2 |
| 5 | Read the app list once, in the background | A slow first launch | MS2 |
| 6 | Direct checks on the agent route where one exists | Some checking calls | MS6 |
| 7 | No picture for questions that are not about the screen | Picture processing; amount to be measured in BM-08 | MS6 |
| 8 | Start loading as soon as a D request is recognised | Part of a cold start | MS6, only if measured useful |

Considered and left out: worker threads for rules, a cache of past decisions, and preloading the model. The rules take under a millisecond, so there is nothing for the first two to save.

## 9. Report format

Each benchmark report has: conditions, sample counts, the three times, segments, call counts, RAM and VRAM peaks and averages, the largest cause of delay, failures, and a comparison with the baseline. Failed runs are counted and shown, never removed.
