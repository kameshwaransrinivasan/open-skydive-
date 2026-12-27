# Model compatibility report: Qwen3.5-2B

**Owner:** Agent 2 (Qwen3.5-2B runtime). **Date:** 27 December 2026.
**Scope:** Phase 0 research, then Phase 1 measurements on the owner's laptop (i5-11400H, 8 GB RAM, RTX 3050 Laptop 4 GB, Windows 11 26200).
**Status words:** VERIFIED means measured here. SOURCED means a public page says so. UNVERIFIED means not proven.

The raw outputs, scripts and test images are in the session scratchpad at `C:\Users\kames\AppData\Local\Temp\claude\s\925157006845\scratchpad\p1\`:
- Results: `results_*.json` and `scored_protocol*.json`
- Console logs: `log_*.txt`
- Scripts: `lib.mjs`, `run.mjs`, `prompts*.mjs`, `score_protocol.mjs`
- Test images: `img_*.png`, made with `mkimg.ps1` and `resize.ps1`
- Ollama server-log excerpt: `serverlog_coldload_excerpt.txt`

The scratchpad may be cleared on reboot. Copy anything that must be kept.

---

## 1. The model (Phase 0, SOURCED)

The model exists and its name is unambiguous. Hugging Face lists these models from Qwen matching "Qwen3.5-2B": `Qwen/Qwen3.5-2B` (post-trained), `Qwen/Qwen3.5-2B-Base`, and two SAE research repos. Qwen does not publish its own GGUF.

Sources: [model card](https://huggingface.co/Qwen/Qwen3.5-2B), [config.json](https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/config.json), [chat_template.jinja](https://huggingface.co/Qwen/Qwen3.5-2B/raw/main/chat_template.jinja).

| Item | Evidence |
|---|---|
| Type | "Causal Language Model with Vision Encoder" |
| Size | "Number of Parameters: 2B". Ollama's GGUF has a 1.88B LLM and a 331M vision projector. |
| Layout | "6 × (3 × (Gated DeltaNet → FFN) → 1 × (Gated Attention → FFN))". Only 6 of the 24 layers keep a KV cache. They have 2 KV heads with head_dim 256. |
| Context | "Context Length: 262,144 natively" |
| Input | Text, image and video. The highlight is titled "Unified Vision-Language Foundation". For video: "By default, `fps=2` and `do_sample_frames=True`". |
| Audio | **None.** The card never mentions audio. config.json has no `audio_config`. The chat template handles only `image`, `image_url`, `video` and `text`, and raises an error on anything else. |
| Thinking | "Qwen3.5-2B operates in non-thinking mode by default". The switch is `enable_thinking`. The `/think` and `/nothink` soft switches are not supported. |
| Tool calls | Calls are XML: `<tool_call><function=NAME><parameter=P>…</parameter></function></tool_call>`. Results go back as `<tool_response>`. |
| Sampling | Non-thinking with vision: temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5. Non-thinking text only: temperature 1.0, top_p 1.0, presence_penalty 2.0. |
| Known issue | "Qwen3.5-2B is more prone to entering thinking loops compared to other Qwen3.5 models." The card's advice is presence_penalty 0–2 plus streaming detection. |
| Intended use | "prototyping, task-specific fine-tuning" |

### Runtimes (SOURCED)

| Runtime | Finding |
|---|---|
| **Ollama** | Official tag [`qwen3.5:2b-q4_K_M`](https://ollama.com/library/qwen3.5:2b-q4_K_M), 1.9 GB: model 1.3 GB plus a BF16 vision projector of 671 MB. Badges: vision, tools, thinking. Default params: presence_penalty 1.5, temperature 1, top_k 20, top_p 0.95. Every tag on the [tags page](https://ollama.com/library/qwen3.5/tags) lists input "Text, Image". |
| Ollama issues | [#14493](https://github.com/ollama/ollama/issues/14493) says Ollama's *Go* runner ignores penalties and has a Hermes-JSON tool parser for qwen3.5. [#14645](https://github.com/ollama/ollama/issues/14645) says `format: json` is not enforced when `think: false`. §2 shows the installed model runs on the **llamacpp** runner and that penalties **are** applied there. |
| llama.cpp / LM Studio | Community GGUFs ([unsloth](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/tree/main)): Q4_K_M 1.28 GB, Q8_0 2.01 GB, mmproj-F16 668 MB. Vision needs `--mmproj` and a recent build. LM Studio is not installed. |
| Transformers | Needs transformers from git main. Torch is not installed. BF16 does not fit in 4 GB of VRAM. |
| vLLM / SGLang | Need main or nightly builds. vLLM has no native Windows support. Not feasible here. |
| Video in Ollama | The [API reference](https://raw.githubusercontent.com/ollama/ollama/main/docs/api.md) lists these message fields: `role, content, thinking, images, tool_calls, tool_name`. There is **no video field**. Its only mention of video, in the embeddings section, is "`video` is not currently accepted". |

---

## 2. Measured on this laptop (Phase 1, VERIFIED)

**Setup:**
- Ollama 0.40.26 at 127.0.0.1:11434.
- Model `qwen3.5:2b-q4_K_M`, digest `1e2d21a4f03a…`, 1,945,781,358 bytes. `/api/show` reports runner `llamacpp`, family qwen35, 1.9B, capabilities completion, vision, tools and thinking.
- Ollama environment, left unchanged: `OLLAMA_FLASH_ATTENTION=1`, `OLLAMA_KV_CACHE_TYPE=q8_0`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_CONTEXT_LENGTH=4096`, `OLLAMA_KEEP_ALIVE=2m`.
- Requests went to `/api/chat` with `stream:true` and `think:false`, one at a time.
- Other agents were compiling and running tests throughout, so **only 0.5–0.9 GB of RAM was free** during every run.

