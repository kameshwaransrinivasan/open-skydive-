# Deliverable 12: Final engineering recommendation

IDs are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md). **Nothing described here has been built.**

## 1. Recommendation

Build a small, rule-based Decision Core inside the present app, in front of the present orchestrator. Let it finish known requests by itself, and call Qwen3.5-2B only for explanation, analysis and open-ended desktop work.

- **One executor, two sources of steps.** Rules and Qwen both propose steps. The same consent, gate, ledger, Stop and result checks handle both.
- **No new packages, services or models.**
- **Safety fixes first**, then the fast route, then workflows.
- **Start with MS0 to MS2**, and review before going further.

## 2. Why

| Reason | Evidence |
|---|---|
| Simple commands use the model today without needing it | At least 2 calls for "Open Chrome", 3 for "increase volume" (E-M02) |
| The model is slow when cold, and often will be, since it unloads after 2 minutes idle | 10.5–15.3 s (E-R01, E-R02) |
| Rules cost almost nothing | P95 0.18 ms (E-M01) |
| The model is weakest at these exact tasks | 0 of 15 on channel and latest-video steps (E-R08) |
| Rules do better at identifying the type of instruction | 75% against 33–54% (E-R17) |
| RAM is short | 714 MB available with developer tools open (E-M06) |
| Most parts already exist | Splitting, parsing, gate, ledger, navigation, channel reading |

So this is a reliability improvement as much as a speed improvement.

## 3. What I found that you should know

1. **"Open Chrome" does not work on this laptop when Chrome is closed.** Chrome is installed but has no Start menu entry, which is the only place SPIDY looks (D-06). A run on 23 December shows the same failure. Adding a Chrome shortcut to the Start menu should fix it without code, because Windows builds the list from there. I have not tested that.
2. **Voice can open an app without control consent**, if microphone consent is on (D-01). Shown with a fake desktop and confirmed in the code, not in the running app.
3. **SPIDY can say "done" when nothing was done** (D-02), or "failed" when it worked (D-03).
4. **It can propose a video from the wrong channel to the model** (D-04), and nothing afterwards checks the channel.
5. **Project analysis is not possible today**, because no tool reads project files (D-17).
6. **No Phase 5 blueprint, Model Manager, RAG, Trading Engine or OpenJarvis integration was found in this repository.** The DC-01 to DC-06 definitions are therefore mine (Q-01).

Items 2 to 4 are worth fixing even if you do not approve the rest.

## 4. Alternatives rejected

| Alternative | Why not |
|---|---|
| Keep Qwen in charge and improve its prompt | Still slow when cold, still two calls for one action, still weak on these steps |
| Ask Qwen to choose the route | Uses the model to decide whether to use the model |
| A small extra model or embeddings for routing | Forbidden by the one-model rule; more RAM |
| An agent framework, or OpenJarvis as the core | Heavy Python dependencies, and routing between several models. SPIDY already has the parts needed |
| Rewrite the orchestrator | It holds tested Stop, takeover and safety behaviour (308 passing unit tests) |
| A separate fast executor beside it | Two ways to act means that one of them will miss a safety check |
| Chrome remote debugging or Playwright | Not available on the normal Chrome profile since version 136 (W-02) |
| Keep the model loaded all the time | Uses VRAM and RAM to speed up requests that should not need it |
| Fine-tune the model | The gaps are in routing and tools, not in the model's knowledge |

## 5. Risks that remain

| Risk | Level | What limits it |
|---|---|---|
| YouTube workflow is unproven, and the site can change | **High** | Spike first; direct checks; an honest failure message |
| A 2B model may give shallow project advice | **High** | Trial first; facts by code; checked citations; the owner decides |
| The orchestrator is a sensitive file to change | Medium | Shadow mode, off switch, existing tests |
| Tanglish spelling varies more than any list | Medium | Owner's held-out phrases; unknown words lead to a question or Qwen, not a guess |
| Speech recognition may write names wrongly | Medium | Close names lead to a question |
| The gate trusts screen labels | Medium | Existing limit; workflows touch only expected controls |
| Low-memory limits are not calibrated | Medium | BM-10 before relying on them |
| Open-ended desktop work stays unreliable | Medium | Not solved here. Fewer requests need it |
| Another program uses Ollama with other settings | Low | Setup rules for OpenJarvis; reload shows in the trace |

## 6. What this plan does not promise

- A speed for Chrome, websites or Windows itself.
- That provisional targets will hold. They are set again after the baseline.
- That every phrasing will be understood.
- That Qwen's explanations are correct.

## 7. Decisions needed

**To start:** approve MS0 to MS2, and say what to do with the uncommitted changes in the working tree.

**Before later milestones:** Q-01 to Q-08 in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md), section 7. Each has a default, so an unanswered question does not block MS0 to MS2.

Implementation has not started, and will not start without your approval.
