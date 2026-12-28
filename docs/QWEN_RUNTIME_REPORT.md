# Qwen3.5-2B runtime report

Date: 2026-12-28. Machine: i5-11400H, 8 GB RAM, RTX 3050 Laptop 4 GB. Ollama 0.40.26, model `qwen3.5:2b-q4_K_M`
(1.9B, Q4_K_M, renderer/parser `qwen3.5`, vision projector `qwen3vl_merger`, 768 px vision input). Ollama settings:
NUM_PARALLEL=1, MAX_LOADED_MODELS=1. SPIDY uses a fixed `num_ctx` 8192, `think: false`, and the model card's sampling
(temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5).

Everything below was measured on this machine against the real local model by `tests/integration/qwen-runtime.test.ts`
(raw data: `test-results/qwen-runtime.json`, `qwen-runtime-stream.json`, `eval-line-*.json`). Figures that were not
measured are listed as not verified. Pictures were rendered offscreen from HTML. No real screen, mouse or microphone was used.

## 1. Measurements

| What | Result |
|---|---|
| Cold load (model not in memory) | `load_duration` 14.6 s; first text 15.3 s (run 1) |
| Warm streaming, short prompt (39 tokens in, 81 out) | first line 0.12–0.13 s, total 0.88–0.95 s, 93–104 tokens/s (4 runs) |
| Real SPIDY planner turn: system prompt, 40 controls, one 1024×640 JPEG screen (1597 prompt tokens) | new picture: first command 1.80–1.83 s, total 1.92–1.97 s (prompt eval 1.0–1.6 s). Same prompt repeated: first command 0.18–0.26 s, because Ollama reuses its prompt cache. Real turns always carry a new screen, so expect about 1.8 s |
| VRAM in use with the model loaded (`/api/ps`) | 1629 MB for the model at context 8192. nvidia-smi showed 2855 / 4096 MB in use in total |
| Image input (rendered screenshot: invoice number, green button text, total) | 6/6 correct in each of the two runs, PNG and JPEG alike. 0.66–1.31 s per question, ~667 prompt tokens per picture |
| Video input | **Not supported.** `/api/show` capabilities are `completion, vision, tools, thinking`, with no `video`. Ollama's chat message has no video field. SPIDY sends ordered, timestamped frames as images |
| Ordered frames (3 JPEG frames with timestamps: a download at 10% → 60% → complete) | Run 1, 60-token cap: 1/6, because the answers were cut off while still describing each frame. 250-token cap: 5/6 and then 6/6 matched the expected fact. One "what changed between first and last" answer compared frames 1 and 2 instead. With 3 pictures the model ignores "reply with X only" and writes 120–145 tokens (2–3.3 s, ~1175 prompt tokens). The "at what time" check is a regex, and in one answer it also matched a range the model quoted |
| Cancellation mid-stream (abort after 15 streamed lines) | the stream ended 1–17 ms after `abort()` with `ProviderError('cancelled')` (6/6 over two runs). The next request answered in 78–141 ms (baseline 158–553 ms), so Ollama did **not** keep generating the 500-line answer. With NUM_PARALLEL=1 it would otherwise have queued behind it. The model stays loaded until keep-alive runs out (`/api/ps` expires_at), which is intended |
| Connection refused (wrong port 11999) | `ProviderError('network')` "Nothing is listening at http://127.0.0.1:11999." after 0.61–0.67 s (one retry with 600 ms backoff). Ports that fetch blocks (e.g. 9) now give a clear message instead of a bare "Could not reach" |
| Non-local address / other model / `-cloud` tag | refused by `assertQwen` before any request |

The user's Ollama was not restarted or killed. Recovery after an Ollama restart was **not tested**.

## 2. Structured actions: line protocol vs JSON-schema `format` vs native tools

15 real SPIDY turn prompts (`systemPrompt` + `turnPrompt`, controls as UI Automation lists them; text only, without the
screenshot). The cases cover: open app (Tanglish and Tamil), go to a site, click a listed channel, play the latest video,
type, save, fill a named field, click a named button, search, scroll, answer a question, done once the result is visible,
and two guide-mode drawings. All three modes use the same rules. JSON and tool output is converted to a line and validated
by the same `parseLine`, so the validation is identical in every mode.

