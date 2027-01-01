# Evidence ledger

All facts used in this planning package, each with an ID. The other documents cite these IDs, so a number is stated once here and can be checked once.

- **Date of the checks:** 28 December 2026.
- **Code described:** the working tree on branch `release/82-verified`, head `587a24e`, **including uncommitted changes that were already there** (modified `decide.ts`, `observer.ts`, `orchestrator.ts`, `resolve.ts`, `video.ts`, `main.ts` and others). Line numbers refer to that tree and will move when it changes.
- **Paths** are relative to the repository root.

| Prefix | Meaning |
|---|---|
| `E-M` | Measured or checked during this planning task |
| `E-R` | Recorded earlier in this repository; not re-measured here |
| `D-` | Defect or gap found |
| `C-` | Conflict between a document and the code |
| `A-` | Assumption, not yet proven |
| `Q-` | Question only the owner can answer |
| `W-` | External source |

Performance **targets** are not evidence. They have their own IDs (`LT-`) in [PERFORMANCE_BENCHMARK_PLAN.md](PERFORMANCE_BENCHMARK_PLAN.md).

## 1. Measured during this task

| ID | Finding | How | Limits |
|---|---|---|---|
| E-M01 | The existing rule chain (split, classify, parse intent, early action) takes **P50 0.069 ms, P95 0.182 ms, P99 0.305 ms, max 1.43 ms** per phrase, n = 10,600 | [evidence/probe-1.ts.txt](evidence/probe-1.ts.txt), Node 24.18 | Node, not Electron. No window or context lookups |
| E-M02 | Qwen calls today: "Open Chrome", "Chrome open pannu", "Open YouTube", "Open Calculator" = **2 each** (1 plan + 1 check). "Increase system volume" = **3**. "Open Chrome and navigate to YouTube" and "Chrome open panni YouTube po" = **3**. "Explain Python" = **1** | Probes 1 and 2: real orchestrator and voice session, fake desktop, scripted planner | **A lower bound.** The scripted planner always answers correctly; the real model does not (E-R06). For the two-step phrases use probe 2: in probe 1 the script wrote `done` without acting |
| E-M03 | Unit tests: **308 of 308 passed**, 19 files, 16.78 s | `npx vitest run tests/unit` | Integration tests were not run: they move the real mouse and use the GPU |
| E-M04 | Status calls made at each task start: `nvidia-smi` 159–235 ms; Ollama `/api/version` 3–5 ms warm (381 ms first); `/api/tags` 39–89 ms; `/api/ps` about 2 ms | Timed separately | A few samples. Together roughly 0.2–0.3 s |
| E-M05 | The Windows Start apps list has 212 entries; first read took 3,825 ms | PowerShell COM | PowerShell's time, not the helper's. The helper reads it faster: under 2.3 s including a launch (E-R14). The app caches it |
| E-M06 | RAM: 7,915 MB total, **714 MB available**; commit limit 31,945 MB, 12,505 MB free | Windows counters | Developer tools were open (Claude 1,513 MB, VS Code 942 MB, Memory Compression 798 MB, Chrome 340 MB, Node 310 MB) |
| E-M07 | VRAM 352 of 4,096 MB used with the model **not** loaded; GPU 40% busy; driver 621.47 | `nvidia-smi` | One snapshot |
| E-M08 | **Google Chrome has no entry in the Start apps list on this laptop.** Chrome 159.0.8154.113 is installed at `C:\Program Files\Google\Chrome\Application\chrome.exe` and registered under Windows "App Paths". The list has only Chrome web apps. Microsoft Edge is installed and also missing from the list. Neither has a Start menu shortcut; Chrome is pinned to the taskbar and desktop | Start apps list, `Get-StartApps`, both Start menu folders, App Paths key | By inspection; SPIDY itself was not launched. E-R18 shows the same failure in a real run |
| E-M09 | Recognition on a 53-phrase list: app opens mostly recognised. **Not** recognised: every volume, mute, screenshot and close phrase; "notepad thora"; "Chrome-ah thirandhu vidu"; "can you open Chrome for me" | [evidence/probe-1-result.json](evidence/probe-1-result.json) | I wrote the list for development. **It is not an accuracy figure** |
| E-M10 | The default browser for http and https is Chrome (`ChromeHTML`) | Registry `UserChoice` | |
| E-M11 | The only installed Ollama model is `qwen3.5:2b-q4_K_M`, 1.95 GB on disk; Ollama 0.40.26 | Ollama API | |

