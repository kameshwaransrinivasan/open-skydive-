# Slipstream

A Windows desktop agent. Type or speak a request, and it looks at your screen, plans, and works with the real mouse and keyboard, using the AI model you choose.

- **Works in your apps.** A small panel opens with Ctrl+Shift+Space.
- **You stay in control.** Move the mouse to take over. Esc twice, Stop, or saying "stop" ends the task. It asks before sending, deleting or paying.
- **Shows instead of doing.** Ask "show me where…" and it draws on the screen without clicking.
- **Your choice of model.** OpenAI, Anthropic, Gemini, OpenRouter, OpenAI-compatible servers, or Ollama on your own computer. Keys are kept in Windows Credential Manager.
- **Studies and rebuilds software.** Uses [REA](https://github.com/morluto/rea) to investigate programs and websites, and [Craft Anything](https://github.com/storytold/craft-anything) to rebuild them.

> **Early version.** The four cloud providers have not been tried with real keys yet, and the installer is not signed. [The feature matrix](docs/FEATURE_MATRIX.md) says what is proven and what is not.

## Install

Installers are too large for the repository, so they are published under Releases when available. Otherwise build one as below. Then follow [Build and install](docs/BUILD_AND_INSTALL.md).

## Build

Needs Windows 10 or 11 and Node 24.

```
npm install
npm run native     # the native helper, built with the C# compiler included in Windows
npm start          # run from source
npm test           # unit tests
npm run dist       # installer in release\
```

Some integration tests move the real mouse. Read [the test section](docs/BUILD_AND_INSTALL.md#test) before running them.

## Documentation

| | |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | How it is built, and why |
| [Build and install](docs/BUILD_AND_INSTALL.md) | Installing, building, testing |
| [Feature matrix](docs/FEATURE_MATRIX.md) | Status and evidence for each feature |
| [Test report](docs/TEST_REPORT.md) | Results, bugs found, what was not tested |
| [Integration report](docs/INTEGRATION_REPORT.md) | Skydive, Freefall, REA and Craft Anything |
| [Security and privacy](docs/SECURITY_AND_PRIVACY.md) | What leaves the computer, and the safeguards |
| [Windows compatibility](docs/WINDOWS_COMPATIBILITY.md) | Supported versions and limits |
| [Implementation plan](docs/IMPLEMENTATION_PLAN.md) | Phases and next steps |
| [Release notes](docs/RELEASE_NOTES.md) | Changes |
| [Third-party notices](docs/THIRD_PARTY_NOTICES.md) | Licences |

## Layout

`src/main` main process, agent, model providers, engines · `src/ui` panel, overlay, workspace · `native` C# helper for input, accessibility, speech and keys · `tests` · `scripts` · `docs`

Slipstream follows the observable behaviour of OpenAI's Skydive. It is not made or endorsed by OpenAI.
