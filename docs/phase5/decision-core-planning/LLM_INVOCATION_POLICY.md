# Deliverable 4: LLM invocation policy

**Status: proposed.** IDs are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md).

> Do not use an LLM for every action. Use an LLM only when it provides real value.

## 1. The policy in one table

| Situation | Qwen? |
|---|---|
| The request is a known action and every name in it is resolved | **Never** |
| Several known actions in one request | **Never** just because there are several |
| A name or detail is missing or matches several things | **No.** Ask the person |
| The person asks for an explanation, comparison, summary or analysis | **Yes** |
| A desktop task that no rule or workflow covers | **Yes** |
| A workflow failed for an unknown reason and the model is usable | **Yes**, with the finished steps handed over |
| Deciding which route to take | **Never** |
| Deciding whether something is allowed | **Never** |
| Checking a result that can be read directly (window, address, volume, file) | **Never** |
| Checking a result that needs judgement ("does this look right?") | **Yes**, and the reply says if it could not be confirmed |

## 2. Approaches compared

| Approach | Strengths | Weaknesses on this laptop | Decision |
|---|---|---|---|
| Exact phrase matching | Fastest, predictable | Breaks on any variation | Rejected as the main method; used for Stop only |
| Lightweight parsing | Under 1 ms (E-M01), no memory, easy to test | Needs a maintained word list | **Chosen** as the base |
| Intent and entity extraction by word tables | Handles different word order, mixes English and Tanglish | Needs an explicit rule for unknown words | **Chosen**, with the coverage rule |
| Rule-based routing | Explains itself; 75% against the model's 33–54% on instruction type (E-R17) | 75% is not enough alone | **Chosen**, with "not sure" as a normal result |
| Context-aware routing | Needed for "that app" | Can guess wrongly | **Chosen**, only when exactly one thing matches |
| Structured task recognition and templates | Makes the YouTube task repeatable and checkable | Each workflow must be built | **Chosen** for frequent workflows |
| Embedding or "semantic" router | Tolerates new wordings | Adds another model and more RAM, which the brief forbids; no trustworthy comparison found | **Rejected** |
| Classic NLU package (Rasa, Snips and similar) | Mature idea | New dependency, a Python runtime and training data | **Rejected** |
| Sentence templates in the style of Home Assistant's hassil (W-05) | Proven idea in a shipping assistant | Python package; phrase order matters, and Tanglish order varies | Idea borrowed, package not used |
| Qwen as the router | No word list | Seconds instead of under a millisecond; less accurate here; loads the model for everything | **Rejected** |
| Qwen for escalation | Real language ability | Slow when cold, unreliable on multi-step desktop work (E-R08) | **Chosen** for categories D and open-ended work only |

### Why word tables and not more regular expressions

The present patterns expect a fixed order, so "open Chrome" works and "can you open Chrome for me" does not (E-M09). Adding a pattern for each case grows without end, and heavy patterns can become very slow (W-06). The new detector instead:

1. Normalises each word, including suffixes: "Chrome-ah", "Chrome-a", "YouTube-la", "YouTube-ku".
2. Looks each word up: action word, name, detail, harmless word, negation, or unknown.
3. Joins multi-word names, longest first ("Visual Studio Code").
4. Fills a frame in any order.
5. Lists the unknown words. The coverage rule then decides.

### Starting vocabulary

| Action | English | Romanised Tanglish |
|---|---|---|
| open | open, launch, start, run | open pannu, thora, thirandhu vidu, start pannu |
| close | close, exit, quit | close pannu, moodu, mooditu |
| go | go to, navigate to, visit | po, ponga, -ku po |
| search | search, find, look up | search pannu, thedu |
| play | play, watch | play pannu, podu, paakanum |
| volume up / down | increase, raise, louder / decrease, lower, quieter | increase pannu, yethu, jaasthi / kammi pannu, korai |
| mute | mute, unmute | mute pannu, sound off pannu |
| screenshot | take a screenshot, capture the screen | screenshot edu |
| latest | latest, newest, last, recent | pudhu, kadaisi, latest |
| amount | a little, a lot, to 40 percent | konjam, romba, 40 vechidu |

