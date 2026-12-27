# SPIDY COMPUTER

A Windows desktop agent in the SPIDY ecosystem. Type or speak a request, in Tamil, Tanglish or English. SPIDY COMPUTER looks at your screen, plans, and works with the real mouse and keyboard, using the model you choose.

- **Voice on this computer.** Parakeet Tamil Kili speech recognition from `C:\SPIDY-STT` shows live partial text while you speak. "Hey Spidy" from `C:\SPIDY-WakeWord` opens listening. Noise cancellation and mute are separate switches.
- **Works in your apps.** A small panel opens with Ctrl+Shift+Space or the wake word. With Keep Focus you can keep typing to it while it works.
- **You stay in control.** Move the mouse or type to take over; it resumes when you stop. Esc twice, Stop, Ctrl+Alt+Backspace, or saying "stop / niruthu / நிறுத்து" ends the task. It asks before sending, deleting or paying.
- **Shows instead of doing.** Ask "show me where…" or "…enga irukku?" and it draws on the screen without clicking.
- **Gemini, Ollama or LM Studio.** Nothing else. It never switches between cloud and local by itself. The Gemini key is kept in Windows Credential Manager.
- **Remembers preferences** (text only, never secrets). You can edit or reset them.
- **Studies and rebuilds software** with [REA](https://github.com/morluto/rea) and [Craft Anything](https://github.com/storytold/craft-anything). You ask for this in Work, in your own words. There are no separate pages; see [the UI scope audit](docs/UI_SCOPE_AUDIT.md).
- **Reachable by the SPIDY assistant** over a local, token-protected pipe.

> **Status.** 26 of 82 features are VERIFIED on this computer, 49 are TESTED, 5 IMPLEMENTED and 2 BLOCKED. Most of the TESTED ones wait only for a model to be installed, or for a physical test by you. See [the acceptance matrix](docs/82_FEATURE_ACCEPTANCE_MATRIX.md) and [the test report](docs/TEST_REPORT.md).

## Install and build

See [Build and install](docs/BUILD_AND_INSTALL.md). Needs Windows 10 or 11 and Node 24 to build. For voice, the existing SPIDY-STT and SPIDY-WakeWord folders are needed.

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
| [Architecture](docs/ARCHITECTURE.md) · [Model architecture](docs/MODEL_ARCHITECTURE.md) · [STT](docs/STT_ARCHITECTURE.md) · [Wake word](docs/WAKEWORD_INTEGRATION.md) | How it is built |
| [82-feature acceptance matrix](docs/82_FEATURE_ACCEPTANCE_MATRIX.md) · [Test report](docs/TEST_REPORT.md) · [Resource benchmark](docs/RESOURCE_BENCHMARK.md) | What is proven |
| [Skydive reference audit](docs/SKYDIVE_REFERENCE_AUDIT.md) | The behaviour it follows, and the differences |
| [SPIDY integration](docs/SPIDY_INTEGRATION.md) · [REA](docs/REA_INTEGRATION.md) · [Craft Anything](docs/CRAFT_ANYTHING_INTEGRATION.md) | Integrations |
| [Security and privacy](docs/SECURITY_AND_PRIVACY.md) · [Windows compatibility](docs/WINDOWS_COMPATIBILITY.md) | Safeguards and limits |
| [Graphify analysis](docs/GRAPHIFY_ARCHITECTURE_ANALYSIS.md) · [Implementation plan](docs/IMPLEMENTATION_PLAN.md) · [Release notes](docs/RELEASE_NOTES.md) · [Third-party notices](docs/THIRD_PARTY_NOTICES.md) | Development |

## Layout

- `src/main`: main process, agent, providers, engines; `src/main/spidy` holds voice, wake word, memory, language and the SPIDY link
- `src/ui`: panel, overlay, workspace
- `sidecars`: Python hosts for the SPIDY engines
- `native`: C# helper for input, accessibility and keys
- `tests`, `scripts`, `docs`

SPIDY COMPUTER follows the publicly observable behaviour of OpenAI's Skydive. It is not made or endorsed by OpenAI.
