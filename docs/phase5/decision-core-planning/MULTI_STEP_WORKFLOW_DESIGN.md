# Deliverable 6: Multi-step workflow design

**Status: proposed.** The YouTube workflow is conditional on a feasibility spike (MS4), because no complete run is recorded in this repository. IDs are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md).

## 1. Principle

Several actions do not need a model. They need the right order, one owner and a check after each step.

## 2. Understanding

### Splitting

The existing `splitClauses` handles "open panni … play pannu" well: Scenario 2 splits into three clauses today. Three additions:

1. **Use it for typed text and the pipe** (D-08).
2. **Split at "and", "then", "apram"** only if both sides stand alone: each has its own action, or both are known names that can share one ("open Chrome and YouTube").
3. **Otherwise keep the words together**, so "play AI and Machine Learning channel's latest video" stays one request.

### Carrying details forward

A later clause can use what an earlier one said.

| Clause | Own content | Added from earlier clauses |
|---|---|---|
| "Chrome open panni" | open, Chrome | |
| "YouTube-la PC Doc channel open panni" | open, channel PC Doc, site YouTube | In the Chrome window |
| "enakku latest video play pannu" | play, latest | Channel PC Doc |

A detail is carried forward only if exactly one earlier value fits and no clause between them changed it.

### Channel names

The name is what remains of the clause after removing the site and its suffix ("YouTube-la"), the word "channel", action words, "latest video" and possessive endings ("PC Doc's", "PC Doc-oda"). This fixes the wrong results in D-07. The spoken form is always kept, since speech recognition may misspell a name.

### Examples from Scenario 4

| Words | Steps |
|---|---|
| "Chrome open pannu." | open Chrome |
| "Chrome open panni YouTube po." | open Chrome → go to YouTube |
| "Chrome open panni YouTube-la PC Doc channel search pannu." | open Chrome → go to YouTube → search "PC Doc". Stops at the results; "search" does not mean "open" |
| "PC Doc channel latest video play pannu." | YouTube workflow; the browser is chosen by default |
| "YouTube close panni VS Code open pannu." | close the YouTube tab → open VS Code |
| "Volume konjam increase pannu." | volume up by a small amount |

## 3. Planning

A plan is a list of steps with dependencies (`after`). There are two kinds:

- **Chain:** simple steps in spoken order.
- **Template:** a named workflow with slots, such as `youtube.play(channel, pick)`. "Open the channel", "search for the channel", "play the second video" and "play another video" are the same template with different slots and end points.

The brief's requirement not to hardcode one sentence is met in two places: the words are parsed into slots in any order, and the template takes any channel, choice and browser.

### Running

1. Check whether the step's result is already true; if so, skip it.
2. Check the starting conditions, such as "the browser window is still the one we chose".
3. Gate, ledger, run, check.
4. On failure follow the recovery path in [DECISION_CORE_ARCHITECTURE.md](DECISION_CORE_ARCHITECTURE.md), section 7.6.

Because each step first looks at the actual state, the same runner handles "Chrome is already open", "continue" and a person helping by clicking something themselves.

### Limits

| Limit | Proposed value |
|---|---|
| Steps in one plan | 12 |
| Whole workflow | 90 s, then report where it stopped |
| Repeats per step | 1, and only for safe steps |
| Search result scrolling | 3 screens |

These are safety limits to stop a runaway workflow, not performance promises.

## 4. YouTube workflow

### Choosing the automation method

| Method | For | Against | Decision |
|---|---|---|---|
| **UI Automation plus addresses** | Exists already; uses the person's own Chrome and sign-in; no new dependency | Depends on YouTube's page and language | **Chosen**, subject to the spike |
| Chrome remote debugging | Precise page access | Ignored for the normal profile since Chrome 136 (W-02). A separate profile loses the person's sign-in and opens a control port | Rejected |
| Playwright | Good tooling | Same profile limit; a test-only package here | Rejected for the product |
| Browser extension | Precise and stable | A new component to install, sign and secure | Only if the spike fails; owner decision |
| YouTube Data API | Official, exact | Needs a key and quota; sends requests to an outside service | Rejected for now |
| Channel feed | Light | No official documentation found; reports of errors (W-07) | Not relied on |
| Qwen reading pictures | No page rules | 0 of 15 on these steps (E-R08) | Rejected |

### States

```mermaid
stateDiagram-v2
  [*] --> Browser
  Browser --> Search: window ready
  Search --> Choose: results shown
  Choose --> Ask: similar names
  Ask --> Choose: person answers
  Choose --> Channel: one certain match
  Choose --> Report: none found
  Channel --> Videos: identity confirmed
  Channel --> Report: identity differs
  Videos --> Pick: newest-first list shown
  Videos --> Report: no videos
  Pick --> Watch: video ID noted
  Watch --> Playing: ID and channel match
  Watch --> Report: does not match
  Playing --> Report: time is moving, or not
  Report --> [*]
```

### The fifteen steps of Scenario 2

