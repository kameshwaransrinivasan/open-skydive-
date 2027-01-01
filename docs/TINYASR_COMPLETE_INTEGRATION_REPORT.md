# TinyASR complete integration report

1 January 2027, branch `spidy-security-tinyasr-2027-01-01`. This report covers the integration across SPIDY COMPUTER.
The engine decision, model details and the first measurements are in
[TINYASR_TAMIL_ENGLISH_MIGRATION.md](TINYASR_TAMIL_ENGLISH_MIGRATION.md).

## 1. Parakeet removal

Removed from SPIDY COMPUTER:

- `sidecars/spidy_stt_service.py` and its Python test helper.
- The Python path and environment variables (`PYTHON*`, `SPIDY_STT_ROOT`).
- The STT-folder setting (`voice.sttRoot`; `migrate` deletes it from saved settings) and the folder picker in
  Settings.
- The `sidecars` block in `extraResources`.
- Parakeet mentions in scripts.
- Parakeet-era reports (moved to `docs/archive/`).

A unit test fails if `python.exe`, `sys.path.insert`, `SPIDY_STT_ROOT`, `parakeet-tamil-kili` or `spidy_stt_service`
comes back, or if the package includes sidecars. `C:\SPIDY-STT` (the owner's separate workspace) is untouched. Only its
recordings are read, in place, by the integration tests.

## 2–3. Model and languages

One pack: TinyASR `ta-te-kn-ml` (upstream commit `caecfc07`, Apache-2.0).

- SPIDY uses and advertises **Tamil only**, with the English words Tamil speakers mix in. Telugu, Kannada and Malayalam
  are not offered.
- The English pack `en-es-it-pt` was **not** added. A second session would double the memory and need language
  switching, and the owner chose "use only tamil model".
- Pure English through the Tamil pack: **WER 18.1 %** on 30 synthetic Windows-voice clips (177 words), with no Tamil
  script in the output.

## 4. Code-switching

TinyASR writes Tamil in Tamil script and most English words in Latin script. Some English command words come out in
Tamil script (மெயில், செக், அப்டேட்). `src/main/voice/tanglish.ts` maps the known command words and app names back to
English. It keeps the raw text beside the normalized text, and marks uncertain rewrites with `requiresConfirmation`.

Code-switching accuracy is **not measured**: there are no verified mixed-language references. It is not claimed
complete.

## 5–7. Streaming, audio, Windows integration

`native/asr` (Rust, edition 2024) builds `spidy-asr.exe`:

- **Audio capture:** WASAPI input through `cpal`; device selection by name, falling back to the default device.
- **Resampling:** a Kaiser-windowed sinc resampler to 16 kHz, in 50 ms blocks.
- **Streaming:** one TinyASR `Session` per utterance: `push` as audio arrives, `finish` at the end. This is incremental,
  not a whole-file re-decode.
- **Events** on the existing JSONL protocol:
  - `speaking`
  - `partial` (the open word plus the tail, with ms into the utterance)
  - `commit`/`final`, where the final mode is one of full, silence, stop, pause, lost, end, too-long or idle
- **Controls:** mute zeroes every source; cancel drains queued audio.
- **Watchdogs:** no audio for 3 s starts a 10 s reopen loop; digital silence for 4 s sends a warning.
- **Health:** reports RSS and CPU.
- **Model integrity:** files are checked against `resources/models/tinyasr/manifest.json` (size and SHA-256) before
  loading. A mismatch is a fatal error, and nothing is loaded.

`SpidyStt` in `src/main/spidy/voice.ts` spawns it through `JsonlProcess`. `main.ts` checks the engine (quick and full
check) and reports engine, model, language, load time and RSS in the Voice status.

## 8. Wake phrases

"Spidy" and "Hey Spidy" are spotted in the TinyASR transcript stream by the existing `language.ts` spotter and
`VoiceSession`. There is no separate wake engine. The recognizer is biased towards both phrases with TinyASR context
phrases (`SPIDY_ASR_CONTEXT` overrides them in development).

## 9. Tanglish

The normalizer has no engine-specific assumptions. It works on Unicode word boundaries, covering Tamil letters and
marks, and it never translates Tamil sentences. It covers the owner's v0.2.1 vocabulary, aliases and phrases plus the
loanwords. It has 5 unit tests.

## 10. Qwen integration

Unchanged. The normalized final text goes to the voice session, then to intent and the orchestrator, then to
Qwen3.5-2B on local Ollama (now strictly 127.0.0.1). No audio leaves the engine.

## 11. Model files

| File | Bytes | SHA-256 |
|---|---|---|
| `resources/models/tinyasr/ta-te-kn-ml.tzf.gz` | 38,749,394 | `650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853` |
| `resources/models/tinyasr/silero_vad.onnx.gz` | 1,936,861 | `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13` |

Both are committed as normal Git blobs, because each is under GitHub's 100 MB limit. Their blob ids equal upstream's
(`023013fc`, `a7c24864`). `LICENSE` (Apache-2.0) and `NOTICE.md` are beside them; the crate licences are in
`docs/THIRD_PARTY_NOTICES.md`.

## 12. Installation

`npm ci`, then `node scripts/build-native.mjs`, which builds the helper and runs `cargo build --release --locked` for
`spidy-asr.exe`. Then `npm run dist` builds the installer. The installer carries `bin/spidy-asr.exe` and
`models/tinyasr/*`, and `scripts/check-installer.mjs` verifies the checksums in the installed copy.

## 13–16. Benchmarks, accuracy, microphone, regression

| Item | Result |
|---|---|
| Load | 0.66–1.8 s; RSS 56–68 MB |
| Real-time replay, 69 s | about 2.0 cores; partial lag p50 595 ms / p95 1,370 ms; 0 dropped blocks |
| `stt-replay` (owner recordings, real engine) | 12/12 PASS |
| `stt-mic-recovery` (fake replug, gone, digital silence) | 3/3 PASS |
| `wake-longrun` (long session, mute, pause) | 5/5 PASS with the mute fix |
| `wake-accuracy` (90 recordings, live set): PRELIMINARY, labels from Parakeet transcripts, not audio-verified | confirmed wakes missed 1/27 (Parakeet 4/27); false wakes 0/21 (0/21); wake detected during speech 25/26 (17/23); "Dey Spidy" woke 1/2 (0/2) |
| `wake-dey` ("Dey Spidy" must not wake) | 1/2: one recording opens a session |
| English WER (synthetic) | 18.1 % |
| Tamil WER/CER | not measured: no verified references |
| **Live microphone** (Tamil, English, Tanglish, interruption, unplugging, 30-minute session) | **NOT RUN: needs the owner** |
| `stop-e2e`, `resource-load`, `qwen-video` (need Electron, Qwen or the desktop) | **NOT RUN** on this branch |

## 17. Known limitations

- One "Dey Spidy" recording wakes because of the "Hey Spidy" bias. This is the owner's decision.
  - 1 Jan 2027, tried and rejected by the owner: a name-only bias ("Spidy", "ஸ்பைடி", score 2.5). On the full
    wake-accuracy run (90 recordings, run `af4ba05d`, result sha256 `d5d5f864…`, same PRELIMINARY labels) "Dey Spidy"
    woke 0/2, but 4/21 no-wake live recordings woke (0/21 with the current bias), all where the owner talks about
    Spidy ("Spidy should understand my command …"), and 2/27 confirmed wakes were missed (1/27). An earlier
    first-6-seconds check had shown 0/14 false wakes; it missed these because the name comes later in each file.
    The bias stays "Spidy", "Hey Spidy" at TinyASR's default score (1.3).
- English accuracy is lower than Tamil, and English words are sometimes written in Tamil script.
- No confidence score is given (`confidence: null`).
- Partial latency p95 is about 1.4 s.

## 18. Git

Commits `f34fddf` (engine) and `a65cb80` (integration), with follow-ups in `988edd7` (scripts) and `81c9d19` (docs).
Push details are in the delivery report.