### 2.1 Load, speed, memory

| Measurement | Result |
|---|---|
| **Cold load, first ever, ~705 MB RAM free** | The runner started at 21:56:21 and was "loaded" at 22:00:42, which is **about 4 min 20 s**. The first request had still not answered after **5 min 0 s**, and the client's 300 s header timeout fired. The server log shows `HTTP 500 … 5m0s`. After that, the first warm request ran at **1.2 tokens/s**; the system was paging, at 85–387 pages/s. The next request ran at the normal 85 tokens/s. |
| Reload with the model file cached (num_ctx change or keep-alive expiry) | load_duration 17.3 s, 19.0 s and 18.3 s |
| Warm first token, 330-token text prompt | **78–105 ms**. Prompt eval took 47–64 ms. |
| Generation speed | **78.7–83.4 tokens/s** at every context size |
| KV cache (server log) | 25.5 MiB at 4096 context with q8_0, which is about 6.4 KB per token over 6 layers. The recurrent state is 19.3 MiB. Model buffer: CUDA0 1,204.9 MiB plus CUDA_Host 397.9 MiB. 25 of 25 layers are on the GPU. |
| num_ctx 4096 | `/api/ps` size 1,618 MB, **100% GPU**. Whole-card VRAM peak 2,601 MiB. |
| num_ctx 8192 | 1,708 MB, **100% GPU**. Peak 2,682 MiB. |
| num_ctx 16384 | 1,721 MB, **100% GPU**. Peak 2,694 MiB. |
| With images, 8192 context | Peak 2,695 MiB with 100% GPU use. With 4 images in one request: peak 2,675 MiB. |
| Lowest free RAM during runs | 534 MB during the 8192 reload. Otherwise 648–858 MB. |
| Unload (`keep_alive: 0`) | `/api/ps` became empty within 3 s and VRAM fell to 277 MiB. The model is unloaded at the end of testing. |

### 2.2 Images

Test images are synthetic 1024×576 "Invoice Editor" screens. Each has a title bar and five coloured buttons (Save, Cancel, Open, Delete, Help) at known positions, in two layouts, A and B. Copies were scaled to 768×432 and 1280×720.