## 2. Recorded earlier in the repository

| ID | Finding | Source |
|---|---|---|
| E-R01 | Cold load 14.6 s; first text at 15.3 s | `docs/QWEN_RUNTIME_REPORT.md` |
| E-R02 | First command from cold: 10.5 s (Default), 9.5 s (Fastest) | same |
| E-R03 | Warm, short prompt: first line in 0.12–0.13 s; 93–104 tokens/s | same |
| E-R04 | Warm planning turn with a picture: first command 1.80–1.83 s, whole reply 1.92–1.97 s | same |
| E-R05 | Medians, Default / Fastest: first command 974 / 583 ms; whole reply 1,138 / 854 ms | same |
| E-R06 | Correct first command: **14 of 30** (Default), **13 of 30** (Fastest) | same |
| E-R07 | Line protocol correct in 37 of 75 (49%), against 40% for JSON and 40% for tool calls | same |
| E-R08 | **0 of 15** on open-a-channel, latest video, a question about the title, and done-when-visible | same |
| E-R09 | Changing `num_ctx` reloads the model: about 11.6 s | `docs/PHASE_0_AUDIT_REPORT.md`; `src/main/providers/ollama.ts:65` |
| E-R10 | Model VRAM 1,629 MB; 2,855 MB in use overall | `docs/QWEN_RUNTIME_REPORT.md` |
| E-R11 | With about 0.7 GB RAM free, a cold load once took **4 min 20 s** | `docs/KNOWN_LIMITATIONS.md` |
| E-R12 | Cancelling a running model reply: 1–17 ms | `docs/QWEN_RUNTIME_REPORT.md` |
| E-R13 | Speech sidecar: 981 MB RAM, 14.8 s to load | `docs/HARDWARE_PROFILE.md` |
| E-R14 | Real apps driven directly through the helper, **with no model**: open Calculator 2,275 ms, including reading the app list; cross-app 3,993 ms; document 2,409 ms. One run each. Excel was not activated | `test-results/desktop-apps.json`; `tests/integration/desktop-apps.test.ts:77-91` |
| E-R15 | Stop latency P95 about 0.88–1.06 ms | `test-results/stop-latency.json` |
| E-R16 | Reading controls through UI Automation: 316 ms (foreground), 100–169 ms (background) | `test-results/uia-watchdog.json` |
| E-R17 | Choosing the type of an instruction: Qwen 33–54% correct; rules 75% on held-out phrases | Comment in `src/main/voice/intent.ts` |
| E-R18 | Real run on 23 Dec 2026, "Open Chrome and search for Python documentation": failed with **"Open chrome: no installed app has that name"**, three times | `test-results/qwen-agent.log:96-102` (older build) |
| E-R19 | The model writes `done` in the same reply as an action 55% of the time | `docs/KNOWN_LIMITATIONS.md` |
| E-R20 | The loaded model also uses about 0.4 GB of normal RAM | `docs/REALTIME_VOICE_ARCHITECTURE.md` |

**No recorded result exists for:** the full YouTube flow (`tests/integration/youtube-flow.test.ts`), the planner trials with hints (`tests/integration/planner-trials.test.ts`), or any live-microphone run. None of these may be described as working.

## 3. Defects and gaps

Severity: **S1** safety or false reporting; **S2** wrong or failed result; **S3** speed or coverage.

