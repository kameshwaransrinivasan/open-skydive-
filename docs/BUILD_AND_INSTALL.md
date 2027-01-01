# Build and install

_Updated for 0.3.0 (27 December 2026); voice, wake word and test sections corrected 28 December 2026 to match the source (Parakeet STT was used then; since 1 January 2027 it is TinyASR, see below; REA, Craft Anything and Text-to-Speech are not part of the app; SPIDY Brain is deferred)._

## Install

Build the installer (below), then run `release\SPIDY-COMPUTER-Setup-0.3.0.exe`. It installs for your user without administrator rights. The installer is **not code-signed**, so SmartScreen will warn: choose *More info* → *Run anyway*, but only if you built it yourself.

On first start, Slipstream's settings and sessions (and its old `investigations` and `rebuilds` folders, which this version no longer uses) are copied over (`store.ts` `adoptOld`). Nothing is moved or deleted. REA and Craft Anything are not part of SPIDY COMPUTER any more (`docs/REA_CRAFT_REMOVAL.md`). Every saved model that is not Qwen3.5-2B in Ollama on this computer (Gemini, LM Studio, Qwen3-VL, any remote address) is removed from the settings, and a notice lists them once. Keys saved for them by earlier versions stay in Windows Credential Manager; delete them there if you no longer need them.

### The model

1. Install Ollama from ollama.com.
2. Run `ollama pull qwen3.5:2b-q4_K_M` (about 1.9 GB; recommended for a 4 GB graphics card), or use *Download* in Settings › Model, which does the same through Ollama.
3. In **Settings › Model**: the Ollama tag (only `qwen3.5:2b` quantizations are offered) and the Ollama address (this computer only; empty means `http://127.0.0.1:11434`). *Test the model* shows what really worked (text, pictures, tools). Context, longest answer and the idle unload time can be changed; the defaults are 8192 tokens, 512 tokens and 2 minutes.

### Then

### Voice (TinyASR, since 1 January 2027)

Speech is recognised by SPIDY's own native engine `spidy-asr.exe` (Rust, WASAPI microphone, TinyASR `ta-te-kn-ml` Tamil model, Apache-2.0). `node scripts/build-native.mjs` builds it with `cargo build --release --locked` (install Rust stable with rustup first); `--skip-asr` skips it. The model and VAD files are committed in `resources/models/tinyasr/` and checked against `manifest.json` (size and SHA-256) before every load; a mismatch stops the engine. The installer carries the exe and the model. No Python is used, and `C:\SPIDY-STT` is not needed (its recordings are read only by some integration tests). Audio is never written to disk. Responses are shown as text: **Text-to-Speech is intentionally excluded.**

### Then

1. **Settings › Privacy**: allow screen and control, and the microphone if you want to speak to SPIDY.
2. **Settings › Voice**: check that the speech engine is found and the microphone name matches (default `Realtek`). Turn the wake word on if you want it: "Spidy" / "Hey Spidy" is spotted in the STT transcript (there is no separate wake-word engine on this computer), and the words after it are kept. *Start safe steps while I am still speaking* lets SPIDY open an app or a site you named before you finish.
3. Press **Ctrl+Shift+Space** (the voice shortcut; Settings › Control) to open the panel and start listening, press it again to stop listening, or click the panel's microphone button, or say "Hey Spidy …" with the wake word on. You can also type in the panel.

The installer contains no Python, loose models or audio and no speech-output component; it contains the speech engine and the checksummed Tamil model, and no REA, Craft Anything or SPIDY Brain files (checked by `scripts/check-installer.mjs`).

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
npx vitest run tests/integration/ui.test.ts tests/integration/routing.test.ts
npx vitest run tests/integration/desktop.test.ts   MOVES THE REAL MOUSE (~15 s); waits until the computer is idle
npm run test:stop                            stop latency; moves the real mouse
npx vitest run tests/integration/stt-replay.test.ts   the real TinyASR engine on the owner's recordings (no microphone)
```

The full agent suites also move the mouse and need Ollama with Qwen3.5-2B. Only the test window (agent suite) or Notepad and Chrome (Qwen suite) are used; results are read back independently of SPIDY.

```
set SLIPSTREAM_OLLAMA=http://127.0.0.1:11434
npx vitest run tests/integration/agent.test.ts --testTimeout 95000
npx vitest run tests/integration/qwen-agent.test.ts      results in test-results/qwen35-agent.json
```

`SLIPSTREAM_MODEL` may name another `qwen3.5:2b` quantization; anything else is refused. Without `SLIPSTREAM_OLLAMA`, the agent suite runs only its two screen tests.

## Owner live acceptance (needs the person at the laptop)

`scripts/qa/owner-live.mjs` runs the real app (development build, or the installed `.exe`) in a throw-away profile with the real microphone, TinyASR, Qwen3.5-2B, mouse and keyboard. It prints one instruction at a time ("SAY NOW: …", "MOVE THE MOUSE NOW", "PRESS Esc twice NOW"), waits for the event SPIDY reports, and records PASS or FAIL with timestamps. Quit any running SPIDY COMPUTER first.

```
$env:SPIDY_OWNER='1'; node scripts/build.mjs; node scripts/qa/owner-live.mjs
$env:SPIDY_OWNER='1'; node scripts/qa/owner-live.mjs --exe="$env:LOCALAPPDATA\Programs\spidy-computer\SPIDY COMPUTER.exe"
node scripts/qa/owner-live.mjs --list          the steps and the matrix rows each one covers
node scripts/qa/collect-82.mjs --md=docs/ACCEPTANCE_REPORT_82.md
```

Results: `test-results/owner-live.json` (latest run), `test-results/qa/owner-live-<time>.json` (full log, failures included), and `test-results/evidence/manifest.json` entries for rows whose checks all passed.