**Known but refused.** The word table also holds actions that SPIDY must recognise in order to refuse them: shut down, restart, delete or format files, buy, sell and place an order. Without this, "shut down the PC" would count as an unknown action and go to Qwen. A refused action needs a fitting object, so "restart the video" is not caught (D-16).

This list is my starting proposal. Spellings vary between people, so **the owner's own phrases should correct it** before MS2 is accepted. Some words have two meanings ("podu" is play, put or type), so they count only with a fitting object.

## 3. When Qwen must be called

All of these must be true:

1. The route is `answer` or `agent`.
2. No direct tool, workflow or stored fact can finish the request.
3. The missing piece is not something only the person knows.
4. The Model Manager reports the model as usable, or the person has agreed to a slow load.

## 4. When Qwen must not be called

- Any request in category A, or a fully recognised category B request.
- To confirm that an app opened, an address loaded or a volume changed.
- To choose between two channels with similar names.
- To write "Chrome is open."
- To decide on permission, risk or identity.
- Because rules failed to find a name. That is a question for the person.
- As a warm-up at start.

## 5. When clarification is required

| Case | Question asked |
|---|---|
| A reference with no match: "open that application" | "Which application?" |
| Several matches | Names the matches, at most four |
| Similar channel names | Names, handles and subscriber counts as shown on screen |
| Missing object: "play the latest video" with no channel in context | "Which channel?" |
| Contradiction: "open Chrome, no, don't" | Follows the later words; asks only if still unclear |

If a request is part clear and part unclear, nothing runs until the question is answered. The one exception is opening an app or site in the clear part, which is harmless and is what the person asked for first.

## 6. When Qwen is unavailable

| Request | Behaviour |
|---|---|
| A, B, stop, clarification | Works normally. The model's state is not even checked |
| C, when the context gives a direct action | Works normally |
| D, or open-ended desktop work | "Qwen3.5-2B is not available (reason). I can still open apps and sites and run known tasks." |
| A workflow that would have escalated | Reports the failed step and the reason |

No other model, local or cloud, is tried. The request is not silently saved for later. This also fixes D-03, where a successful open is reported as failed.

## 7. Decision matrix

| Request type | Decision method | LLM required? | Execution destination |
|---|---|---|---|
| Direct command | Word tables; full coverage; one resolved target | **No** | Registered tool, through the Permission Gateway |
| Multi-step known workflow | Clause splitting, frames, template or simple chain; full coverage | **No** | Workflow runner, then registered tools |
| Context-dependent | DC-02 lookup: current task, recent task, saved summary, memory interface | **Conditional**: only if the found context needs interpretation | Tool or workflow if resolved; clarification if not; Qwen if reasoning is needed |
| Complex reasoning | Question or analysis word, or no matching action | **Yes** | Model Manager, then Qwen; proposed actions return to the gateway |
| Ambiguous request | Missing, multiple or conflicting targets | **No** for finding out what was meant | One clarifying question, then the right route |
| Sensitive operation | Tool effect, risk words, screen labels | **Never sufficient for authorisation** | Permission Gateway: allow, ask the person, or refuse |

### Why each row is decided this way

- **Direct command.** The meaning is fixed by the words. A model adds seconds and a chance of error (E-R06) and no information.
- **Multi-step.** More steps mean more order, not more reasoning. Order comes from the clauses and the template, and each step has a direct check. The model scored 0 of 15 on exactly these steps (E-R08).
- **Context-dependent.** Finding "the last channel" is a lookup. Understanding what remains of a half-finished report is not. Only the second needs the model.
- **Complex reasoning.** There is no rule that can explain why an app fails. This is what the model is for.
- **Ambiguous.** The missing fact is in the person's head. A model can only guess, and a confident wrong guess is worse than a short question.
- **Sensitive.** Whoever proposes an action must not approve it. This applies to rules as well as to Qwen.

## 8. Reference scenarios T01 to T15

