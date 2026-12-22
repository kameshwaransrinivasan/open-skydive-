# Build and install

## Install

Run `release\Slipstream-Setup-0.1.2.exe`. It installs for your user and needs no administrator rights. The installer is **not code-signed**, so Windows SmartScreen will warn; choose *More info*, then *Run anyway*, only if you built it or trust where it came from.

First start: in **Settings → Models** connect a model and press *Test connection*; in **Settings → Privacy** allow the screen and control; then press Ctrl+Shift+Space. For the Reverse Engineer and Rebuild pages, install the engines in **Settings → Engines** (about 650 MB on disk).

Uninstalling keeps `%APPDATA%\Slipstream`, `%LOCALAPPDATA%\Slipstream` and the keys in Credential Manager. Remove models in Settings first to delete their keys.

## Build

Needs Windows 10 or 11 and Node 24. The native helper uses the C# compiler that comes with Windows.

```
npm install
node node_modules/electron/install.js     (only if npm skipped install scripts)
node node_modules/esbuild/install.js      (same)
npm run native        build the helper and the test window
npm start             run from source
npm run dist          installer in release\
```

## Test

```
npm run typecheck
npm test                                        unit tests, no desktop use
npx vitest run tests/integration/ui.test.ts tests/integration/voice.test.ts tests/integration/rea.test.ts
npx vitest run tests/integration/desktop.test.ts   MOVES THE REAL MOUSE for about 15 seconds
```

The full agent test also moves the real mouse, and needs Ollama with a vision model:

```
set SLIPSTREAM_OLLAMA=http://127.0.0.1:11434
set SLIPSTREAM_MODEL=qwen3-vl:2b
npx vitest run tests/integration/agent.test.ts --testTimeout 95000
```

The real rebuild test uses your coding agent's plan: `set SLIPSTREAM_CRAFT=1`, then `npx vitest run tests/integration/craft.test.ts`.

## Check a cloud provider

No API keys were available during development. To check OpenAI, Anthropic, Gemini or OpenRouter: add the model in Settings with your key, press *Find models*, then *Test connection*. The test asks for a text reply, shows the model a red and blue picture, and asks it to call a tool; the abilities listed afterwards are what it really did. Then open Notepad and ask: "Type hello world in Notepad".