| Mode | Run 1 (×2) valid / valid+correct | Run 2 (×3) valid / valid+correct | Total valid+correct | Median latency |
|---|---|---|---|---|
| **Line protocol (current)** | 27/30 / 15/30 | 44/45 / 22/45 | **37/75 (49%)** | 0.58 s |
| Ollama `format` (JSON schema, anyOf per command) | 30/30 / 13/30 | 44/45 / 17/45 | 30/75 (40%) | 0.52 s |
| Native tools (one function per command) | 28/30 / 10/30 | 43/45 / 20/45 | 30/75 (40%) | 0.79 s |

Decision: **the line protocol stays.** It chose correctly most often and is the only mode that streams one command at a
time, so acting can start while the model is still writing. The JSON mode was almost always valid, but valid JSON with the
wrong action is no better. Note that Ollama's grammar still let one reply out that did not match the schema
(`{"commands":[{"op":"say"…` was cut off, counted invalid).

Weaknesses that every mode shares (measured, not fixed):
- "AI with Thiru channel open pannu" with the channel listed as `#8 Hyperlink`: 0/15 in every mode. The model writes
  `open "AI with Thiru"` or `go "youtube.com"`, reading "open pannu" as the `open` command.
- "Last video play pannu" on the channel's Videos tab: 0/15 in every mode (`go youtube.com`, `click #7` the tab, or it
  types the instruction).
- "What is the title of this window?": 0/15. The line mode answers with `focus "<title>"` instead of `answer`.
- "done when the result is visible": 0/15. The model plans more actions. The orchestrator's done check exists, but the
  model does not offer `done` here unprompted.
- "Save this file": line 0/6, tools 3/3 (`click #0 File`). The line mode writes `set #2 "Save"`.

Two prompt changes were tried on the line mode (×3 each): an explicit "click a listed link instead of open" rule scored
24/45, and three extra rules scored 23/45, against 24/45 before. That is no gain, so `prompt.ts` was left as it was (apart from
the REA/Craft removal). These cases were text only: whether the tagged screenshot helps the two YouTube cases is **not verified** here.

### The action schema (the line grammar, enforced by `parseLine` in src/main/agent/commands.ts)

One command per line. Strings are double quoted (`\"` and `\n` escapes), `#N` is control N, and numbers are X Y on the
0–1000 grid. A line that does not match exactly one form is rejected (kept in `LineParser.rejected` and fed back), never guessed.
Placeholders copied from the menu (`"new text"`, `"Window title"`, `x y`, …) are rejected.

```
open "App" | focus "Window title" | go "web address"        (http/https or bare host only; file:, javascript:, data:, mailto: rejected)
click|double|right (#N | X Y) [x2|x3]
move (#N | X Y) | drag (#N|X Y) (#N|X Y)
scroll (up|down|left|right) [amount] [#N|X Y] | scroll [#N|X Y] DX DY
set #N "text" | type "text" [#N] | press keys | wait ms (0–10000)
hold (mouse|shift|ctrl|alt) | release
circle|box|highlight (#N | X Y W H | X Y R) ["label"] [colour words]
arrow (#N | X Y | X1 Y1 X2 Y2) ["label"] | point (#N | X Y) ["label"]
label (#N | X Y) "text" | step N (#N | X Y) ["label"] | clear [all|drawings|pointers|notes]
say|answer|ask|note|remember|done|fail "text"
```

`investigate` and `rebuild` (REA / Craft Anything) were removed from the grammar, `describe()` and the prompt.
After parsing, `gate()` in decide.ts checks every command against the screen before it is dispatched.

## 3. Hardening (unit tested)

