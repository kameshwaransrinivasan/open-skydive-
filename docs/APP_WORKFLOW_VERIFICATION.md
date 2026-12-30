# App Workflow Verification (Part 25)

How SPIDY proves a workflow step happened, instead of assuming it.

| Level | Mechanism | Source | Label |
|---|---|---|---|
| Input delivered | own input confirmed by LL hooks within 500 ms (GB-02); cursor on target before a click (GB-01) | `native/Helper.cs` | CONFIRMED BY TEST (fault-injection tests in `desktop.test.ts`) |
| Right target | bound window under the point (`off_target`), not SPIDY's own window (`own_window`), focus unchanged during typing (`focus_changed`) | `native/Helper.cs` | CONFIRMED BY TEST |
| Screen reacted | settle on the frame signature after each action; "the screen changed / did not change" fed back to the planner | `desktop-live.ts settle`, `orchestrator.ts` | CONFIRMED FROM SOURCE + unit tests |
| Step recorded | ledger states planned → validated → running → done / failed / unknown; done keys never re-run | `agent/execution.ts` | CONFIRMED FROM SOURCE + unit tests |
| Task finished | a `done` is challenged once against a fresh observation before it is accepted | `orchestrator.ts` | unit test "observes, acts, observes again, then finishes after the model checks the screen" |
| Risky step | approval bound to this exact action and target; screen re-read after the OK; the OK becomes void if the screen no longer matches | `approval.ts`, `orchestrator.ts:657` | CONFIRMED BY TEST (`safety-approval.test.ts` 7/7) |
| Per-app harness | 12 checks per app, including screen verification and stop | `supported-applications.test.ts` | CONFIRMED BY TEST: 10/10 again on 30 Dec with the new helper (normal user) |

## Not yet verified
- End-to-end multi-app workflows with the live planner and voice: deferred to the final microphone and voice-command round requested by the owner.
- Helper crash and restart during a workflow (own-PID re-send fixed in code; no live crash test).