| Size | Prompt tokens (text alone = 15) | Image tokens | First encode | Repeat (cached) |
|---|---|---|---|---|
| 768×432 | 353 | ≈338 | **80.2 s** (see note) | 68 ms |
| 1024×576 | 593 | ≈578 | 635 ms | 62 ms |
| 1280×720 | 897 | ≈882 | 975 ms | 73 ms |
| 4 × 1024×576 in one message | 2,352 | ≈584 each | 4.27 s, which includes an 18.3 s reload before it | n/a |

Image tokens are about (W/32)×(H/32). The 80 s figure was the first image after a reload, with RAM almost exhausted. A later reload followed by 4 images took 4.3 s, so the 80 s looks like paging of the vision projector, not normal encoding. Its cause is UNVERIFIED.

**Reading text:** in 2 of 2 tries the model listed the title and all five button labels exactly.

**Coordinates:** each trial asked "Where is the center of the "X" button? Reply with only two numbers: x y", 10 trials per row. Answers came back as `[152, 804]` or `304,796`.

| Image width / sampling | Inside the button if read as pixels | Inside the button if read as a **0–1000 grid** | Median error, pixels / grid |
|---|---|---|---|
| 1024 / card | 0/10 | **9/10** | 335 px / **21 px** |
| 1024 / temperature 0.1 | 0/10 | **9/10** | 291 px / 27 px |
| 768 / card | 0/10 | 5/10 | 454 px / 72 px |
| 1280 / card | 0/10 | 5/10 | 251 px / 47 px |

**Result: Qwen3.5-2B answers on a 0–1000 grid**, even though the question did not mention a grid. The repo's `coordSpace()` already maps `qwen3*` to `norm1000` (`src/main/providers/index.ts:38`), and that is correct for this model. The one miss at 1024 pointed at the Open button when asked for Delete, which is a wrong-element error.

**Set-of-marks:** each button carries a yellow numbered tag, and the numbers are shuffled per layout. The question was "Which number is on the X button?". Result: **20/20 correct**, 10 at card sampling and 10 at temperature 0.1.

**Set-of-marks and control ids beat raw coordinates.** Raw coordinates hit 9/10 at the best size, falling to 5/10 at other sizes.

### 2.3 Command protocol, max 400 tokens, `think:false`, 10 trials per row

The test sent one screenshot (layout A or B) plus a list of 8 controls. The scorer used the repo's real `LineParser`, copied from `src/main/agent/commands.ts`. On top of that it checked:
- whole-line strict syntax
- "echo" lines, where the model copied the prompt's menu text, placeholders like `"text"`, `"summary"`, `#N`, `"Window title"`, or descriptions
- whether the right control was targeted

| Prompt | Sampling | Mode | Right control | Fully clean replies | Echoed lines | Rejected lines | `</think>` leaked | Runaway (400-token limit) |
|---|---|---|---|---|---|---|---|---|
| **Current `prompt.ts`** | temp 0.1 | guide | 8 | **0** | 20 | 1 | 0 | 0 |
| Current | temp 0.1 | action | 8 | **0** | 59 | 11 | 0 | 0 |
| Current | card | guide | 8 | 0 | 2 | 1 | 0 | 0 |
| Current | card | action | 3 | 3 | 9 | 0 | 0 | 0 |
| Variant 2 (menu on one line, " / ") | temp 0.1 | guide / action | 7 / 10 | 7 / 4 | 0 / 0 | 0 / 1 | 0 / 0 | 0 / 0 |
| Variant 2 | card | guide / action | 6 / 8 | 6 / 3 | 0 / 0 | 0 / 3 | **0 / 2** | 0 / **1** |
| **Variant 3** (one bare command per line, no descriptions, one example) | temp 0.1 | guide / action | **10 / 8** | **10 / 8** | 0 / 1 | 0 / 1 | 0 / 0 | 0 / 0 |
| **Variant 3** | **card** | guide / action | **10 / 10** | **10 / 9** | 0 / 1 | 0 / 0 | 0 / 0 | 0 / 0 |