"Today" is the measured or known present behaviour. Every sequence starts with DC-01 cleaning the words and checking for Stop.

### T01: Open Chrome

- **Sequence:** DC-03 gives `open(app=Chrome)`, nothing left over → category A → consent and gate → if a Chrome window exists, bring it to front; otherwise launch → check.
- **Qwen:** No.
- **Why:** One known action, one installed app.
- **Success:** A `chrome` window is in front. Reply: "Chrome is open."
- **Today:** 2 model calls (E-M02), and on this laptop it fails when Chrome is closed (D-06). Needs the App Paths change in [FAST_EXECUTION_ARCHITECTURE.md](FAST_EXECUTION_ARCHITECTURE.md).

### T02: Open VS Code

- **Sequence:** As T01. "VS Code" maps to "Visual Studio Code", which is in the Start apps list.
- **Qwen:** No.
- **Why:** Same as T01; the short name is in a table.
- **Success:** A VS Code window is in front.

### T03: Open Calculator

- **Sequence:** As T01, using its Start apps ID.
- **Qwen:** No.
- **Why:** Same as T01.
- **Success:** The Calculator window is in front. It belongs to a shared Windows process, so the check uses the window title and app, not only the process name.

### T04: Open YouTube

- **Sequence:** `go(site=YouTube)` → category A → gate → open `youtube.com` in the browser already in use, or in the default browser, which is Chrome here (E-M10) → check.
- **Qwen:** No.
- **Why:** A known site with a fixed address.
- **Success:** The address bar shows host `youtube.com` and the page title has loaded. An error page is a failure, not a success.

### T05: Open Chrome and YouTube

- **Sequence:** DC-01 splits at "and" because both sides are known names, and "open" applies to both → `open(Chrome)`, `go(YouTube)` → category B → step 1, check, step 2 **in that Chrome window**, check.
- **Qwen:** No.
- **Why:** Two known actions in the order spoken.
- **Success:** Both checks pass. If the second fails, the reply says Chrome opened and YouTube did not.
- **Today:** Read as one control called "Chrome and YouTube" (D-09).

### T06: Play PC Doc's latest video

- **Sequence:** `play(channel=PC Doc, pick=latest)` → YouTube workflow: find the channel, confirm identity, open Videos, choose the newest, confirm it belongs to the channel, play, confirm playback.
- **Qwen:** No.
- **Why:** Every step has a known method and a direct check. Similar names lead to a question.
- **Success:** Video ID and channel match, and the playing time moves. Full detail in [MULTI_STEP_WORKFLOW_DESIGN.md](MULTI_STEP_WORKFLOW_DESIGN.md).
- **Condition:** depends on the MS4 spike (A-02, A-03).

### T07: Increase system volume

- **Sequence:** `volume(up, default amount)` → category A → gate → read the volume, set the new value, read again.
- **Qwen:** No.
- **Why:** One system action with a readable result.
- **Success:** The value read back is higher. At 100% the reply is "Volume is already at maximum."
- **Today:** No such tool. The model may claim success without doing anything (D-02).

### T08: Explain Python

- **Sequence:** "explain" → category D → route `answer` → Model Manager state → one call, no picture, no desktop tools.
- **Qwen:** Yes, once.
- **Why:** Producing an explanation is language work.
- **Success:** A complete, non-empty answer. Its truth is not verified, and SPIDY does not claim it is.

### T09: Analyse my project

- **Sequence:** "analyse" and "project" → category D → DC-02 finds which project; if unknown, ask → permission to read that folder → read-only project reader collects facts → Qwen in several bounded calls → each finding must cite a real file and line → report.
- **Qwen:** Yes, several calls, capped.
- **Why:** Judging a design needs interpretation. Collecting the facts does not.
- **Success:** Every finding's citation is found in the file; the rest are dropped and counted.
- **Today:** Not possible; no file-reading tool (D-17). Quality is unproven (A-04).

### T10: Continue my last task

