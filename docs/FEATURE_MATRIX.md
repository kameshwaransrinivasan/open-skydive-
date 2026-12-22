# Feature matrix

As of 22 December 2026, version 0.1.2. *Installed app* means checked by hand in the installed program.

**VERIFIED**: worked for real on this computer (real screen, input, engine or model). **TESTED**: automated tests pass, but against a stand-in for the real service. **IMPLEMENTED**: built, not proven. **BLOCKED**: something outside the code is missing.

| Feature | Status | Implementation evidence | Test evidence |
|---|---|---|---|
| Skydive UI | TESTED | `src/ui/panel.tsx`, `ui.css`, measured from OpenAI's demo | Both themes photographed and inspected. Never compared side by side with the real product, which was not available here. |
| Floating interface | VERIFIED | `main.ts` (panel, tray, shortcut), `overlay.tsx` | `ui.test.ts`: shortcut changes at once and survives a restart. Dragging the panel and tray clicks were not automated. |
| Text interaction | VERIFIED | `orchestrator.ts` | `agent.test.ts`: typed words lead to a real click with a real model. Installed app: "Type Hello World in Notepad" put exactly that text there |
| Voice interaction | TESTED | `voice.ts`, `capture.ts`, offline speech in `Helper.cs` | `voice.test.ts`, and `agent.test.ts` from speech to a real click, using **synthesised speech**. **A real microphone was not tested.** |
| Live screen capture | VERIFIED | `capture.ts`, `desktop-live.ts` | `agent.test.ts`: password box black, own panel absent, one-app picture |
| Real-time observation | VERIFIED, with a limit | Open stream, change detection, settling | Used by every live task. Models receive one sampled frame per step, not video. |
| Mouse execution | VERIFIED | `Helper.cs` | `desktop.test.ts` against a real window |
| Keyboard execution | VERIFIED | `Helper.cs` | `desktop.test.ts`: Unicode text and shortcuts |
| Task orchestration | VERIFIED for short tasks | `orchestrator.ts` | `agent.test.ts` with a 2B local model. Installed app: "Open Notepad". A small model sometimes repeats a step and gives up; long tasks were not tried. |
| Interrupt system | VERIFIED | Epochs, input hooks | Stop in 3 ms, takeover, Esc twice, held button released. Installed app: Stop and Esc twice each ended typing partway. **A person moving a physical mouse was not tested.** |
| Screen annotations | VERIFIED | `overlay.tsx` | `agent.test.ts`: the right control outlined, nothing clicked. Installed app: Notepad's File menu outlined and left closed |
| API provider system | VERIFIED | `providers/`, settings | `ui.test.ts`: key only in Credential Manager; `providers.test.ts` |
| OpenAI API | BLOCKED: no key | `providers/openai.ts` | Tested against a local stand-in only |
| Anthropic API | BLOCKED: no key | `providers/anthropic.ts` | Tested against a local stand-in only |
| Gemini API | BLOCKED: no key | `providers/gemini.ts` | Tested against a local stand-in only |
| OpenRouter | BLOCKED: no key | `providers/openai.ts` | Tested against a local stand-in only |
| Local model support | VERIFIED (Ollama) | `providers/ollama.ts` | `agent.test.ts`, `rea.test.ts`. LM Studio uses the OpenAI-compatible adapter and was not run. |
| REA integration | VERIFIED | `engines/rea.ts` | `rea.test.ts`: a real program and a real page, with evidence. Installed app: one investigation, every evidence id found in the bundle |
| Craft Anything integration | VERIFIED on two small pages | `engines/craft.ts` | `craft.test.ts`: study, build, pause, resume, check, preview. Installed app: a second page, about 100% alike, 3 of 3 claims |
| Security engine | VERIFIED for the cases tested | `decide.ts`, helper guards | `decide.test.ts`; live refusal and confirmation. Matches English words, so it cannot catch everything. |
| Windows installer | VERIFIED, unsigned | `package.json` | `scripts/check-installer.mjs`; installed by hand, then upgraded to 0.1.1 and 0.1.2 with settings and engines kept |

To clear the four blocked rows, follow *Check a cloud provider* in `BUILD_AND_INSTALL.md`.
