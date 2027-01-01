# Final voice and STT report (Phase 4): 28 December 2026

Scope: the owner's spec "Ultimate Final Gap Closure", Phase 4 (sections 4.1–4.4). Branch `spidy-final-gap-closure`, uncommitted.

**Engine:** Parakeet Tamil Kili INT8 ONNX in the owner's `C:\SPIDY-STT`. It was read only, never modified and never fine-tuned (STT repository commit `2f615c9`).

**Not added:** no other STT engine, no Faster-Whisper and no TTS.

## 1. What was found

| Item | Before | Status |
|---|---|---|
| Wake phrases | `language.ts startsWithWake` accepts only "Spidy" and "Hey Spidy" (the engine's measured spellings, Latin and Tamil script, and a leading hum). "Dey/dei/டேய் Spidy" is refused in text. **But on the owner's real "Dey Spidy" recording a session opened anyway** (section 4). | **Bug found and fixed** (section 4) |
| Separate wake-engine fallback | `main.ts wakeSync()` started `SpidyWakeWord`, a second engine at `C:\SPIDY-WakeWord` running `sidecars/spidy_wakeword_host.py`, whenever the Parakeet Python environment was missing | **Removed** (section 2) |
| Voice unavailable | The only message was "The speech engine was not found in …" on a mic press. Wake mode silently fell back to the other engine. | **Fixed:** the reason is shown and the rest of SPIDY keeps working |
| Model-file integrity | The sidecar only refused an `encoder_int8.onnx.data` under 100 MB (an LFS pointer) | **Added:** exact sizes before every start, SHA-256 of all five files once per app session |
| Microphone disconnect | The sidecar's feed loop waited forever if WASAPI stopped delivering blocks | **Added:** a watchdog that reports it and closes the stream |
| Incremental speech (rolling window, partials, stable-prefix commits, revisions, finals, normalizer, duplicate prevention, task context) | Implemented in `voice/session.ts`, `voice/intent.ts` and `agent/task-context.ts`, with unit tests and recorded-audio replays | Correct. Two more tests added (section 3). |

## 2. Changes

| File | Change |
|---|---|
| `src/main/spidy/voice.ts` | Removed the `SpidyWakeWord` class, `WakeState`, `WakeEvent`, `SpidyPaths` and `venvPython`. Only `SpidyStt` (Parakeet) remains. |
| `sidecars/spidy_wakeword_host.py` | Deleted, because it was the host of the removed engine. `C:\SPIDY-WakeWord` itself was not touched. |
| `src/main/spidy/language.ts`, `src/main/voice/session.ts` | New `wakeDecision()` / `continuesStatement()`: the false-wake rule of section 4b, and a new session close reason `mention`. New `wakeNeedsFinal()`. The wake form "ஏய் Spidy", which an early partial can show for "டேய் Spidy", opens the session only from the utterance's final transcript; its partials and commits are buffered meanwhile. "Spidy", "Hey Spidy", "hay", "ஹே" and "ஹேய்" still open from a partial. |
| `src/main/spidy/engine-check.ts` (new) | `quickCheck(root, sidecars)` checks the folder, Kili's Python, SPIDY's sidecar script, the Kili inference code, the SPIDY Tanglish Normalizer, and the five model files at their exact sizes (it names a likely LFS pointer). `fullCheck()` adds SHA-256 against reference hashes measured on this computer and caches the result per path, size and mtime. Both only read. |
| `src/main/main.ts` | **Wake word:** wake mode runs only on Parakeet transcripts. The `wake` panel state now comes from that engine: `LISTENING`, `WAKE_DETECTED` (session open), `PAUSED` (muted), `UNAVAILABLE` or `OFF`.<br>**Voice unavailable:** the new `voiceUnavailable` panel state says "Voice is unavailable: <reason>." It is set when the quick check fails, the full hash check fails (voice is then stopped), the model fails to load, or the sidecar crashes past its 3 restarts (a fatal error). The next mic press checks again and retries, which is the recovery after an STT failure.<br>**Muted:** a mic press while muted says so and doesn't start. Muted events were already dropped before the voice session.<br>**Status:** `voiceStatus` reports `available` and `problem`. |
| `src/shared/types.ts`, `api.ts`, `store.ts` | `spidy.wakeRoot` is gone from the settings type and defaults, and `migrate()` drops it from saved settings. Added `PanelState.voiceUnavailable`. |
| `src/ui/panel.tsx` | When voice is unavailable, the mic button's tooltip gives the reason. |
| `src/ui/settings.tsx` | Settings › Voice shows the reason as an alert. The wake-word text no longer mentions a keyword spotter. |
| `sidecars/spidy_stt_service.py` | `mic_feed` watchdog: no 50 ms block for `MIC_SILENT_S` (3 s) while listening produces the error "The microphone stopped sending audio (<device>); it may have been unplugged or turned off." and the stream is closed in another thread. Muted capture still delivers blocks, so muting doesn't trip it. |
| `tests/integration/wake-dey.test.ts` (new) | Replays both owner "Dey Spidy" recordings through real Parakeet in wake mode and the real voice session, and asserts that no session opens and nothing is dispatched |
| `tests/integration/wake-accuracy.test.ts` | The spotter now calls the app's own `wakeDecision`, so `sessionOpened === detected` compares like with like. Rows record `withdrawn`, and the summary adds `falseWakeKept` and `positivesWithdrawn`. An opt-in `SPIDY_WAKE_EVENTS=<file>` dumps the transcript events (text and timing only, no audio) for offline analysis. |
| `tests/integration/qwen-agent.test.ts` | Removed test E, which scored a recording with the removed engine. |
| `scripts/qa/owner-live.mjs` | New steps `wake-phrases` and `mic-sentence`. A new `--phase6` option runs Phase 6.2 in the spec's order (section 5). |

## 3. Tests

| Suite | Command | Result |
|---|---|---|
| Engine check (new) | `npx vitest run tests/unit/engine-check.test.ts` | 6/6 (7/7 with `SPIDY_STT_HASH=1`). Missing parts are named one by one, an LFS-sized file is caught, a wrong hash names the file, and quick failures skip hashing. |
| Engine check on the real workspace | `SPIDY_STT_HASH=1 npx vitest run tests/unit/engine-check.test.ts` | 7/7. The owner's `C:\SPIDY-STT` passes the quick check and the full SHA-256 check. |
| Wake phrases | `tests/unit/intent.test.ts` | 11/11, including new `wakeNeedsFinal` and `wakeDecision` tests (mentions, calls, name alone, "can you", suffixes) | New near-miss test: "Dey Spidy" in 7 spellings (Latin, Tamil script, with commas), "Hey Spider", "Speedy", "okay/hello/yo Spidy", the name mid-sentence, "Spidyman" and "spidy123" don't wake. Approved phrases with case, punctuation, quotes, a filler or "hay" do wake. |
| Voice session | `tests/unit/voice-session.test.ts` | 33/33. New tests: the event order of the false-wake recordings opens nothing; "Spidey." + "should understand…" is withdrawn with nothing run; "Spidy." + pause + an instruction still runs; the real event order of the Dey recording opens nothing; a real "ஏய் Spidy" waits for its final and then wakes once; tentative partial words never execute, a revised final wins and runs once, and a sensitive clause in a committed prefix waits for the final. The 4.3 sequence (Chrome → YouTube → AI with Thiru → last video → vera video → Stop) is the existing "mandatory scenario" test: one task, nothing done twice, Stop cancels the running and queued clauses. |
| Recorded audio, real Parakeet | `npx vitest run tests/integration/stt-replay.test.ts` | **12/12**, run three times with the modified sidecar, the last time after the false-wake rule: engine load 12.0 s; 5 recordings (Tanglish, long Tanglish, English with wake phrase, Tamil); wake-mode replays; wake → command handoff; cancel; real STT events into one task with no duplicates and no false stop |
| Recorded wake accuracy | `npx vitest run tests/integration/wake-accuracy.test.ts` | 1/1 passed, before and after each fix (sections 4 and 4b) |
| "Dey Spidy" recordings | `npx vitest run tests/integration/wake-dey.test.ts` | Before the fix: 1 failed, 1 passed. After: **2/2** passed, again after the false-wake rule. |
| Unit tests, whole suite | `npx vitest run tests/unit` | **30 files, 472 passed, 1 skipped, 0 failed** (last run, after the false-wake rule). An earlier run that day had 1 failure, in `decide.test.ts`, during AGENT S's work in progress. |
| Typecheck | `npx tsc -p . --noEmit` | **0 errors** (last run) |

## 4. Recorded wake accuracy, and the "Dey Spidy" bug

The recordings are the owner's 90, in `C:\SPIDY-STT\dataset\audio\live_tests`, read only. They were run through real Parakeet in wake mode with the real voice session: `npx vitest run tests/integration/wake-accuracy.test.ts`, about 6 min per run on this laptop.

**What the first run showed.** The run on today's code before the fix found that the owner's recording **`SPIDY_LIVE_20261210_201719` ("Dey Spidy", labelled `dey`) opened a voice session.** `tests/integration/wake-dey.test.ts` printed why:

| Event | Transcript | Wake? |
|---|---|---|
| partial, 1.9 s | `ஏய், spidey இன்னைக்கு.` | yes: "ஏய்" is an approved spelling of "Hey" |
| commit | `ஏய்,` | no |
| final | `டேய், ஸ்பைடி, இன்னைக்கு நான் college project-ல …` | no: "டேய்" = Dey |

Early on, the engine drops the ட of டேய். The session opened on that unstable partial, and the final never got to decide. This broke both 4.1 ("Dey Spidy must not activate") and 4.3 ("unstable partials must never execute").

**The fix.** Only "ஏய் + Spidy" waits for the final transcript. It is the one approved form that a mis-heard Dey can produce. Every other approved form still opens from a partial. I did not remove "ஏய்" from the approved spellings, because it is a measured spelling of the owner's real "Hey Spidy".

**Live set, before and after.** Both runs are on today's code and differ only by the fix. "Before" = `agentV-wake.log`; "after" = `agentV-wake-after.json`, both in the team scratchpad.

| Metric | Before the fix | After the fix |
|---|---|---|
| "Dey Spidy" recordings that opened a session | **1/2** | **0/2** |
| Confirmed wake recordings missed | 4/27 (14.8%) | 4/27 (14.8%) |
| Missed, with inferred labels | 9/34 (26.5%) | 9/34 (26.5%) |
| False wakes, recordings without "Spidy" | 5/21 (23.8%) | 5/21 (23.8%) |
| False wakes, utterances | 5/99 (5.1%) | 5/99 (5.1%) |
| Wakes detected at a partial | 17/23 (73.9%) | 17/23 (73.9%) |
| Post-wake words kept | 0.846 | 0.846 |
| Recordings with all post-wake words kept | 10/11 | 10/11 |
| False stops | 0 | 0 |
| Session agrees with the spotter | yes | yes |

**Reading the table.**
- The fix cost no confirmed wake any latency: detection at a partial is unchanged. Per-recording post-wake values are identical, except that the Dey recording no longer opens.
- The false-wake rate on recordings without "Spidy" (5/21) is unchanged by this fix. It is handled separately in section 4b.
- The suite's limit is `SPIDY_WAKE_MAX_FALSE`, default 5, and the run passes it.

**Residual risk.** If the engine ever writes a mis-heard "Dey" as "Hey"/"ஹே" in a partial, the session would still open from that partial. That has not been seen in the owner's recordings, which contain only two "Dey Spidy" recordings.

## 4b. False wakes on recordings without "Spidy": 5/21 → 1/21 opened, 0/21 kept

**What woke it.** In all 5 false-wake recordings the owner was **talking about** the assistant, reading a description of the project. A pause made the name begin an utterance, and a bare name at the start of an utterance was accepted.

| Recording | Utterance that woke it (engine output) | Event | What the owner said |
|---|---|---|---|
| 20261211_182446 | "Spidey." then the next utterance "should understand my command correctly …" | final | one sentence about the assistant, split by a pause |
| 20261211_182604 | partial "Spidey shooter." → final "Spidey should understand my command correctly and responds." | partial at 0.96 s | the same |
| 20261211_182736 | partial "Spidey should understand my comment." → final "Spider should understand …" | partial at 1.92 s | the same |
| 20261211_183104 | partial "Spidey should add." → final "Spidey should understand Tami English and Tanglish …" | partial at 0.96 s | the same |
| 20261211_183327 | partial "Spidey." → final "Spidey using Python." ("I am developing \| Spidey using Python") | partial at 0.96 s | the same |

None of them was a misheard word. Each was the bare name, without "Hey". All 27 confirmed wakes except two use "Hey". The two bare-name true wakes are `20261211_182804` (final "Spidey") and `20261210_200117` (partial "Spidey in the game", final "spike இன்னைக்கு…").

**Options ruled out on the data.**
- "Same match in two consecutive partials": `200117`'s second partial already reads "smidey", so it would become a miss.
- "Final only, for the bare name": `200117`'s final no longer starts with a name, so it would also become a miss.
- Either way the miss rate would rise to 5/27, which is not allowed.

**The rule** (`language.ts wakeDecision` and `continuesStatement`; `voice/session.ts`) is grammatical: a call is a vocative, a mention is the subject of a sentence.

1. **"Hey Spidy" is unchanged.** It is always a call; "ஏய் Spidy" still waits for the final, as in section 4.
2. **A bare name followed directly by a statement word is a mention.** "Directly" means no comma or pause mark between them. Statement words are an English auxiliary or modal (a closed word class: should, must, will, can, is, has, does, …) or an "-ing" participle. "can/could/will/would **you** …" stays a call, because it is a request.
3. **A bare name with a suffix is a mention:** "Spidy-ன்னு", "Spidey's".
4. **Confusables:** the engine's early partials write "should" as "shoot", "shooter" or "sho". These are counted as "should". The list is spellings of one word measured in the engine's output, not recording IDs.
5. **A bare name with nothing after it yet,** in a partial or a commit, waits for the next event.
6. **A final that is the name alone** opens the session, so the owner gets feedback. The next utterance is then held to its own final. If it starts with a statement word, the session closes with reason `mention`, the text is reported as ignored, and **nothing is dispatched**. Otherwise it runs normally.

**Measured** with real Parakeet on all 90 recordings, same code apart from the rule. "Before" = `agentV-wake-before2.json`, "after" = `agentV-wake-after2.json`, both in the team scratchpad.

| Live set | Before | After |
|---|---|---|
| Confirmed wakes missed | 4/27 (14.8%) | **4/27 (14.8%)**, the same 4 recordings |
| Missed, with inferred labels | 9/34 | 9/34 |
| False wakes: session opened | 5/21 (23.8%) | **1/21 (4.8%)** |
| False wakes: session kept (not withdrawn) | 5/21 | **0/21** |
| False wakes, utterances | 5/99 (5.1%) | 1/99 (1.0%) |
| "Dey Spidy" recordings that opened a session | 0/2 | 0/2 |
| True wakes withdrawn by rule 6 | n/a | 0/34 |
| Wakes detected at a partial | 17/23 | 17/23 |
| Post-wake words kept | 0.846 | 0.846 |
| False stops | 0 | 0 |
| Unlabelled sets (noise-reduced, noise comparison, G: mic tests): recordings that woke | 13/33 | 13/33 |

The 4 misses, before and after, are `20261210_200154`, `20261211_163800`, `20261211_163929` and `20261211_181843`.

**Cost.**
- If the owner says "Spidy." and pauses, the instruction after the pause no longer starts early: it runs at its final transcript, about 1 s later.
- A partial with only the name no longer opens the session. The very next event decides.
- "Hey Spidy" is not affected.

**Limits, stated honestly.**
- The rule was chosen by looking at these same 90 recordings. There is no held-out set, so the "after" numbers are an in-sample measurement.
- The rule rests on a closed grammatical class, plus one measured list of misspellings of "should". It does not rest on per-file patterns.
- A statement that starts with the bare name and continues with a non-auxiliary word would still wake. Examples: "Spidy reminder create pannum" (Tamil verb at the end), and "Spidy understands …", since "-s" verbs are not covered because "Spidy settings open pannu" must stay a call.
- The owner's live `false-wake` step is still the real test.

## 5. Not tested here (owner, Phase 6)

These need the owner at the laptop, so nothing was faked. They are prepared in `scripts/qa/owner-live.mjs`. Run them with `$env:SPIDY_OWNER='1'; node scripts/qa/owner-live.mjs --phase6`; one instruction is shown at a time, and the harness waits for the real event.

| Phase 6.2 test | Harness step | What the owner does |
|---|---|---|
| 1 Voice shortcut | `voice-shortcut` | Press Ctrl+Shift+Space: listening starts. Press it again: it ends. Muted: the panel says so. |
| 2 Microphone | `mic-sentence` | Say "Indha message type pannu" on the built-in mic, then confirm the transcript the panel showed |
| 3 Wake phrases | `wake-phrases` | Say "Spidy" (a session opens), then "Hey Spidy" (a session opens), then "Dey Spidy" (no session) |
| 4 Follow-ups | `test-a` | Hey Spidy, Chrome → YouTube → AI with Thiru channel → last video → vera video → Spidy stop |
| 5 Voice interruption | `v3-correction` | "YouTube vendam, Google open pannu" while the step runs: the step is replaced |
| 11 and 12 Mute, unmute | `v7-mute` | Mute from the tray and speak: nothing is heard. Unmute: speech is heard again. |

**Also unverified on hardware:**
- The microphone-disconnect watchdog: unplugging a USB mic or disabling the device in Sound settings while listening should show the error within about 3 s.
- The "voice unavailable" path in the running app, for example after renaming `C:\SPIDY-STT` (the owner's folder, so not done here).