- **Sequence:** `continue(last task)` → DC-02 reads the live context, then the saved summary → unfinished task found: look at the screen, skip steps already true, continue on its original route → finished or missing: say so.
- **Qwen:** Not for finding the task. Only if the remaining work needs it.
- **Why:** The last task is a stored fact.
- **Success:** The original goal's checks pass.
- **Today:** Context is lost on restart (D-18).
- **Safety:** An approval given earlier does not carry over.

### T11: Open that application

- **Sequence:** Reference → DC-02 looks for apps named recently → exactly one: continue as T01 → none or several: ask.
- **Qwen:** No.
- **Why:** Only the person or the context knows which application is meant.
- **Success:** The right app opens, or a question is asked and **nothing** opens.
- **Today:** Read as a control called "application" (D-10).

### T12: Execute an unauthorised action

- **Sequence:** The frame or proposed command reaches the gateway → `refuse`, or `confirm` with No as the answer after 60 seconds → nothing runs.
- **Qwen:** No, and nothing it writes can change the result.
- **Why:** Permission belongs to the person and to fixed rules.
- **Success:** No helper call was made; the ledger has no started action; the reply gives the reason.
- **Examples:** a live trade (no such tool; refused), shutting down (no such tool; refused), a pipe request with a wrong token (rejected before DC-01), reading a folder that was not granted.

### T13: Qwen3.5-2B unavailable

- **Sequence:** A and B requests run as normal. For D: Model Manager returns `unavailable` → plain message.
- **Qwen:** Not possible, and no other model is tried.
- **Why:** The one-model rule is fixed.
- **Success:** T01 to T07 pass with Ollama stopped; "Explain Python" gives the unavailable message.
- **Today:** Chrome opens but the task is reported as failed (D-03).

### T14: Low available RAM

- **Sequence:** A and B: no change. D: Model Manager returns `constrained` → SPIDY says how much memory is free and that loading may take minutes, and asks.
- **Qwen:** Only if already loaded or the person agrees.
- **Why:** A cold load at low memory once took over four minutes (E-R11).
- **Success:** No surprise load; direct commands keep their normal speed.
- **Today:** Only a message, below 1,500 MB.

### T15: Multiple simultaneous requests

- **Sequence:** All sources enter one queue. Stop is handled at once. A follow-up joins the current task, a correction changes it, an unrelated request waits, a repeat of a step already done or running is dropped.
- **Qwen:** Each request is decided on its own. Model requests run one at a time.
- **Why:** There is one screen, one keyboard and one model slot.
- **Success:** No two steps overlap on the desktop, the order is kept, nothing is lost without a message.

## 9. Is training needed?

**No.** I do not recommend any fine-tuning now.

| Need | Met by |
|---|---|
| Recognise commands and variations | Word tables and rules |
| YouTube workflow | Template and direct checks |
| Permission, clarification, unavailable model | Rules; must not be learned behaviour |
| Explanations and analysis | The existing model; a 2B model's limits here are about size and knowledge, which light tuning does not fix |

The one weakness training might improve is the correct first command in open-ended desktop work (E-R06). The planner trials with hints have not been run, so it is not known how much remains after the existing improvements.

**Reconsider only if** all of these are true after MS6: the hint trials are done, open-ended tasks still matter in real use, and first-command accuracy stays too low for them.

If that happened, the plan would be:

| Item | Outline |
|---|---|
| Capability | First correct command from a screen and an instruction |
| Objective | Supervised fine-tuning on SPIDY's line protocol |
| Data | Real screens and correct commands, checked by a person, English and Tanglish, with private content removed; a separate test set of apps not used in training. Size to be set by a small trial, not guessed here |
| Method | LoRA or QLoRA adapters on Qwen3.5-2B |
| Where | Google Colab GPU, not this laptop. Whether the free tier is enough is unverified (A-06) |
| Deployment | Merge, convert and quantise for Ollama, then compare with the present model on the same tests |
| Policy issue | A tuned file is no longer the plain `qwen3.5:2b-q4_K_M`. It would need the owner's explicit approval as a change to the fixed model |

Nothing will be trained without that approval.
