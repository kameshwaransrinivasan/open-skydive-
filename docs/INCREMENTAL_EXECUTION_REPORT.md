# Incremental execution report (Phase 1)

28 December 2026. Branch `qwen35-migration`. This follows `REALTIME_VOICE_ARCHITECTURE.md` and `TASK_CONTEXT_DESIGN.md`.

## What now runs end to end
```
SpidyStt (Parakeet Kili INT8 sidecar, chunked rolling window)
  → VoiceSession.handle()           src/main/voice/session.ts (new)
      stop check on every partial → SegmentTracker → classify (rules) → TaskContext.add
      → held until final if the person's words carry a risk
      → early start (earlyAction: known app or named site only) → Orchestrator.early()
      → Orchestrator.instruct() / update('append' | 'correct')
  → Orchestrator turn: the prompt gets TaskContext.promptBlock() (segments, corrections, ledger, app)
  → Ledger: every step has an id, a state and a dedup key; every way out of a step leaves it final
```
- Typed words from the panel and the SPIDY link take the same path from "classify" on, so a typed "YouTube vendam" is a correction too.
- Panel: a new mic button turns voice on and off. The live text shows committed words, then the tentative tail dimmed, with the normalized text in the tooltip.
- The microphone is open only while voice is on. Mute sends silence to the sidecar. Quitting closes the sidecar.

## Changed in this phase
| Area | Change |
|---|---|
| `orchestrator.ts` | Finished the refactor: Agent 3's `go "url"` and `pointer`, `clear <what>`, and the task context block in the turn prompt. |
| `orchestrator.ts` | The ledger record of a planned step is now always finished. It ends `done` or `failed` as reported, `cancelled` when a correction took it back, and `unknown` when it was interrupted after it was sent. Before this, records of planned steps stayed `running`. |
| `orchestrator.ts` | Open dedup counts an open as already done when its app is in front. While the app is still starting (no window yet, under 15 s, nothing done since), it also counts. After other work, opening it again is allowed as a switch back. |
| `voice/session.ts` (new) | The wiring above. Clauses are dispatched one at a time, in the order heard. Dispatch waits only until the task is running, not until it ends, so later clauses join it. |
| `voice/session.ts` | A clause that is only a hum or noise ("ம்.", "hmm") is dropped. |
| `spidy/language.ts` | "ஏய் / ey" is accepted before "Spidy" when the wake phrase is stripped, because the engine writes "Hey" that way. This only cleans the text; wake-word detection is unchanged. |
| `main.ts`, `shared/api.ts`, `panel.tsx`, `ui.css` | `listen(on)` API, the live transcript, the mic button, `prepare()` (consent and focus) before a new task. |

## Deliberate deviation from the architecture
Qwen's clause rewrite (`intent.ts rewrite`) is not in the live path. With one model and `NUM_PARALLEL=1`, a rewrite call queues in front of the plan and delays it. The planner already gets the person's raw and normalized words in the task block. The rewrite stays available and measured, and can be turned on later if live tests show the plan needs it.

## Evidence
### Unit tests: 177 of 177 pass (`npm test`)
`tests/unit/voice-session.test.ts` is new and has 9 tests:
- The session becomes the orchestrator's context, with the ledger as its actions.
- Stop inside a partial stops before any clause of it is acted on.
- Step by step: Chrome starts early and starts the task. YouTube starts early and joins as a follow-up. The final repeats both clauses and nothing is done twice.
- A correction cancels only the segment it negates, and its replacement starts early.
- Words with a risk in a partial wait for the final and never start early.
- Early start can be turned off.
- Typed corrections work the same way as spoken ones.
- "pudhu task" ends the running task first.
- A hum never starts a task.

Two existing tests were changed on purpose:
- `orchestrator.test.ts`: a repeated `open "Calculator"` now runs once and is reported "already done (a1)" (rule 4, no duplicates). Before, it ran twice.
- `privacy.test.ts`: the "no speech-to-text code" rule came from the superseded 27 Dec directive. It now checks that the only speech-to-text is the existing Parakeet sidecar, that no other engine (Whisper, Vosk, DeepFilterNet, cloud STT) appears, and that no audio or frames are written. The cloud-host pattern `inference.` was narrowed to host names: it matched the words "rolling-window inference." in the sidecar's docstring.

### Real engine, recorded audio (`tests/integration/stt-replay.test.ts`): 7 of 7 pass
These runs used the owner's recordings at real-time pace through the live path. The microphone was not opened.
- Engine load: 14.8 s, 981 MB RSS, mode `chunked-rolling-window`.

| Recording | Audio | First partial | First commit | Step mean / max | Final decode |
|---|---|---|---|---|---|
| 163854 Tanglish | 3.65 s | 922 ms | 3032 ms | 266 / 379 ms | 429 ms |
| 163912 Tanglish | 3.75 s | 796 ms | 2859 ms | 273 / 366 ms | 401 ms |
| 164007 Tanglish, long | 8.7 s | 735 ms | 3844 ms | 444 / 731 ms | 729 ms |
| 211159 English, wake phrase | 2.3 s, 2.1 s | 766 ms | none (short) | 211 / 253 ms | 260 ms |
| 202905 Tamil | 2.2 s | 766 ms | none (short) | 231 / 283 ms | 260 ms |

- **Real STT → VoiceSession** (new test): each recording became exactly one task, with no false stop and no duplicate. Example: `instruct என் mail-அ check பண்ணி | append எனக்கு இன்னைக்கு update குடு.`
- **Bugs found by this test and fixed:**
  - A 1 s noise burst came out as "ம்." and started a task. Hums are now dropped.
  - "ஏய், ஸ்பைடி" kept the wake phrase in the instruction. It is now stripped.
- **Replay test claim corrected.** The test said "final = full decode" but compared the finals with a decode of the whole *untrimmed* file. The live final is a full decode (`mode: "full"`) of the *VAD-trimmed* utterance. The test now checks that, and logs the untrimmed comparison only as a sanity bound.
  - The untrimmed comparison measured 0.0–0.54 CER.
  - The differences are mostly the script chosen ("spidey" vs "ஸ்பைடி"), plus one whole Tamil phrase in 202905.
  - There are no human reference transcripts for these recordings, so neither version can be called more accurate.

## Not done, or needs the owner
- **Live microphone tests.** These cover speaking step by step, corrections while acting, and stop latency by voice. They need the person at the computer and are listed in `archive/REALTIME_VOICE_TEST_REPORT.md`.
- **Wake word.** No separate engine is on this computer; since 28 Dec the wake phrase is spotted in STT transcripts. Text-to-Speech is intentionally excluded.
- **Desktop integration suites** (`npm run test:desktop`). They move the real mouse and were not run in this session.
- **Clause splitting.** It splits "mail-அ check பண்ணி, ... update குடு" at the continuing verb into a task plus a follow-up. Both go to the same task, so the plan sees both, but the first plan may start before the second clause arrives.
