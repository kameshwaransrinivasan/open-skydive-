# Deliverable 2: Hardware analysis

IDs are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md).

## 1. Conclusion

- **RAM is the tightest limit**, not the GPU. With developer tools open, only 714 MB was available (E-M06).
- **Qwen3.5-2B fits in 4 GB of VRAM** with the current 8,192-token context (E-R10), but only one copy, one context size and one request at a time.
- **The model is affordable when it is warm and needed, and very expensive when it is cold.** A cold start costs 10 to 15 seconds in normal conditions (E-R01, E-R02) and took over four minutes once when RAM was short (E-R11).
- **The cheapest optimisation is not to start the model.** The rules that replace it take under a millisecond on the CPU (E-M01).

## 2. The laptop

| Part | Specification | What it means here |
|---|---|---|
| CPU | Intel Core i5-11400H, 6 cores, 12 threads | Ample for rules, UI Automation and speech. No CPU work in the Decision Core needs a worker thread |
| RAM | 8 GB; 7,915 MB visible to Windows | The main constraint |
| GPU | RTX 3050 Laptop, 4,096 MB VRAM | Holds one 2B model at 4-bit with 8,192 tokens of context |
| OS | Windows 11 Home (build 26200) | UI Automation, Core Audio and App Paths are all available |

## 3. RAM budget

| Item | RAM | Source |
|---|---|---|
| Total visible | 7,915 MB | E-M06 |
| Available, developer tools open | 714 MB | E-M06 |
| Speech sidecar when on | 981 MB | E-R13 |
| Model once loaded | About 400 MB, besides its VRAM | E-R20 |
| Extra RAM while the model loads | Not measured | To benchmark |
| Chrome with a YouTube page | Not measured | To benchmark |

What follows from this:

1. **Speech, Chrome and a model load may not fit comfortably together.** Whether they do in ordinary use, without developer tools, is not known. The first benchmark must record it.
2. **Free RAM alone does not predict a slow load.** E-R11 was at about 0.7 GB free, but the number of runs at each level is too small to draw a limit. The limits below are starting points to calibrate, not facts.
3. **The Decision Core must add almost no memory.** It holds small tables, one task context and a bounded queue. Target LT-10 caps its growth.

### Proposed RAM policy before a cold model load

This belongs to the Model Manager. The Decision Core only receives the resulting state.

| State | Starting limit (to calibrate) | Behaviour |
|---|---|---|
| `warm` | Model already loaded | Use it; no RAM check needed |
| `cold` | Not loaded, at least 1,500 MB available | Load; tell the person it is loading |
| `constrained` | Not loaded, less than 1,500 MB available | Say that it may take minutes, and ask before loading (Q-08) |
| `unavailable` | Ollama not running, model missing, or load failed | Say so plainly. No other model is tried |

1,500 MB is the value the code already uses for its low-memory notice (`src/main/main.ts:100`). Today that is only a message; nothing changes in behaviour.

Direct commands and known workflows **ignore this table completely**, because they do not use the model.

## 4. VRAM budget

| Item | VRAM | Source |
|---|---|---|
| Total | 4,096 MB | |
| Used with the model unloaded | 352 MB | E-M07 |
| Model | 1,629 MB | E-R10 |
| In use overall with the model loaded | 2,855 MB | E-R10 |
| Left over | About 1,240 MB | Calculated |

- A **second copy or a second model does not fit** safely beside this, which agrees with the one-model rule.
- **Do not raise the context size.** The model supports far more (W-04), but a longer context needs more memory, and changing it reloads the model (E-R09).
- **Two parallel requests** multiply the context memory (W-01). The existing one-at-a-time lane (`src/main/providers/ollama.ts:15-17`) is right.
- Other GPU users (a game, video editing, a second Ollama client) can take the leftover. The adapter already handles an out-of-memory error by unloading and retrying once.

## 5. CPU workload