| ID | Sev. | Defect | Evidence |
|---|---|---|---|
| D-01 | S1 | **Voice early start runs before the screen-and-control consent check.** It needs microphone consent on and control consent off: starting to listen checks only the microphone (`src/main/main.ts:205`). In that state "Chrome open pannu" by voice still opened Chrome | `src/main/voice/session.ts:245-248` runs before `src/main/voice/session.ts:266`; probe 2, line `VOICE, consent refused`. Shown with the real session and a fake desktop; not tried in the running app |
| D-02 | S1 | **False success.** If the model writes `done "Volume increased"` having done nothing, the task is reported as done with no check | `src/main/agent/orchestrator.ts:530-531`; probe 2, `FALSE-DONE` |
| D-03 | S1 | **False failure.** With the model down, "Open Chrome" opens Chrome but the task is reported as failed | `src/main/agent/orchestrator.ts:234`; probe 2, `MODEL-DOWN` |
| D-04 | S1 | **Wrong channel.** On another channel's Videos tab, a request for PC Doc's latest video proposes that other channel's newest video | `src/main/agent/resolve.ts:320-329`; probe 2, `WRONG-CHANNEL` |
| D-05 | S1 | The gate allows `alt+f4` and `ctrl+w` from the model without asking | `src/main/agent/decide.ts:87-104`; probe 2, `GATE` |
| D-06 | S2 | **Chrome cannot be opened by name on this laptop when it is closed**, because app lookup uses only the Start apps list | `src/main/agent/desktop-live.ts:253-258`; E-M08, E-R18 |
| D-07 | S2 | Channel name extraction is wrong for "YouTube-la PC Doc channel…" (gives "YouTube-la PC Doc"), and finds nothing in "Play PC Doc's latest video" | `src/main/agent/task-context.ts:110`; probe 2, `CHANNEL-ENTITY` |
| D-08 | S2 | Typed text is never split into clauses, so a typed multi-step command is one unparsed clause | `src/main/voice/session.ts:210-215` |
| D-09 | S2 | "Open Chrome and YouTube" is read as one control called "Chrome and YouTube" | E-M09 |
| D-10 | S2 | "Open that application" is read as a control called "application" instead of as unclear | E-M09 |
| D-11 | S3 | No volume, mute, screenshot or close-app intent. Volume is reachable only if the model writes a key press | `src/main/agent/commands.ts:10-22` |
| D-12 | S3 | Every task start waits for the status calls in E-M04, even when no model is needed | `src/main/main.ts:99-100` |
| D-13 | S3 | Every successful desktop task costs at least one planning call and one checking call | `src/main/agent/orchestrator.ts:232-260`, `src/main/agent/orchestrator.ts:527-545` |
| D-14 | S3 | Model timing is delivered by the adapter and then thrown away; no task latency is recorded | `src/main/providers/ollama.ts:98`, `src/main/agent/orchestrator.ts:330` |
| D-15 | S3 | A failed app lookup clears the app list, so the next lookup reads the whole list again | `src/main/agent/desktop-live.ts:268` |
| D-16 | S3 | Risk words over-match: "restart the video", "share market news", "open Google Pay" count as risky. Safe, but slows harmless requests | `src/main/agent/decide.ts:18-26`; probe 2, `RISK` |
| D-17 | S2 | There is no tool that reads project files, so "analyse my project" cannot be done truthfully today | No such command in `src/main/agent/commands.ts:10-22` |
| D-18 | S2 | The task context is in memory only, so "continue my last task" cannot work after a restart | `src/main/agent/task-context.ts` |

## 4. Conflicts between documents and code

The code wins in this package. No existing document was changed.

| ID | Document says | Code shows |
|---|---|---|
| C-01 | `docs/SPIDY_INTEGRATION.md`: speech-to-text is not used | `sidecars/spidy_stt_service.py` and `src/main/spidy/voice.ts` exist and are wired in |
| C-02 | A comment at `src/main/main.ts:149` says there is no speech-to-text | The same file wires `VoiceSession` |
| C-03 | `docs/PLANNER_ACCURACY_REPORT.md` is referred to in code | The file does not exist |
| C-04 | `docs/KNOWN_LIMITATIONS.md`: later model loads take 17–19 s | `docs/QWEN_RUNTIME_REPORT.md` records 14.6 s. Probably different days and builds; re-measure |
| C-05 | `C:\SPIDY-TRAINING\CLAUDE.md` says not to run Qwen inference on this laptop | This repository runs Qwen locally by design (Q-02) |

## 5. Not found

Searched: this repository and its git history, the Documents, Downloads and Desktop folders, D:, and `C:\SPIDY-TRAINING`.

| Item | Result |
|---|---|
| A "Phase 5 technical blueprint" or any DC-01…DC-06 definition | **Not found.** Only the six names in the brief exist. The definitions in this package are my proposals |
| OpenJarvis integration in this repository | **None**, only a mention in `docs/VOICE_BASELINE_REPORT.md`. A separate OpenJarvis checkout exists on this laptop |
| Hybrid RAG, Trading Engine, a Model Manager module, a tool registry, text-to-speech | **None in this repository** |
| SPIDY Brain | Archived code only; the owner has put it outside this release (`docs/SPIDY_BRAIN_INTEGRATION_REPORT.md`) |

