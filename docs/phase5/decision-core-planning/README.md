# SPIDY Decision Core: planning package

**Planning only. Nothing here is implemented, and no existing file was changed.** Prepared on 28 December 2026 for branch `release/82-verified` (head `587a24e` plus the uncommitted changes already present).

**Short on time?** Read [FINAL_ENGINEERING_RECOMMENDATION.md](FINAL_ENGINEERING_RECOMMENDATION.md).

| # | Document | Answers |
|---|---|---|
| 1 | [CODEBASE_AUDIT.md](CODEBASE_AUDIT.md) | What exists, what is missing, where time is lost |
| 2 | [HARDWARE_ANALYSIS.md](HARDWARE_ANALYSIS.md) | What the laptop can afford |
| 3 | [DECISION_CORE_ARCHITECTURE.md](DECISION_CORE_ARCHITECTURE.md) | Components, routes, diagrams |
| 4 | [LLM_INVOCATION_POLICY.md](LLM_INVOCATION_POLICY.md) | When Qwen is used; decision matrix; T01 to T15; training |
| 5 | [FAST_EXECUTION_ARCHITECTURE.md](FAST_EXECUTION_ARCHITECTURE.md) | How simple commands run, and the tool registry |
| 6 | [MULTI_STEP_WORKFLOW_DESIGN.md](MULTI_STEP_WORKFLOW_DESIGN.md) | Workflows, YouTube, project analysis |
| 7 | [INTEGRATION_BLUEPRINT.md](INTEGRATION_BLUEPRINT.md) | Interfaces, file changes, OpenJarvis, security |
| 8 | [PERFORMANCE_BENCHMARK_PLAN.md](PERFORMANCE_BENCHMARK_PLAN.md) | Measurements and targets |
| 9 | [TESTING_STRATEGY.md](TESTING_STRATEGY.md) | Suites A to H and security tests |
| 10 | [IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md) | Order, dependencies, time |
| 11 | [ACCEPTANCE_CRITERIA.md](ACCEPTANCE_CRITERIA.md) | When each part counts as complete |
| 12 | [FINAL_ENGINEERING_RECOMMENDATION.md](FINAL_ENGINEERING_RECOMMENDATION.md) | Recommendation, rejected options, risks |
| | [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md) | Every fact, defect, assumption, question and source, with IDs |

Two items were added to the suggested structure: the evidence ledger, so that each number is stated once, and `evidence/`, which holds the probe scripts and their output.

## Rerunning the probes

The scripts in `evidence/` end in `.txt` so that no build or test picks them up. They use the real modules with a fake desktop and a scripted planner; they do not touch the mouse, Chrome or Ollama. To run one, copy it out of the repository as a `.ts` file, bundle it with the project's own esbuild (`--bundle --platform=node`), and run it with Node. The import paths are absolute, for this laptop.

## Words used

| Term | Meaning |
|---|---|
| Frame | One recognised action with its details |
| Route | The way a request is handled: control, fast, workflow, clarify, answer, agent or refuse |
| Gate, Permission Gateway | The existing safety check before every action |
| Ledger | The existing record of actions, used to avoid doing one twice |
| Leftover | Words that no rule accounted for |
| Spike | A short trial to find out whether something is possible |
