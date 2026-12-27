# Build and install

## Install

Run `release\SPIDY-COMPUTER-Setup-0.2.0.exe` (122 MB). It installs for your user without administrator rights. The installer is **not code-signed**, so SmartScreen will warn: choose *More info* → *Run anyway*, but only if you built it yourself.

On first start, Slipstream's settings, sessions, investigations and rebuilds are copied over. Nothing is moved or deleted, and the installed REA and Craft engines are reused. Models from removed providers (OpenAI, Anthropic, OpenRouter, compatible) are dropped and listed once.

Then set it up:

1. **Settings › Models**: choose *Add Gemini* and paste your key. Press *Find models*, pick a model from Google's own list (SPIDY does not choose one), then press *Test connection* (it shows streaming, pictures, tools and JSON as they really behaved) and *Save*. *Check Live API* tries Gemini's Live models. Ollama and LM Studio can be added the same way later.
2. **Settings › Privacy**: allow screen, control and, for voice, microphone.
3. **Settings › Voice**: choose the microphone. Turn on noise cancellation and the wake word if you want them.
4. Press **Ctrl+Shift+Space**, or say **"Hey Spidy"**.

Voice needs the existing `C:\SPIDY-STT` and `C:\SPIDY-WakeWord` folders with their `.venv`. The installer contains no Python, models or audio (checked by `scripts/check-installer.mjs`).

Uninstalling keeps `%APPDATA%\SPIDY COMPUTER` and the keys. Remove models in Settings first to delete their keys.

### Local models

- **Ollama**: install from ollama.com, then run `ollama pull qwen3-vl:2b-instruct` (or another vision model of 4B or less), then *Add Ollama* in Settings.
- **LM Studio**: install it, load a vision model, start its local server (port 1234), then *Add LM Studio*.

## Build

Needs Windows 10 or 11 and Node 24. The helper uses the C# compiler that comes with Windows.

```
npm install
npm run native        spidy-helper.exe and the test window (spidy-fixture.exe)
npm start             run from source
npm run dist          release\SPIDY-COMPUTER-Setup-<version>.exe
node scripts/check-installer.mjs   install, start, second start and uninstall the built installer, in a temp folder
```

## Test

```
npm run typecheck
npm test                                     unit tests (75), no desktop use
npm run test:sidecars                        Parakeet and wake word on the owner's saved recordings; no microphone
npx vitest run tests/integration/ui.test.ts tests/integration/rea.test.ts
npx vitest run tests/integration/desktop.test.ts   MOVES THE REAL MOUSE (~15 s); waits until the computer is idle
set SLIPSTREAM_CRAFT=1 && npx vitest run tests/integration/craft.test.ts   uses the coding agent's plan, ~2 min
```

The full agent suite also moves the mouse. It uses the Gemini model saved in Settings › Models: a temporary copy of the key is made and deleted afterwards, and only the test window is shown to the model. Without a model, only its two screen tests run.

```
npx vitest run tests/integration/agent.test.ts --testTimeout 95000
```

A local server can be used instead: `set SLIPSTREAM_OLLAMA=http://127.0.0.1:11434` and `set SLIPSTREAM_MODEL=<model name>`.

## Check Gemini

After the key is saved in Settings: `npx vitest run tests/integration/gemini-live.test.ts`. The key is read from Credential Manager inside the test and never printed. Results are written to `test-results/gemini-live.json`.

By hand:

Press *Find models* in Settings, then *Test connection* and *Check Live API*. Then set *Model speed* to Fastest and run a short task.