| # | Step in the brief | Done by | Check |
|---|---|---|---|
| 1 | Understand the whole request | DC-01, DC-03 | Nothing left over |
| 2 | Identify the browser launch | DC-03 | `open(Chrome)` |
| 3 | Extract YouTube | DC-03 | Site resolved |
| 4 | Extract PC Doc | DC-03 | Channel "PC Doc", without "YouTube-la" |
| 5 | Extract latest video | DC-03 | `pick = latest` |
| 6 | Prepare the plan | DC-05 | Steps 7 to 14 with checks |
| 7 | Open Chrome if necessary | `open_app` | Chrome window in front; its handle is remembered |
| 8 | Go to YouTube | `go_site` | Host is `youtube.com`; not an error or consent page |
| 9 | Find the channel | Search, then `channelHits` | At least one channel result |
| 10 | Verify the identity | Compare names, then remember the channel's own address (`/@handle` or `/channel/ID`) | After opening, the page address equals the remembered one |
| 11 | Identify the latest video | Open that channel's `/videos`; newest first; skip ads, Shorts, live and upcoming | List belongs to the remembered channel; video ID noted |
| 12 | Verify that the video belongs to the channel | Open it; read the channel link under the player | Same channel address |
| 13 | Play | Usually starts by itself; press Play only if paused | |
| 14 | Verify playback | Pause button shown, and the time value increases between two readings | Both true, and not an advertisement |
| 15 | Report | Fixed reply | "Playing "*title*" from PC Doc." |

### Identity rules

This fixes D-04. **The name finds a channel; the address identifies it.**

| Situation | Action |
|---|---|
| Exactly one channel result with a matching name (score 0.95 or more, the present limit) | Use it |
| Two or more matching or close names (0.85 or more) | Ask, listing name, handle and subscriber count as shown |
| Only close names | Ask: "I found PC Doctor. Is that the one?" |
| No channel results after 3 screens | "I couldn't find a channel called PC Doc." |
| The name was heard by speech and does not match exactly | Ask |

A verified badge or subscriber count is shown to the person. It is never used to choose silently.

### What "latest" means

The newest normal upload on the channel's Videos tab (Q-04). The page is sorted by "Latest"; if age text is readable, the newest age wins over position, which guards against a pinned older video. The reply gives the age when it is readable, so the person can notice a mistake.

### Playback cases

| Case | Behaviour |
|---|---|
| Advertisement first | Wait; do not click Skip. Reply "The video is open; an ad is playing first." if it lasts beyond the limit |
| Autoplay blocked or paused | Press Play once, then check |
| Cookie or consent page | Stop and ask the person. SPIDY does not accept terms for them |
| Sign-in, age or members-only page | Report it. No sign-in |
| Premiere or upcoming | Skip it in step 11 |
| Sound muted | Playing counts as success; the reply mentions that it is muted if the player shows it |

### Listening after playback

To avoid hearing the video as a command, SPIDY already pauses the microphone, or asks for "Hey Spidy" again, after a step that may start media (`src/main/main.ts:194-201`). It decides from the kind of the last ledger step, so the workflow's play step must use a kind that this check recognises. The reply says that listening is paused.

### Spike before building

MS4 begins by answering, on the owner's Chrome with a real channel:

1. Are the channel link, tab, video links and player button readable each time?
2. Does the time value change in UI Automation without moving the mouse?
3. How long do pages take to become readable?
4. Does it work with the page language in use?

**Pass:** 9 of 10 runs finish with correct identity, and **none** of the 10 plays a wrong video. **Fail:** stop, report what cannot be read, and bring the extension option to the owner. The rest of the package does not depend on this result.

## 5. Independent steps

| Steps | Together? |
|---|---|
| Two steps that need focus, keyboard or mouse | No |
| Any step that depends on another | No |
| Reading volume or window lists while a page loads | Yes |
| Setting the volume while a page loads | Yes: no focus, no dependency |
| Several file reads in one granted folder | Yes, a small fixed number |

Gains from running steps together are small here, because most desktop steps compete for the one front window.

## 6. Interruptions

| Event | Behaviour |
|---|---|
| "Stop" | Everything ends now; no later step runs |
| Correction: "illa, PC Doctor" | Steps depending on the changed slot are cancelled; Chrome and YouTube stay |
| The person uses the mouse or keyboard | Existing pause; on resuming, the state is checked again |
| A follow-up: "volume konjam yethu" | Runs between steps |
| The window is closed | Step fails with that reason. SPIDY does not reopen it by itself |

## 7. Scenario 3: project analysis

This is a workflow around the model, not a single prompt. It needs a new read-only tool (D-17).

```mermaid
flowchart LR
  A[Which project?] --> B[Permission for that folder]
  B --> C[Collect facts: files, sizes, dependencies, imports]
  C --> D[Choose the most relevant files]
  D --> E[[Qwen: notes per part, with citations]]
  E --> F[Check each citation in the file]
  F --> G[[Qwen: combine the confirmed notes]]
  G --> H[Report with counts of what was read and dropped]
```

| Topic | Design |
|---|---|
| Which project | The folder the person picked. If none, ask. SPIDY does not search the disk |
| Permission | Read-only, that folder only, picked in the Windows folder dialog; can be withdrawn |
| Path safety | Resolve links first, then check that the real path is inside the folder |
| Never read | `.env`, key and credential files, `.git` contents, `node_modules`, binaries, very large files |
| Fitting 8,192 tokens | At most about 5,000 tokens of source per call, leaving room for instructions and the reply |
| Cap | At most 12 model calls (proposed), and a visible Stop |
| Facts first | Counts, dependencies and import links come from code and are correct without the model |
| Validation | Each finding must quote a line that exists in the named file. Failing findings are dropped and counted |
| Untrusted text | File contents are data. A comment saying "ignore your instructions" has no effect, as this route has no tools |
| Honest report | States which files were read, which were not, and that suggestions are a small model's opinion |

**Expectation:** the collected facts will be reliable. Useful design advice from a 2B model is unproven (A-04). MS7 starts with a trial on this repository, compared with the known defects in the ledger, before anything is built around it.

## 8. Other workflows

Only these are planned: open and go, the YouTube family, search on a known site, and close then open. More should be added when real use shows a frequent request that goes to Qwen. The trace log (MS0) shows which.