| Work | Cost | Where it runs |
|---|---|---|
| Deciding by rules | P95 0.18 ms (E-M01) | Main process, directly. A worker would cost more than it saves |
| Reading controls | 100–316 ms (E-R16) | Helper process |
| `nvidia-smi` | 159–235 ms per call (E-M04) | Separate process. Remove from the simple path; cache for a few seconds elsewhere |
| Speech recognition | Own process | Unchanged |
| Screen pictures | Only for the model | Skipped completely when no model is used |

One caution comes from another assistant: a user reported local sentence matching that took about 51 seconds because of heavy patterns (W-06). So the new parser uses word tables and one pass over the words, not large backtracking patterns, and has a time limit in its tests (LT-01).

## 6. GPU workload and model feasibility

| Question | Answer | Evidence |
|---|---|---|
| Can the laptop run Qwen3.5-2B? | Yes | E-R10 |
| Warm text speed | 93–104 tokens/s | E-R03 |
| Warm planning turn with a picture | About 1–2 s | E-R04, E-R05 |
| Cold first command | 9.5–15.3 s | E-R01, E-R02 |
| Can it watch video? | No, single pictures only | `docs/KNOWN_LIMITATIONS.md` |
| Can it be fine-tuned here? | Not sensibly: 8 GB RAM and 4 GB VRAM. See [LLM_INVOCATION_POLICY.md](LLM_INVOCATION_POLICY.md) section 9 | |

## 7. Expected use per route

"None" means the design makes no use of it. Unmeasured cells say so.

| Route | CPU | RAM added | VRAM added | Model |
|---|---|---|---|---|
| Direct command | Rules, then the app's own start | None by SPIDY; the app's own | None | Not loaded |
| Known workflow | Rules and repeated control reads | None by SPIDY; Chrome's own (not measured) | Chrome's own video decoding (not measured) | Not loaded |
| Clarification | Rules | None | None | Not loaded |
| Question without a screen | Low | Load cost if cold | 1,629 MB | 1 call |
| Open-ended desktop task | Control reads, pictures | Load cost if cold | 1,629 MB | 2 or more calls |
| Project analysis | File reading, then the model | Bounded by reading limits | 1,629 MB | Several, capped |

## 8. Warm and idle model policy

The Model Manager owns this. The Decision Core can only say "a model is likely to be needed".

| Option | For | Against | Decision |
|---|---|---|---|
| Load at SPIDY start | First question is fast | Uses 1.6 GB of VRAM and scarce RAM all day, for commands that do not need it | **Rejected** |
| Keep loaded for ever | No cold starts | Same | **Rejected** |
| Load when a request needs it, unload when idle | No cost for simple commands | First complex request is slow | **Chosen**; it is what the code does now (2 minutes by default, 15 in "Fastest") |
| Start loading as soon as a complex request is recognised, while the person is still speaking | Hides part of the cold start | A wrong guess loads for nothing | **Optional**, after measuring; only for a final or stable clause already classed as D |

`keep_alive` is sent with each request, which overrides the server default (W-01), so no Ollama setting has to change.

## 9. Recommendations

1. Decide before touching the model, the GPU or the screen.
2. Remove `nvidia-smi` and Ollama status calls from task start; ask only when escalating.
3. Keep one model, one context size, one request at a time.
4. Send no picture for questions that are not about the screen.
5. Do not run the speech sidecar's load, a model load and a browser launch at the same moment; the queue already serialises SPIDY's own work.
6. Record available RAM, commit, VRAM and Chrome memory with every benchmark run, and note what else was open. The 714 MB figure must not be treated as normal use.
7. Read the installed-app list once in the background after start, and keep it on a failed lookup (D-15).

## 10. Not known yet

- Free RAM in ordinary use without developer tools.
- Chrome's memory during the YouTube flow.
- RAM needed while the model loads.
- How load time changes with free RAM.
- Prompt-reading speed for long inputs, which decides how practical project analysis is.

All five are in [PERFORMANCE_BENCHMARK_PLAN.md](PERFORMANCE_BENCHMARK_PLAN.md).