What the results show:

- **The current prompt does not suit this 2B model.** The model copies the column-aligned menu. At temperature 0.1 in action mode it often reproduced the whole menu, up to 19 lines. Examples:
  - `open "Invoice Editor - Report 2026"   open or switch to an app…`
  - `focus "Window title"`
  - `answer "text"`
  - `done "summary"`

  The real parser **accepts** most of these, because it takes the first quoted string and ignores trailing words. So they would run as real commands: focusing a window called "Window title", or finishing early with `done "summary"`. A simple "valid lines" count therefore hides the problem.
- Variant 3 lives only in the scratchpad (`prompts3.mjs`); the repo prompt is unchanged. It produced 57 clean replies out of 60 trials across guide and action. Semantic slips remain in action mode:
  - `done` written in the same reply as the action, despite the rule
  - a redundant `open`/`focus` of a window that is already in front
  - once, `press ctrl+s` before Cancel
  - once, `set #0 "Invoice saved successfully"`

  The orchestrator's existing gates are still needed: the premature-`done` check and repeat counting (`orchestrator.ts:224-289`).
- **`</think>` with `think:false`:** 0 of 100 replies with the current prompt or Variant 3. With Variant 2 at card sampling, 2 of 10 action replies printed `</think>` and then repeated the plan. The stream needs a `<think>`/`</think>` guard.
- **Runaway:** with Variant 2 at card sampling, one reply hit the 400-token limit with 50 lines alternating `done`, `ask` and `fail`. With temperature 0.1 there was no runaway, but the current prompt's echo problem is worse at that temperature.
- Average reply: 30–37 tokens and 1.1–1.2 s with Variant 3. The current prompt at temperature 0.1 in action mode averaged 161 tokens and 4.1 s.

### 2.4 Repetition penalty: applied (contradicts #14493 for this runner)

The test used greedy decoding (temperature 0, seed 7) with the prompt "apple + 40 fruits". Same settings gave identical text on repeated runs.
- presence_penalty 0: the model looped `apple, apple, apple…` until the limit.
- presence_penalty 2: the model continued `apricot, avocado, blueberry…`.
- repeat_penalty 1.5 also changed the output.

**Penalties take effect on Ollama 0.40.26's llamacpp runner.** This is a direct demonstration of the repetition-loop risk, and of presence_penalty fixing it.

### 2.5 Cancellation (3 trials)

Each trial aborted the HTTP request after 60 streamed tokens of a 1500-token story.
- **0 chunks arrived after the abort.**
- GPU use fell from 26–58% to **0% by the next sample, at about 0.5 s**. nvidia-smi samples about every 300 ms.
- The server log shows `srv stop: cancel task` with `n_tokens = 93`, which is 33 prompt tokens plus 60 generated, so generation stopped exactly.
- A follow-up request sent 5.7–5.8 s after the abort, at NUM_PARALLEL=1, got its first token in **214–254 ms**, the normal warm latency.

**Closing the request cancels generation.** The repo's AbortController path (`src/main/providers/http.ts:17-29`) is sufficient.

### 2.6 Video

Ollama `/api/chat` has no video input (§1). Video therefore means **sampled frames sent as several images**. In one test, 4 frames (2,352 prompt tokens, 4.3 s of prompt processing) were described correctly: "the Save button … moved to the top right corner". Native video (`fps=2` frame sampling) exists only in Transformers, vLLM and SGLang, and none of them is usable here.

---

## 3. Recommendations

