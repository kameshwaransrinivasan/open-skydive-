# SPIDY COMPUTER

A Windows desktop agent in the SPIDY ecosystem. Type a request, in Tamil, Tanglish or English. SPIDY COMPUTER looks at your screen, plans, and works with the real mouse and keyboard. Its only model is **Qwen3.5-2B**, run by Ollama on this computer.

- **One local model.** Qwen3.5-2B (`qwen3.5:2b-q4_K_M` by default) through Ollama at a local address (127.0.0.1, localhost or [::1]). Nothing is sent to a cloud model, and there is no fallback or second model. Settings from older versions that name other models (Gemini, LM Studio, Qwen3-VL and others) are removed at start-up, and you are told which.
- **Typed instructions only.** There is no speech-to-text, because Qwen3.5-2B takes text and pictures but no audio. The optional wake word ("Spidy" / "Hey Spidy", from `C:\SPIDY-WakeWord`) is a keyword spotter: it only opens the panel and produces no text.
- **Works in your apps.** A small panel opens with Ctrl+Shift+Space or the wake word. With Keep Focus you can keep typing to it while it works.
- **You stay in control.** Move the mouse or type to take over; it resumes when you stop. Esc twice, Stop, Ctrl+Alt+Backspace, or typing "stop / niruthu / நிறுத்து" ends the task. It asks before sending, deleting, paying, submitting web forms and similar steps.
- **Shows instead of doing.** Ask "show me where…" or "…enga irukku?" and it draws on the screen (boxes, circles, arrows, labels, steps, in the colours you ask for) without clicking.
- **Checks its work.** When it has acted, Qwen3.5-2B looks at the final screen before the task counts as done; if that check does not say yes, the answer says so.
- **Remembers preferences** (text only, never secrets), but only when you ask it to. You can edit or reset them.
- **Studies and rebuilds software** with [REA](https://github.com/morluto/rea) and [Craft Anything](https://github.com/storytold/craft-anything). You ask for this in Work, in your own words. Craft Anything builds with the same local Qwen3.5-2B. There are no separate pages; see [the UI scope audit](docs/UI_SCOPE_AUDIT.md).
- **Reachable by the SPIDY assistant** over a local, token-protected pipe.

> **Status.** See [the acceptance matrix](docs/82_FEATURE_ACCEPTANCE_MATRIX.md) for the state of each of the 82 features, and [the test report](docs/TEST_REPORT.md). Features that need speech-to-text are BLOCKED by design.

## Install and build

See [Build and install](docs/BUILD_AND_INSTALL.md). Needs Windows 10 or 11 and Node 24 to build, and [Ollama](https://ollama.com) with `qwen3.5:2b-q4_K_M` to run tasks. The wake word needs the existing SPIDY-WakeWord folder.

```
npm install
npm run native     # native helper, built with the C# compiler included in Windows
npm start          # run from source
npm test           # unit tests
npm run dist       # release\SPIDY-COMPUTER-Setup-<version>.exe
```

Some integration tests move the real mouse. Read [the test section](docs/BUILD_AND_INSTALL.md#test) first.

## Documentation

| | |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) · [Architecture report](docs/ARCHITECTURE_REPORT.md) · [Model compatibility](docs/MODEL_COMPATIBILITY_REPORT.md) · [Wake word](docs/WAKEWORD_INTEGRATION.md) | How it is built |
| [82-feature acceptance matrix](docs/82_FEATURE_ACCEPTANCE_MATRIX.md) · [Test plan](docs/TEST_PLAN_ALL_82.md) · [Test report](docs/TEST_REPORT.md) | What is proven |
| [Skydive reference audit](docs/SKYDIVE_REFERENCE_AUDIT.md) | The behaviour it follows, and the differences |
| [SPIDY integration](docs/SPIDY_INTEGRATION.md) · [REA](docs/REA_INTEGRATION.md) · [Craft Anything](docs/CRAFT_ANYTHING_INTEGRATION.md) | Integrations |
| [Security and privacy](docs/SECURITY_AND_PRIVACY.md) · [Windows compatibility](docs/WINDOWS_COMPATIBILITY.md) | Safeguards and limits |
| [Graphify analysis](docs/GRAPHIFY_ARCHITECTURE_ANALYSIS.md) · [Implementation plan](docs/IMPLEMENTATION_PLAN.md) · [Release notes](docs/RELEASE_NOTES.md) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md) | Development |

Documents for earlier versions (Gemini, Qwen3-VL, speech-to-text) are in [docs/archive](docs/archive/README.md).

## Layout

- `src/main`: main process, agent, providers (Ollama only), engines; `src/main/spidy` holds the wake word, memory, language and the SPIDY link
- `src/ui`: panel, overlay, workspace
- `sidecars`: the Python host for the SPIDY wake-word engine
- `native`: C# helper for input, accessibility and keys
- `tests`, `scripts`, `docs`

SPIDY COMPUTER follows the publicly observable behaviour of OpenAI's Skydive. It is not made or endorsed by OpenAI.
