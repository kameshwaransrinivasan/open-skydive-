# TinyASR migration: Parakeet removed, native streaming speech engine

Date: 1 January 2027. Branch `spidy-security-tinyasr-2027-01-01`.

## Decision (owner)

- TinyASR (https://github.com/dkaraush/tinyasr, Apache-2.0) replaces the Parakeet Tamil Kili engine completely.
- Only the Tamil pack `ta-te-kn-ml` is used. SPIDY offers Tamil only (Telugu, Kannada and Malayalam are in the pack and are
  not offered anywhere in the app).
- Phrase biasing toward "Spidy" / "Hey Spidy"; no separate wake-word engine; no fallback engine; no cloud engine.
- The `C:\SPIDY-STT` development workspace is kept and never written; SPIDY no longer runs anything from it.

## What changed

| Area | Before | After |
|---|---|---|
| Engine | Python sidecar `sidecars/spidy_stt_service.py` run with `C:\SPIDY-STT\...\python.exe`, importing Kili code and the normalizer from that folder (audit F3) | `spidy-asr.exe`, Rust, built from `native/asr` with TinyASR vendored at commit `caecfc07` (checksums in `native/asr/vendor/tinyasr/VENDOR.md`) |
| Recognition | Chunked rolling window (not streaming) | TinyASR native streaming: the open sentence is re-decoded with full context, closed sentences are committed |
| Microphone | Python `sounddevice` | WASAPI through `cpal`, 48 kHz (or device rate) → 16 kHz with a Kaiser-windowed sinc FIR |
| Models | 0.96 GB ONNX in the owner workspace | 40.7 MB shipped in `resources/models/tinyasr`, checked by size + SHA-256 against `manifest.json` before load, unpacked in memory |
| Normalizer | Python `spidy_normalizer` v0.2.1 loaded from the workspace | `src/main/voice/tanglish.ts`, the same rules (ids and review flags kept) plus Tamil-script loanwords |
| Settings | `voice.sttRoot` chose the folder (and so the python.exe) | Removed; no setting chooses a program or folder. Old values are deleted on load |
| Protocol | JSONL events used by `SpidyStt` | Unchanged event names; `ready.mode` is `streaming`; `confidence` is `null` (TinyASR exposes none, nothing is invented) |

Files: `native/asr/**`, `resources/models/tinyasr/**`, `src/main/spidy/voice.ts`, `src/main/spidy/engine-check.ts`,
`src/main/voice/tanglish.ts`, `src/main/main.ts`, `src/main/store.ts`, `src/shared/{types,api}.ts`, `src/ui/settings.tsx`,
`scripts/build-native.mjs`, `package.json` (extraResources). Removed: `sidecars/spidy_stt_service.py`,
`tests/integration/helpers/stt_mic_fake.py`.

## Model assets

| File | Bytes | SHA-256 | Upstream git blob |
|---|---|---|---|
| `ta-te-kn-ml.tzf.gz` | 38,749,394 | `650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853` | `023013fc…` (matches upstream) |
| `silero_vad.onnx.gz` | 1,936,861 | `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13` | `a7c24864…` (matches upstream) |

Verified: a copy with one flipped byte is refused (`failed its checksum … refusing to load it`, exit 2).
`tinypar` (paragraph splitting) is not shipped: SPIDY utterances are short.

## Utterance mapping

One TinyASR sentence is one SPIDY utterance: `speaking` at its first words, `partial` (text of the open sentence; `at` =
ms of audio into the utterance), then `commit` + `final` when TinyASR commits it (`mode: full`), or when the text has been
stable and the audio quiet for `endMs` (`mode: silence`; the session is finished and restarted), or at stop / pause /
lost microphone / end of file / 30 s. Wake mode sends partials only for the first 3 s of an utterance.

## Evidence

All measurements on this laptop (Windows 11, 4 recognizer threads), 1 January 2027.

### Automated

| Suite | Result |
|---|---|
| `cargo test` (resampler: tone kept, 12 kHz alias removed, 44.1 kHz) | 3/3 PASS |
| Unit suite (incl. `tanglish.test.ts`, `engine-check.test.ts`, `privacy.test.ts` F3 checks, `stt-client.test.ts`) | 582/582 PASS, `tsc` clean |
| `tests/integration/stt-mic-recovery.test.ts` (real sidecar, fake device `fake:*` reachable only with `SPIDY_ASR_TEST=1`): replug, gone, digital silence | 3/3 PASS |
| `tests/integration/stt-replay.test.ts` (real sidecar, owner's recordings read only): load + checksums, decode, 5 streaming replays, 2 wake replays, wake→command handoff, cancel < 1.5 s | 12/12 PASS |

### Streaming performance (real-time replay of 4 owner recordings, 69 s)

Load 1.8 s · RSS 56 MB after load, 68 MB after · CPU 141 s over 69 s (≈2.0 cores) · partial lag p50 595 ms, p95 1,370 ms,
max 1,831 ms · decode step p50 324 ms, p95 869 ms · 0 dropped blocks.

### Pure English (Windows SAPI voices, known text)

30 clips (10 command sentences × David, Zira, Hazel) through the Tamil pack, batch decode:
**WER 18.1 % (32 errors / 177 words)**, 12 clips exact, 0 of 178 output words in Tamil script.
Typical errors: "Chrome" → "crome", "Notepad" → "note ped/pad/part", "tomorrow" → "to Maro", "press enter" → "impress enjor".
Synthetic speech only: this does not measure the owner's or any real speaker's English. Fixtures were generated in a
temporary folder and are not committed.

### Tamil and Tanglish (owner's recordings)

Qualitative only. There is **no verified reference transcript**: `C:\SPIDY-STT\dataset\transcripts\benchmark_master.csv`
has 90 prompts, all `DRAFT_NOT_AUDIO_VERIFIED` with no audio recorded, and the `.txt` files beside the live recordings are
the old engine's output. No WER/CER is claimed. Example output: "வணக்கம் என் பேர் காமேஸ்வரன் நான் Artificial Dilligence
and Data Science படுகிறேன்." Tamil is written in Tamil script, English words mostly in Latin script, and some English
words in Tamil script (மைக்ரோஃபோன், ஆடியோ, செக், மெயில) — the normalizer maps the command words it knows.

### Wake phrase

| Recording (owner said) | Bias "Spidy, Hey Spidy" (shipped) | Bias "Spidy" only | No bias |
|---|---|---|---|
| …211159 "Hey, Spidey" | "Hey Spidy." ✔ | "ID" ✘ | "ID" ✘ |
| …163912 Hey/ஏய் Spidy + mail request | "Hey Spidy என் மெயில செக் பண்ணி…" ✔ | "டேய் ஸ்பைடி" | "டேய் ஸ்பைடி" |
| …201719 "Dey Spidy" (must not wake) | "Hey Spidy இன்னைக்கு…" ✘ | "ஏ Spidy …" | (missed) |
| …163837 "Dey Spidy" (must not wake) | "Pay Spider-ஆ …", then "Spide" | "Pay Spider-ஆ …", "ஸ்பைடி" | same |

Adding "Dey Spidy" or "டேய் ஸ்பைடி" as context phrases did not separate …201719 from "Hey Spidy".
**Result: the owner's rule "Dey Spidy must never wake" FAILS with TinyASR** (`tests/integration/wake-dey.test.ts`: 0/2 on the first run, 1/2 on the re-run with the final binary),
while the clear English "Hey Spidy" is recognised only with the "Hey Spidy" bias. This needs the owner's decision
(keep the bias and accept the risk; drop it and lose English "Hey Spidy"; or require a confirmation after a wake).

### Wake accuracy: PRELIMINARY (90 owner recordings, `wake-accuracy.test.ts`, real engine, wake mode, 1 Jan 2027)

**Preliminary:** the reference labels were read off the earlier Parakeet transcripts, not verified by a human listening
to the audio. Both columns are scored against those same labels. The Parakeet column is its last recorded run; the two
engines were not re-run side by side under one harness.

| Live set | Parakeet, 28 Dec (archive/FINAL_VOICE_STT_REPORT.md) | TinyASR with the shipped bias |
|---|---:|---:|
| Confirmed wakes missed | 4/27 | 1/27 |
| Missed, with inferred labels | 9/34 | 3/34 |
| False wakes (session kept) | 0/21 | 0/21 (0/69 utterances) |
| Wake detected during speech (at a partial) | 17/23 | 25/26 |
| Post-wake words kept | 0.846 | 0.90 |
| "Dey Spidy" opened a session | 0/2 | 1/2 |
| False stops | 0 | 0 |

Noise-reduced set, TinyASR: missed 1/13 (3/18 with inferred labels); false wakes kept 1/8; detected at a partial 12/12.

## NOT RUN (needs the owner at the computer)

- Live microphone: Tamil, English and Tanglish commands spoken to the running app; wake with a real voice; interrupting
  speech; unplugging the real microphone; Windows microphone privacy switches.
- Long live session (the long-run replay suite runs on recordings; a live 30-minute session was not run).

## Reproduce

```
npm run native            # builds spidy-helper.exe and spidy-asr.exe (needs Rust; --skip-asr to skip)
npx vitest run tests/unit
npx vitest run tests/integration/stt-replay.test.ts tests/integration/stt-mic-recovery.test.ts
```
