# Test report

23 December 2026, SPIDY COMPUTER 0.2.0. Windows 11 Home 26200, i5-11400H, 8 GB, RTX 3050 Laptop 4 GB, one display, Realtek Microphone Array.

Nothing was sent, bought, published or deleted in a real app. Input tests used a purpose-built window (`spidy-fixture.exe`). Logs are in `test-results/`.

## Results on 0.2.0

| # | Suite | Result | What is real |
|---|---|---|---|
| 1 | Type check (`tsc`) | clean | |
| 2 | Unit tests, `tests/unit` | **97 of 97** (rerun after the UI scope cleanup; +2: engine results return into the task, Stop aborts the engine) | Logic, with stand-ins for desktop and models. orchestrator 32, decide 14, providers 10, spidy 10, misc 8, gemini 6, ollama 5 (limits, queue, out-of-memory retry, status), commands 3. `gemini` checks discovery (every page), the connection test (streaming, picture, tool, JSON), and the Live API protocol against a local WebSocket server. |
| 3 | `I-spidy-voice` | **6 of 6** | Real Parakeet INT8, normalizer, DeepFilterNet3 and WakeWord engines, on 59 real microphone recordings by the owner |
| 4 | `I-desktop` | **14 of 14** | Real SendInput, low-level hooks, UI Automation, Keep Focus |
| 5 | `I-ui` | **12 of 12** (rerun after the UI scope cleanup; +1: Work, Sessions, Settings only; old routes land; Integrations section) | The real app's windows, overlay, Credential Manager, memory, mute, restart, pictures attached in the panel |
| 6 | `I-agent`, screen tests | **2 of 2** | Real screen capture: password blacked out, own panel left out, one-app mode. Observe took 2.2 s. |
| 7 | `I-agent`, model tests, with **Qwen3-VL 2B on Ollama** | **8 of 8** | Real model on the test window: presses a button, fills a field, waits for a yes before sending (and a no leaves it unsent), show-me draws and clicks nothing, spoken words through Parakeet become a click, Stop ends a task in 8 ms. With Gemini: not run, no key. |
| 7c | `I-qwen3-vl`: the real model through Ollama | **4 of 4** | Cold load 11.4 s, 100% GPU; adapter streaming and tool call; vision **10 of 11** on random generated pictures (missed: read "30" as "39"); resource configurations A–D. See RESOURCE_BENCHMARK.md. |
| 7d | `I-qwen-agent`: SPIDY with Qwen on the real desktop (Notepad, Chrome) | see QWEN3_VL_INTEGRATION.md | Open Notepad: pass. Show me the File menu: pass (inside the real menu, no click). Screenshot attachment: fail. Chrome search: fail. Typing found a SPIDY bug (fixed, verified 3 of 3). Two of three runs were disturbed by someone using the computer. |
| 7e | Local model recovery | PASS | Ollama stopped: "Local model server is not running." with the address, no switch to Gemini. Restarted: back in 11.7 s, model reloaded on demand in 7.1 s, unload works. Windows restart: not run (needs you). |
| 7b | `I-routing`: which endpoint each main model really calls, in the real app | **8 of 8** | Gemini selected: the request reached Google (real endpoint, deliberately invalid key) and Google's own "API key not valid" was shown, with **0** requests to the local addresses. Ollama selected: requests went only to its address. LM Studio selected: only `/v1/chat/completions` at its address. A local server that is down is named with its address. The choice survives a restart, and with Gemini as main model the start-up check calls no local server. The local stand-ins only record requests and answer with an error; no model answer is faked. |
| 7a | `I-gemini-live` (`npm run test:live`): the real Gemini API, 14 Live checks per model with random frames | **NOT RUN** | No Gemini key is saved. See [GEMINI_LIVE_TEST_REPORT.md](GEMINI_LIVE_TEST_REPORT.md). |
| 8 | `I-rea` | **3 of 3** (+1 skipped, needs a model; rerun after the cleanup, now also checks the evidence-backed answer shown in Work) | Real REA on a real program and a real page |
| 9 | `I-craft` | **1 of 1** | REA → Craft → check → REA; 103 s; similarity 97.8% |
| 10 | Microphone device | PASS | Realtek Microphone Array opened over WASAPI through the sidecar; 33 level readings in 4 s; nothing stored |
| 11 | `spidy.py --check --model 2` (WakeWord's own check) | PASS | Load 361 ms, 2.5 ms per chunk |
| 12 | Native helper build | PASS | `spidy-helper.exe`, no System.Speech reference |
| 13 | Installer (`check-installer.mjs`) | **10 of 10** | Installs silently, starts in 3.7 s, no test hooks, helper works, sidecars present, no Python, models or audio inside, a second start hands over, uninstalls |
| 14 | Graphify | 0 import cycles | 1065 nodes, 2590 edges; rebuilt after the UI scope cleanup: 1383 nodes, 3240 edges, `Reverse` and `RebuildView` gone, `EngineWork` called from `Work` |

On the first run of `I-desktop`, 2 tests failed ("Stopped: you took over", and stray characters " uh" typed into the field) because someone was using the computer. Run again when idle: 14 of 14.

## The 25 kinds of testing the brief asks for

| # | Kind | Done | Evidence / gap |
|---|---|---|---|
| 1 | Unit | Yes | 75 |
| 2 | Integration | Yes | Suites 3–9 |
| 3 | Actual microphone | **Partly** | The device opens and gives a real signal. **Live speech needs you** (below). |
| 4 | WakeWord | Yes, on recordings | 35/35 detected, 0/8 silent fired; live: needs you |
| 5 | Tamil / Tanglish / English | Yes | `U-spidy` stop, show-me, open and risk on Parakeet's real spellings; transcripts of mixed Tamil-English recordings identical to SPIDY-STT's |
| 6 | Screen capture | Yes | Suite 6 |
| 7 | Live screen video | **BLOCKED** | Sampled frames only; Gemini Live not implemented, no key |
| 8 | Computer control | Yes | Suite 4 |
| 9 | Overlay | Yes | `I-ui` overlay test |
| 10 | Stop / ESC | Yes (simulated person input) | Suite 4; physical: needs you |
| 11 | Takeover | Yes (simulated person input) | Suite 4; physical: needs you |
| 12 | Resume | Yes | `U-orchestrator` (automatic, manual, Stop during pause) |
| 13 | Safety | Yes | gate tests, helper refusals |
| 14 | Privacy | Yes, by inspection | No frame or audio writes in code; installer carries no audio |
| 15 | Gemini | **Waiting for the key** | Text, streaming, pictures, tools, JSON and Live API implemented and protocol-tested locally. The real test (`I-gemini-live`) runs as soon as the key is saved. |
| 16 | Ollama | Yes, real model | Suites 7, 7c, 7d, 7e with `qwen3-vl:2b-instruct` |
| 17 | LM Studio | Not required | Unit-tested; kept for future local use, not installed |
| 18 | REA | Yes | Suite 8 |
| 19 | Craft Anything | Yes | Suite 9 |
| 20 | Graphify | Yes | GRAPHIFY_ARCHITECTURE_ANALYSIS.md |
| 21 | SPIDY Brain | **BLOCKED** | `C:\SPIDY-BRAIN` not found; the SPIDY link is tested over a real pipe |
| 22 | Performance / resources | Yes | RESOURCE_BENCHMARK.md |
| 23 | Packaging | Yes | Suite 13 |
| 24 | Migration from Slipstream | Yes | `U-misc` migrate test; settings copied, never moved |
| 25 | Security (keys) | Yes | `I-ui`: the key is only in Credential Manager, never in files, pages or boot data; changing the address drops it; deleting a model deletes its key |

## Tests for you

**Restart check for the local model.** Restart Windows, wait a minute, then open Settings › Models › your Qwen model. The Ollama status box should say the server is running and the model is downloaded.


These need you at the computer. Each takes a minute or two. Before you start: **Settings › Privacy**, allow the microphone; **Settings › Voice**, wake word on.

1. **Live speech.** Say "Hey Spidy", wait for the panel, then say "Notepad open pannu". You should see partial text while you speak, the normalized text when you stop, and the raw text in the tooltip. *(Opening an app needs no model.)*
2. **Stop by voice.** While it is listening, say "நிறுத்து" or "stop". It should stop listening.
3. **Wake word false alarms.** Leave it on for 10 minutes while you talk or play a video. Count how often the panel appears without "Spidy".
4. **Mute.** Press mute, say "Hey Spidy": nothing should happen.
5. **Physical takeover** (needs a model, see below). Start "Type hello world in Notepad", then move the mouse. It should stop at once and resume about 1.5 s after you stop. Then press Esc twice, quickly.
6. **Keep Focus.** During a task, click SPIDY's text box and type. The task should keep going.

**Gemini key.** Open SPIDY COMPUTER, go to Settings › Models, and choose *Add Gemini*. Paste the **new** key, press *Find models*, choose a model from the list, then press *Test connection* and *Save*. Keep "Use as the main model" ticked. *Check Live API* tries the Live models. Then tell me, and I will run:

```
npx vitest run tests/integration/gemini-live.test.ts    discovery, text, streaming, pictures, tools, JSON, Live API (results in test-results/gemini-live.json, without the key)
npx vitest run tests/integration/agent.test.ts          the whole agent with Gemini, on the test window
```