| Failure | Handling | Where / test |
|---|---|---|
| Thinking text, `<think>` split across chunks, unclosed `<think>` | removed before the parser sees it | guard.ts / guard.test.ts, ollama.test.ts |
| Stray `</think>` (model lost the format) | stream ends there | guard.ts / guard.test.ts |
| Same line 3×, endless line, over 6000 characters | stream ends and the request is aborted (GPU freed) | guard.ts / guard.test.ts |
| Output bound | `num_predict` = min(request `maxTokens`, setting `maxOutput` 512). The planner asks 400 | ollama.ts / ollama.test.ts |
| **Cut off mid-line** (num_predict `done_reason:"length"`, guard `long_line`/`too_long`) | **new:** the adapter passes text on line by line and drops the unfinished last line, so `click #12` cut after `click #1` can never run. It reports `{guard:'truncated', dropped}` | ollama.ts / ollama.test.ts |
| **Empty reply** (nothing, whitespace, or only thinking) | **new:** reported as `raw {empty:true}` | ollama.ts / ollama.test.ts |
| JSON, prose, placeholders, garbage, `<think>` text as lines | rejected by the parser | commands.test.ts |
| **Feedback to the model** | **new:** `replyFeedback()` gives one instruction per kind: empty, JSON, prose, cut off, looping, lost format, duplicates | commands.ts / commands.test.ts |
| **Duplicate execution inside one reply** | **new:** an identical second `open/focus/go/set/type/click` in the same reply is dropped (`LineParser.duplicates`). Repeated `press`/`scroll` are kept | commands.ts / commands.test.ts |
| **Repeated identical plans across turns** | **new:** `PlanHistory.note(commands, screenKey)` counts identical plans in a row on an unchanged screen. Wiring it in is a lead change (below) | commands.ts / commands.test.ts |
| Server line that is not JSON | `ProviderError('server', 'Ollama sent a line that is not JSON …')` | ollama.ts / ollama.test.ts |
| Tool-call arguments that are not an object | become `{}` (then rejected by validation) | ollama.ts / ollama.test.ts |
| Premature completion | already in the orchestrator (`done` after a failed step is refused; `done` is checked against the screen by a YES/NO question) | orchestrator.ts (not changed here) |
| Cancellation, busy lane, OOM retry, connection refused | existing, re-verified | providers.test.ts, ollama.test.ts, integration |

Privacy: `tests/unit/privacy.test.ts` passes. Every network host in src/native/sidecars is 127.0.0.1/localhost (plus the
allowed download hosts), there is no cloud SDK, and `assertQwen` refuses non-local URLs, other models and `-cloud` tags.

## 3a. SET-05 Model speed: Default vs Fastest (measured 28 Dec, 13:36)

Run: `SPIDY_EVAL_OUT=qwen-speed.json npx vitest run tests/integration/qwen-runtime.test.ts -t "SET-05"`. Source: `test-results/qwen-speed.json`.

Setup:
- The same Qwen3.5-2B (`qwen3.5:2b-q4_K_M`), the same num_ctx and the same sampling for both settings.
- The 15 eval cases, each with a rendered tagged screenshot, run twice per setting.
- Requests went one at a time with nothing else on the GPU.

The two settings differ only in picture size and keep-alive (`src/main/providers/speed.ts`).

| | Default (1024 px) | Fastest (640 px) |
|---|---|---|
| First command, median | 974 ms | 583 ms |
| Whole reply, median | 1138 ms | 854 ms |
| Prompt evaluation, median | 773 ms | 367 ms |
| Prompt tokens, median | 1262 | 906 |
| Correct first command | 14/30 | 13/30 |
| Cold first command (model not loaded) | 10.5 s (load 8.7 s) | 9.5 s (load 7.9 s) |

- Fastest gave the first command 40% sooner, with accuracy within one case of Default. It also keeps the model loaded for at least 15 minutes, so a later command skips the ~8 s reload.
- The setting is in Settings › Models › Model speed (stored as `local.speed`). `main.ts` sets the capture's long edge from it, and `ollama.ts` sets keep-alive.
- Accuracy in both settings is low: under half of first commands were right. This eval ran without the `resolve.ts` hints, which are now wired into the orchestrator. Their effect is measured by `tests/integration/planner-trials.test.ts` (`docs/PLANNER_ACCURACY_REPORT.md`).

## 4. Not verified

- Planner choice quality with the real tagged screenshot (the protocol comparison was text only).
- The YouTube acceptance steps (channel, latest video) end to end on the real desktop.
- Recovery after an Ollama restart or crash during a request (not tested, to avoid killing the user's Ollama).
- Frame-change answers with more than 3 frames, or frames larger than 768×480.
- Cold load with little free RAM. An earlier report measured 4 min 20 s with ~0.7 GB free. It was not re-measured here.
