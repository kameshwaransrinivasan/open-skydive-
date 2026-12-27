# Architecture report: SPIDY COMPUTER 0.3.0 (Qwen3.5-2B only)

Approved by the team lead on 27 December 2026, after the Phase 0 audit (`PHASE_0_AUDIT_REPORT.md`). Code: branch `qwen35-migration`.

## 1. Runtime model: one model, on this computer

| Item | Decision | Where |
|---|---|---|
| Model | Qwen3.5-2B (`Qwen/Qwen3.5-2B`), Ollama tag `qwen3.5:2b-q4_K_M` (1.9 GB: 1.3 GB weights, 0.67 GB vision projector). Ollama reports `qwen35` architecture, 1.9B parameters, capabilities completion, vision, tools and thinking (thinking on by default). | `providers/index.ts` (`QWEN_TAG`, `isQwen35_2b`) |
| Runtime | Ollama 0.40.26, its native `/api/chat` with streaming | `providers/ollama.ts` |
| Enforcement | `assertQwen` refuses any other kind, any model that is not a `qwen3.5:2b` tag, and any non-localhost address. `store.migrate` removes other model entries at start. Settings › Model offers only Qwen3.5-2B tags. | `providers/index.ts`, `store.ts`, `ui/settings.tsx` |
| No fallback | The fallback model and the second checking model are deleted. A model error ends the task and says what to do. | `agent/orchestrator.ts` |
| Thinking | `think: false` on every request. `StreamGuard` also drops anything inside `<think>…</think>`, so text the model only considered can never become a command. Ollama's `message.thinking` field is never read. | `providers/guard.ts`, `ollama.ts` |
| Bounded generation | At most 400 output tokens per plan and 60 per check. The guard ends the stream on the same line 3 times, a line over 1200 characters or more than 6000 characters, then aborts the HTTP request so the GPU stops. | `guard.ts`, `ollama.ts` |
| Sampling | The model card's values for non-thinking vision work: temperature 0.7, top_p 0.8, top_k 20, presence_penalty 1.5. They will be adjusted from the Phase 1 measurements. | `ollama.ts` `SAMPLING` |
| Memory on 4 GB VRAM / 8 GB RAM | One request at a time per server, context 4096 by default (settable), keep-alive 2 min, recovery from out-of-memory (unload, wait, retry once). Pictures are sent at 1024 px on the long edge. | `ollama.ts`, `main.ts` |
| Cancellation | AbortController through `request()`. Stop, a new instruction, a takeover or the loop guard ends the stream. | `providers/http.ts`, `orchestrator.ts` |
| Video | Ollama has no video input for this model. The screen goes in as sampled frames (pictures), one per planning step, and SPIDY never claims continuous watching. | `desktop-live.ts`, `orchestrator.ts` |

## 2. Execution loop