## 6. Assumptions

| ID | Assumption | Proven by |
|---|---|---|
| A-01 | Launching Chrome through its App Paths entry works from the helper | MS2 live check |
| A-02 | YouTube's channel, Videos and watch pages expose enough through UI Automation to finish the flow | MS4 spike. Saved screens suggest it; no end-to-end run is recorded |
| A-03 | Playback can be confirmed from the player's Pause button plus a moving time value | MS4 spike |
| A-04 | A 2B model can give useful project-analysis findings when each must cite a real line | MS7 spike. The least certain item in the package |
| A-05 | The rule chain costs about the same in Electron as in Node | MS0 benchmark |
| A-06 | A free Google Colab GPU could fine-tune a 2B model | Only if training is ever approved; not checked |

## 7. Questions for the owner

None blocks MS0 to MS3. The default applies unless you say otherwise.

| ID | Question | Default used in this plan | Needed by |
|---|---|---|---|
| Q-01 | Is there a Phase 5 blueprint defining DC-01 to DC-06? If so, please share it | My definitions, from the six names | MS1 |
| Q-02 | Does the older "no Qwen on my laptop" rule in SPIDY-TRAINING still apply anywhere? | No, for this repository | MS6 |
| Q-03 | Should closing a named app or tab ask first? | No, if exactly one matches; the app's own "save changes?" prompt is never answered for you | MS3 |
| Q-04 | Does "latest video" include Shorts and live streams? | No: newest normal upload on the Videos tab | MS4 |
| Q-05 | Which folders may SPIDY read for project analysis? | None, until you pick one in a folder dialog | MS7 |
| Q-06 | Which direction should OpenJarvis connect? | OpenJarvis calls SPIDY through the existing local pipe; off by default | MS8 |
| Q-07 | May SPIDY keep a local timing log (durations and route names, never your words)? | Yes, on this laptop only, with a switch | MS0 |
| Q-08 | When memory is very low, should SPIDY ask before loading the model? | Yes, below a limit set by benchmark | MS6 |

## 8. External sources

| ID | Source | Used for | Confidence |
|---|---|---|---|
| W-01 | [Ollama FAQ](https://docs.ollama.com/faq) | `keep_alive`, unloading, parallel requests, loaded-model limits | Official. Defaults differ between versions, so this plan sets values explicitly |
| W-02 | [Chrome: changes to remote debugging switches](https://developer.chrome.com/blog/remote-debugging-port) | From Chrome 136, remote debugging is ignored for the default profile | Official |
| W-03 | [IAudioEndpointVolume](https://learn.microsoft.com/en-us/windows/win32/api/endpointvolume/nn-endpointvolume-iaudioendpointvolume), [SetMasterVolumeLevelScalar](https://learn.microsoft.com/en-us/windows/win32/api/endpointvolume/nf-endpointvolume-iaudioendpointvolume-setmastervolumelevelscalar), [Endpoint Volume Controls](https://learn.microsoft.com/en-us/windows/win32/coreaudio/endpoint-volume-controls) | Setting and reading back system volume | Official |
| W-04 | [Qwen3.5-2B model card](https://huggingface.co/Qwen/Qwen3.5-2B) | Non-thinking by default; 262,144-token native context; Apache-2.0 | Official. Its benchmark tables could not be read reliably, so **no score is quoted** |
| W-05 | [Home Assistant intent recognition](https://developers.home-assistant.io/docs/voice/intent-recognition/), [hassil](https://github.com/home-assistant/hassil) | A shipping assistant that matches sentence templates locally | Official project pages |
| W-06 | [Community report of slow local matching](https://community.home-assistant.io/t/why-prefer-handling-commands-locally-increases-the-time-from-2-5s-to-52s/947662) | A warning that badly built patterns can take tens of seconds | One user's report |
| W-07 | YouTube channel feed, e.g. [ghacks](https://www.ghacks.net/2022/08/01/how-to-subscribe-to-youtube-rss-feeds-without-third-party-services/); [report of 404 errors](https://discuss.ai.google.dev/t/youtube-rss-feed-endpoint-returns-404-errors/113379) | A possible cross-check of the latest video | **No official YouTube documentation found.** Not relied on |

**Not confirmed by any source:** a direct comparison of embedding-based "semantic routers" with rules. The rejection of that option rests on this laptop's limits and the one-model rule, not on a published benchmark.
