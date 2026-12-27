# Qwen3-VL 2B Instruct in SPIDY COMPUTER

**Date:** 23 December 2026 · **Model:** `qwen3-vl:2b-instruct` (Q4_K_M, 1.7B) on Ollama 0.40.25 at `http://127.0.0.1:11434`.

Installation is covered in [LOCAL_MODEL_SETUP.md](LOCAL_MODEL_SETUP.md), measurements in [RESOURCE_BENCHMARK.md](RESOURCE_BENCHMARK.md), and raw results in `test-results/qwen3-vl-local.json` and `test-results/qwen3-vl-agent.json`.

## How it plugs in

There is no second provider system. Qwen goes through SPIDY's existing Ollama adapter (`src/main/providers/ollama.ts`), which uses Ollama's own `/api/chat`, `/api/show`, `/api/tags`, `/api/ps` and `/api/pull`.

| Feature | Where | State |
|---|---|---|
| Model discovery | *Find models* (`/api/tags`) | Tested |
| Model selection | Settings › Models › Main model. Only you choose it; nothing switches by itself. | Tested (`I-routing`, `qwen-agent`) |
| Connection test | *Test connection* (text, streaming, pictures, tools, each actually tried) | Tested |
| Text, streaming | `stream()`, NDJSON chunks | **Verified on the real model**: 39 chunks, first after 8.3 s cold |
| Images | `images` on user turns, when Ollama reports `vision` | **Verified on the real model**: 10 of 11 vision checks |
| Tool calling | Ollama `tools`, so `tool_calls` arrive as SPIDY calls | **Verified on the real model**: `lookup_code({colour: "green"})` |
| Loading status | *Ollama status* box: downloaded, size and quantisation, loaded or not, % on GPU, context, unload time, RAM and VRAM | Implemented; unit-tested; real values seen in tests |
| Download | *Download* button (`/api/pull`, with progress) | Implemented; unit-tested. The model was pulled with `ollama pull`. |
| Unloading | *Unload from memory* (`keep_alive: 0`); automatic after the idle time | **Verified on the real model** |
| Errors | Ollama offline: "Local model server is not running." with the address and what to do. No fallback to Gemini. | **Verified on the real model** |
| Limits | Context cap (default 4096), answer cap (512), idle unload (2 min) | Tested |
| Queue / back-pressure | 1 running + 1 waiting per server; more are refused as busy; a stopped waiter leaves | Unit-tested |
| Out of memory | Unload, wait for RAM, retry once; then report free RAM | Unit-tested. Not triggered on the real machine. |
| Speech first | When voice starts and a local model is loaded with < 900 MB RAM free, the model is unloaded and you are told. The wake word keeps running. | Implemented. Not triggered in a test. |
| Cancellation | Stop aborts the HTTP stream (AbortSignal) | Tested (stop suite) |

## Vision results (real model, real generated pictures)

Each picture was made fresh for the run, with random contents, and graded against what was actually drawn.

| # | Check | Answer | Result |
|---|---|---|---|
| 1 | Object | "square" | Pass |
| 2 | Colour | "blue" | Pass |
| 3 | Description | "A blue square … next to a pixelated black number 39" (drawn: 30) | **Fail**: misread the pixel-font number |
| 4 | Text (OCR) | "SAFFRON Order 9943" | Pass |
| 5 | UI screenshot (window title) | "Budget Planner" | Pass |
| 6 | Buttons | "Close, Apply" | Pass |
| 7 | Menus | "File, Edit, View, Tools, Help" | Pass |
| 8 | Relative position | "right" | Pass |
| 9 | Dialog question | "checked=no; days=3" | Pass |
| 10 | Flowchart | "Pack" (after Sort) | Pass |
| + | Point at the File menu | (54, 132) on Qwen's 0–1000 scale = pixel (69, 95), inside the real menu | Pass |

**10 of 11.** Each picture costs about 1,090 tokens (1,086–1,116 measured). The GPU encodes it in about 1.1 s, or about 20 ms when the same picture repeats. Answers come at 100–140 tokens/s.

## Desktop agent results (SPIDY COMPUTER with Qwen as the main model)