| Decision | Recommendation | Evidence |
|---|---|---|
| Runtime and model | Ollama 0.40.26 with `qwen3.5:2b-q4_K_M` only | §2.1: llamacpp runner, 100% GPU, about 80 tokens/s |
| **num_ctx** | **8192.** 16384 also fits (1.72 GB, 100% GPU, +13 MB over 8192) and is safe when several frames are needed. | §2.1. One 1024 frame plus the prompt is about 1.5–2.5k tokens, and 4 frames are about 2.4k. |
| **Image long edge** | **1024 px** (≈578 tokens a frame) | §2.2: best accuracy (9/10 against 5/10 at 768 and 1280) and 0.64 s first encode |
| **Sampling** | The card's vision settings: **temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5**, together with the Variant-3 style prompt. Replace the hard-coded `temperature: 0.1` (`ollama.ts:54`). | §2.3 and §2.4. Penalties work, and temperature 0.1 made echo and copying worse with the current prompt. |
| **Coordinate space** | **0–1000 grid** (`norm1000`). Keep `coordSpace()`. | §2.2: 9/10 against 0/10 for pixels |
| **Targeting** | Use **#N control ids and set-of-marks tags first**. Use raw coordinates only as a last resort. | §2.2: 20/20 against 9/10 |
| Thinking | Keep `think:false`. Remove the +1500-token thinking allowance (`ollama.ts:40`): 0 thinking text was seen in 100 replies with the current prompt and Variant 3. | §2.3 |
| Stream guards | Abort and reject when any of these happens: a `<think>` or `</think>` appears; the same line repeats 3 or more times; placeholder echoes (`"text"`, `"summary"`, `#N`, `"Window title"`, menu descriptions) appear; or the reply reaches the token limit. Cap output at about 200–400 tokens. | §2.3 |
| Prompt | Rewrite the planner prompt for the 2B model: one bare command per line, no column descriptions, one worked example for a *different* screen, and "no done in the same reply as an action". | §2.3, Variant 3 |
| Memory | Cold start needs free RAM. At about 0.7 GB free, the first load took more than 4 min, and the first request stalled beyond 5 min. Preload at app start with a long first-byte limit (≥ 6 min, or a load-progress state), and warn when free RAM is under about 1.5 GB. The repo's 180 s first-byte limit (`ollama.ts:58`) would have failed this cold load. | §2.1 |

### Voice input: BLOCKED

Qwen3.5-2B accepts no audio in any runtime (§1: model card, config.json, chat template, Ollama input "Text, Image"). Microphone input would need a speech-to-text engine, and the project rules prohibit one.

---

## 4. Repo prompt v0.3.0 (re-measured 27 December 2026)

**What was run:**
- **Source:** commit `cceee3c` (package version 0.3.0) plus its working-tree changes. The real `systemPrompt`, `turnPrompt`, `LineParser`/`parseLine`/`isAction` and `StreamGuard` were bundled from `src/` with the repo's esbuild. No prompt text was retyped.
- **Request settings:** `SAMPLING` from `src/main/providers/ollama.ts:34` (0.7 / 0.8 / 20 / 1.5), `think:false`, num_ctx 8192, num_predict 400, `compact: true`, one request at a time. Every streamed chunk went through `StreamGuard`, and the request was aborted when the guard stopped, as `ollama.ts` does.
- **Screens:** two new 1024×576 layouts, `tags_A.png` and `tags_B.png`. Each control carries a yellow tag whose number equals its `#N`, as the prompt promises. There are 8 controls: File, Edit, the Customer name field (which has the cursor), Save, Cancel, Open, Delete and Help. Their ids differ between the two layouts.
- **Trials:** 20 guide and 20 action. In 10 of the action trials `engines` and `remember` were on.
- **Raw files:** scratchpad `p2\results_v030.json`, `summary_v030.json`, `log_v030.txt`, `run2.mjs`, `repo.mjs` and `mkimg2.ps1`. The model was unloaded afterwards.

| | Guide (20) | Action (20) | Action, plain (10) | Action, engines+remember (10) |
|---|---|---|---|---|
| Fully valid (≥1 command, 0 rejected lines) | **20 (100%)** | 19 (95%) | 9 | 10 |
| Correct target #N (guide: drew only on the right #N) | **20 (100%)** | 14 (70%) | 7 | 7 |
| Placeholder echoes | 0 | 0 | 0 | 0 |
| `done` in the same reply as an action | 0 | **11 (55%)** | 4 | 7 |
| `<think>`/`</think>` leaks | 0 | 1 | 1 | 0 |
| Guard stops | 0 | 1 (`repeat`) | 1 | 0 |
| Hit the 400-token limit | 0 | 0 | 0 | 0 |
| Average tokens / time | 44 / 2.3 s | 20 / 1.3 s | 15 | 26 |