**OBSERVE**
- Read the window list and the UI Automation controls (C# helper).
- Take one screen frame (live capture stream), on the chosen display.
- Number the controls on the copy of the frame sent to the model.

**UNDERSTAND and PLAN**
- Qwen3.5-2B gets the task, the person's follow-ups, the numbered control list, the tagged picture, the frame time and the recent results.
- It streams command lines.

**VALIDATE**
- Each line is parsed the moment it ends.
- `gate()` allows it, asks the person (pre-action pause), or refuses it.

**EXECUTE**
- The helper performs SendInput or UI Automation actions, tagged with the epoch.
- Positions are re-read just before each click.

**OBSERVE AGAIN**
- Wait for the screen to settle and measure how much it changed.
- A large change marks the rest of the plan as stale.

**VERIFY**
- Before "done" is accepted for work that changed something, Qwen3.5-2B looks at the screen again and answers YES or NO.
- An error or an unclear answer is reported as "not confirmed", never as success.

### Early action
Actions start while the model is still writing (line-level streaming). Sensitive actions always stop at `gate()` for the person's approval, however early they come. Early action driven by speech-to-text is gone.

### Steering
- A new instruction during a task joins the same session: it aborts the current model stream and helper action, and appears in the next turn.
- Moving the mouse or using the keyboard pauses the agent while it observes, thinks or acts. Auto-resume after a quiet time can be configured.
- "continue" resumes; "stop", Esc twice, the stop shortcut, the tray or the panel button stops.

## 3. Screen understanding and marking

| Concern | Design | Owner |
|---|---|---|
| Capture | Live desktop stream, one sampled frame per step, password fields blacked out, never written to disk | Agent 3: `ui/capture.ts`, `agent/desktop-live.ts` |
| Monitor | `Settings.displayId`; null = the monitor of the active window. `displays()` lists rect, scale and rotation. | Agent 3; settings by the team lead |
| Set-of-marks | `observe({ mark })`: the listed controls (`prompt.listed`, at most 45) get yellow numbered tags on the model's copy of the picture only. `Frame.marked` records which ones. | Agent 3 / team lead |
| Grounding | The model names `#N`. The rectangle comes from Windows UI Automation, never from a guess. Drawings by raw coordinates are refused, and when nothing has a number the model must ask. | `orchestrator.draw()` |
| Time | Each turn says "Screen seen at HH:MM:SS, N s into the task" | `prompt.turnPrompt` |
| Overlay | One transparent, click-through, capture-excluded window per display. Circle, box, arrow, label and numbered step. Colours per drawing (`circle #3 "File" red`, `text white bg black`) or the person's Look settings. | Agent 3: `ui/overlay.tsx` |
| Clear | Panel › Clear… › Drawings, Pointers, Notes or All; the model's `clear` | `ui/panel.tsx`, `main.ts` |
| Coordinates | Physical pixels throughout (helper is Per-Monitor-V2 DPI aware). Frame region offset and scale; negative-origin monitors work. Electron reports rotated bounds already. | `orchestrator.point()`, `desktop-live.ts` |

## 4. Safety boundaries (`agent/decide.ts`)
- **Refused:**
  - password fields;
  - non-fields used as fields;
  - dangerous shortcuts (Win+R, Win+X, Win+L, Ctrl+Alt+Del);
  - any action in guide mode;
  - unknown URL schemes;
  - leaving the one allowed app.
- **Asks first** (every rule below):
  - sending, posting, sharing, deleting, paying, signing in or accepting terms, judged by the control's name in English, Tamil or Tanglish;
  - warning dialogs;
  - terminal commands;
  - Enter in messaging apps;
  - Shift+Delete;
  - Delete in Explorer or messaging apps;
  - starting a rebuild.
- **Asks first, added in 0.3.0** (closing B1–B5):
  - a click by position with no named control under it;
  - a drag with an unnamed end;
  - Enter, or typed text ending in Enter, in a browser field that is not an address or search box ("may submit a web form");
  - Ctrl+Enter, Alt+S and Ctrl+Shift+Enter;
  - Ctrl+D and Ctrl+Del in messaging apps and browsers;
  - typed card, ID or IBAN-like numbers the person did not give;
  - web addresses whose site the person did not name;
  - mailto addresses;
  - REA investigations of websites.
- **Approval:** a Yes/No card in the panel. No answer in 60 s counts as No. Stop counts as No.
- **Priority:** the person's input always wins. Their input cancels the action in progress inside the helper before the next injected event.

## 5. Privacy
- **Nothing leaves the computer.** The model is localhost-only, enforced in code, and REA and Craft use the same local model. There is no telemetry.
- **Screen:**
  - Pictures live in memory only.
  - Password fields are blacked out.
  - If the controls cannot be read, no picture of that window is sent.
  - SPIDY's own windows are left out of the capture.
- **Microphone:** used by the wake word only, a keyword spotter with no transcript. Audio is never stored.
- **History:** sessions keep text only. *Keep session history* can be turned off, in which case they stay in memory only. Delete them under Sessions.
- **Memory:** text facts the person asked for, editable and resettable.
- **Consent:** see the screen, control the mouse and keyboard, and the microphone (wake word) are separate switches. Turning one off stops what uses it.

## 6. SPIDY ecosystem
- **REA:** a pinned npm install, run through its MCP server. An investigation inside a Work task uses Qwen3.5-2B to choose tools and explain them, with every claim citing evidence ids.
- **Craft Anything 0.7.0:** its builder is the backend `SPIDY Qwen3.5-2B` (`openai_compatible`, `http://127.0.0.1:11434/v1`, `qwen3.5:2b-q4_K_M`) in SPIDY's private Craft settings. Other backends there are turned off. Study → Build → Check → Ready runs inside Work.
- **SPIDY link:** a local named pipe with a token, for the main SPIDY assistant, which has its own voice. Its requests pass the same checks as the person's own.
- **Graphify:** for development only (`graphify-out/`). It is not part of the product.

## 7. Interface
- **Navigation:** Work, Sessions and Settings, plus the floating panel and the overlay.
- **Settings:** Model, Privacy (consent, monitor, one-app, pictures, history), Voice (honest status: no spoken instructions; wake word), Control, Memory, Look and Integrations.
- **Removed:** the provider picker, API keys, Gemini Live checks, the microphone button, noise cancellation and the speech engine folder setting.

## 8. Module ownership (Phase 2)
| Owner | Files |
|---|---|
| Team lead | `providers/*`, `agent/{orchestrator,prompt,commands,decide}.ts`, `main.ts`, `store.ts`, `shared/*`, `engines/*`, `spidy/*`, `ui/{panel,settings,workspace}.tsx`, packaging |
| Agent 2, Qwen runtime | `docs/MODEL_COMPATIBILITY_REPORT.md`, measurement scripts |
| Agent 3, vision and overlay | `ui/capture.ts`, `ui/overlay.tsx`, `agent/desktop.ts`, `agent/desktop-live.ts` |
| Agent 4, Windows automation | `native/Helper.cs`, `src/main/helper.ts`, `tests/integration/stop-latency.test.ts` |
| Agent 5, safety and QA | `tests/**` (except the stop-latency test), `docs/82_FEATURE_ACCEPTANCE_MATRIX.md` |

## 9. Known limits of this design
- **The model is small.** A 2B model plans multi-step desktop tasks weakly. Single-picture questions and pointing work much better.
- **No voice input:** spoken instructions are BLOCKED; see the matrix.
- **One frame per step:** the screen is understood one frame per planning step, not continuously.
- **Untested hardware cases:** several monitors, rotation and mixed scaling are reasoned from the code but have not been tested on hardware.