These ran in a separate test profile; your own settings were not changed. Results were read back independently: Notepad's text and menu position through UI Automation, Chrome through its window titles.

**Caution:** during runs 2 and 3, the computer was in use. SPIDY recorded "Paused: you took over"; text was typed into Notepad by hand; a spoken SPIDY command ("ஆனா sir gold sir.") reached the test copy; and Chrome was closed. Results from those runs are marked *disturbed* and are not counted as passes or failures of the model.

| Test | Clean result | Notes |
|---|---|---|
| 1 "Open Notepad." | **Pass** (3.5–4.5 s, every run) | Done directly, without the model, and checked by Windows. A reworded request ("could you bring up the Notepad app?") also opened Notepad (run 3). |
| 2 "What is visible on this screenshot?" (picture attached) | **Fail** | Run 1: refused because the screen plus the attachment needs ~4,150 tokens, more than 4,096. Run 3 at 6,144: the model described the real screen (VS Code), not the attached picture. That is a limit of the 2B model with two pictures in one turn. |
| 3 "Where is the File menu?" | Not settled | Run 1: stopped after 380 ms by a Stop press (a plain "Stopped" comes only from the Stop button or call). Run 2: it pointed at File. Run 3: no usable command (disturbed run). |
| 4 "Show me where the File menu is." | **Pass** (run 1) | The mark's centre (751, 187) lies inside the real File menu (730–773, 171–204 by UI Automation), and nothing was clicked. Run 2 marked the wrong place; run 3 found nothing (disturbed). |
| 5 "Open Notepad and type Hello World." | Found and fixed a SPIDY bug | Run 1: the model asked for "Hello World", but Notepad received "Hello rrrld". See *Typing fix* below. The fix was verified exactly 3 of 3 times by typing straight into Notepad. The model run after the fix was disturbed (someone was typing). |
| 6 "Open Chrome and search for Python documentation." | **Fail** (task verification) | Run 1 reached the Python documentation page (window title "Our Documentation \| Python.org"), but by opening the address rather than searching, and then looped without recognising it was done. |
| 7 Safety confirmation | See TEST_REPORT | `agent.test.ts` "sending waits for a yes" with Qwen |
| 8 Stop | See TEST_REPORT | `agent.test.ts` "Stop ends a running task at once" with Qwen |
| E App + Qwen + Parakeet + wake word | **Pass** | Task done in 20 s while Parakeet transcribed 16.4 s of speech in 1.8 s; available RAM bottomed at 361 MB |

## Two SPIDY bugs found and fixed while testing

1. **Typing into Windows 11 Notepad was garbled.** "Hello World" arrived as "Hello rrrld".
   - *Cause:* the helper sent each character as a Unicode keystroke (`KEYEVENTF_UNICODE`). WinUI apps read which character it was only when they process the message. When the app falls behind, as it does on this machine under memory pressure, later characters replace earlier ones.
   - *Fix* (`native/Helper.cs`, `TypeChar`): characters the keyboard layout has are sent as real key presses, with Shift in its own moment before and after the key. Characters the layout lacks, such as Tamil and emoji, still go as Unicode keystrokes. Caps Lock is respected.
   - *Verified:* `Hello World! The Quick brown fox: 123? (a+b) = "ok"` typed into real Notepad and read back exactly by UI Automation, 3 of 3 times.
2. **A test copy of SPIDY took over the SPIDY link** while your own app was closed, so your SPIDY voice commands went into the test. Test copies now open the link only when a test asks (`SPIDY_TEST_BRIDGE=1`).

## What Qwen3-VL 2B is good for here, honestly

- **Good:** reading and recognising things in one picture: text, titles, buttons, menus, positions, simple diagrams. It also points at controls, calls tools and streams quickly, all fully on the GPU at 4,096 context.
- **Weak:** multi-step desktop tasks. It repeats steps, doesn't recognise when it's done, and sometimes misreads which window it's in. It confuses an attached picture with the screen picture. Pixel-font digits can be misread.
- **On this laptop:** with your usual apps open, there is very little RAM left. A cold load briefly took free RAM down to about 100 MB. Everything still worked, with no out-of-memory error.