### Findings

1. **Guide mode works: 20/20 valid and correct.** The model used the tag numbers in every trial. The arrow labels are often whole sentences, which is harmless.
2. **A stray `</think>` gets past `StreamGuard`.** One action reply was `set #4 "Globex" / type "Globex" / press ctrl+s / done …`, then `</think>`, then the same four lines again.
   - The guard only drops text after an opening `<think>`. A closing tag with no opening one passes straight through, and so does the duplicate plan after it, because two copies stay under the repeat limit of 3.
   - The parser rejects the `</think>` line itself, but the duplicated actions **would run twice**.
   - The same behaviour was reproduced offline: `new StreamGuard().push('click #1\n</think>\n\nclick #1\n')` returns the whole text with `stopped = null`.
3. **The "do not write done in the same reply as an action" rule is ignored 55% of the time.** The orchestrator already verifies a `done` that follows an action (`orchestrator.ts:287-289`, up to 2 checks), so this is mitigated in code rather than in the prompt.
4. **`remember` is used without being asked: 4 of the 10 trials where it was offered.** Examples: `remember "new name: Globex"` and `remember "invoice editor is open in the taskbar"`. That breaks the rule "never remember … anything only seen on screen". The orchestrator offers `remember` whenever the memory hook exists (`orchestrator.ts:134`).
5. **Editing a field:** only 1 of 4 "change the customer name" trials used `set #id "Globex"`. The others used `type "Globex"`, which would append to "Acme Ltd". Other action misses: `open "Invoice Editor…"` for "open a file" (2), `right #4` and `double #4` instead of `click`, and `press ctrl+s` for "cancel".

### Prompt variant tested (20 action trials, `remember` off, one added rule)

Raw results: `p2\results_v030_variant1.json`.
- **Field edits:** `set #id "Globex"` was correct in **4 of 4** trials, against 1 of 4 before.
- **Unsolicited `remember`:** 0 (it was not offered).
- **Overall:** 15/20 correct and 17/20 valid. `done` with an action came in 12 of 20.
- **Placeholder echoes:** 4 lines, such as `set #4 "New text"` and `fail "reason"`. The new parser rejected all of them, so that defence works.

### Recommended changes

```diff
--- src/main/agent/prompt.ts (action rules)
-- Write only the next commands you are sure of (at most 6).
+- To change the text in a field use set with the field's number, like the example; type only adds text at the cursor.
+- Write only the next commands you are sure of (at most 6).
```
The tested wording was `set #N "text"`. The wording above avoids writing a placeholder for the model to copy, and **it has not been measured itself**.

```diff
--- src/main/agent/orchestrator.ts:134 (offer remember only when asked)
-  remember: !!this.hooks.remember,
+  remember: !!this.hooks.remember && /\b(remember|don'?t forget|keep in mind)\b|நினைவ|ninaivu|nyabagam/i.test([this.task, ...this.updates].join(' ')),
```
The same test should also gate the `case 'remember'` handler.

```diff
--- src/main/providers/guard.ts (end the stream on a stray </think>)
-      const b = s.search(/<think>/i); if (b >= 0) { out += s.slice(0, b); s = s.slice(b + 7); this.inThink = true; continue; }
+      const b = s.search(/<think>/i), c = s.search(/<\/think>/i);
+      if (c >= 0 && (b < 0 || c < b)) { const t = this.emit(out + s.slice(0, c)); this.stopped ??= 'stray_think'; return t; }
+      if (b >= 0) { out += s.slice(0, b); s = s.slice(b + 7); this.inThink = true; continue; }
```
`'stray_think'` also has to be added to `GuardStop`. The point is that the plan repeated after `</think>` must never reach the parser.
