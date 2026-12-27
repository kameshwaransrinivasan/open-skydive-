# Build and install

_Updated for 0.3.0 (27 December 2026)._

## Install

Build the installer (below), then run `release\SPIDY-COMPUTER-Setup-0.3.0.exe`. It installs for your user without administrator rights. The installer is **not code-signed**, so SmartScreen will warn: choose *More info* → *Run anyway*, but only if you built it yourself.

On first start, Slipstream's settings, sessions, investigations and rebuilds are copied over. Nothing is moved or deleted, and the installed REA and Craft engines are reused. Every saved model that is not Qwen3.5-2B in Ollama on this computer (Gemini, LM Studio, Qwen3-VL, any remote address) is removed from the settings, and a notice lists them once. Keys saved for them by earlier versions stay in Windows Credential Manager; delete them there if you no longer need them.

### The model

1. Install Ollama from ollama.com.
2. Run `ollama pull qwen3.5:2b-q4_K_M` (about 1.9 GB; recommended for a 4 GB graphics card), or use *Download* in Settings › Model, which does the same through Ollama.
3. In **Settings › Model**: the Ollama tag (only `qwen3.5:2b` quantizations are offered) and the Ollama address (this computer only; empty means `http://127.0.0.1:11434`). *Test the model* shows what really worked (text, pictures, tools). Context, longest answer and the idle unload time can be changed; the defaults are 8192 tokens, 512 tokens and 2 minutes.

### Then

1. **Settings › Privacy**: allow screen and control. Allow the microphone only if you want the wake word.
2. **Settings › Voice**: turn the wake word on if you want it. It needs the existing `C:\SPIDY-WakeWord` folder with its `.venv`; without it, Settings says the engine is not installed. There are no spoken instructions (no speech-to-text).
3. Press **Ctrl+Shift+Space** (or say "Hey Spidy") and type what you want done.

The installer contains no Python, models or audio, and no speech-to-text service (checked by `scripts/check-installer.mjs`).

Uninstalling keeps `%APPDATA%\SPIDY COMPUTER`.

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
npm test                                     unit tests, no desktop use, no model needed
npx vitest run tests/integration/ui.test.ts tests/integration/rea.test.ts tests/integration/routing.test.ts
npx vitest run tests/integration/desktop.test.ts   MOVES THE REAL MOUSE (~15 s); waits until the computer is idle
npm run test:stop                            stop latency; moves the real mouse
set SLIPSTREAM_CRAFT=1 && npx vitest run tests/integration/craft.test.ts   builds with the local Qwen3.5-2B; slow
```

The full agent suites also move the mouse and need Ollama with Qwen3.5-2B. Only the test window (agent suite) or Notepad and Chrome (Qwen suite) are used; results are read back independently of SPIDY.

```
set SLIPSTREAM_OLLAMA=http://127.0.0.1:11434
npx vitest run tests/integration/agent.test.ts --testTimeout 95000
npx vitest run tests/integration/qwen-agent.test.ts      results in test-results/qwen35-agent.json
```

`SLIPSTREAM_MODEL` may name another `qwen3.5:2b` quantization; anything else is refused. Without `SLIPSTREAM_OLLAMA`, the agent suite runs only its two screen tests.
