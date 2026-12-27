# Speech-to-text architecture

## Engine

**Parakeet Tamil Kili, INT8 ONNX**, from `C:\SPIDY-STT`. It is the only speech engine. Windows speech, the browser microphone path and every cloud transcription option were removed. Faster-Whisper is not installed.

| File | Size | Checked |
|---|---|---|
| `models/parakeet_kili/onnx/encoder_int8.onnx.data` | 879 MB | Real weights, not a Git LFS pointer (checked by the sidecar at start and by `I-spidy-voice`) |
| `encoder_int8.onnx`, `dec.npz` (80 MB), `frontend.npz`, `meta.json` | | Present |

SPIDY COMPUTER does not copy, change or retrain anything in `C:\SPIDY-STT`. It runs that folder's own `.venv\Scripts\python.exe` (onnxruntime 1.32, numpy, scipy, soundfile, sounddevice), and imports `kili.infer.onnx_run.OnnxASR` and `spidy_normalizer.TextNormalizer` from it.

## Pipeline (`sidecars/spidy_stt_service.py`)

```
WASAPI microphone (Realtek Microphone Array preferred), 48 kHz mono int16, 50 ms blocks, raw
  → bounded queue (200 blocks; drops when full, never blocks the audio thread)
  → energy VAD: 400 ms pre-roll, 90 ms to start, 750 ms of quiet to end, 25 s maximum
  → resample 48k → 16k (polyphase), in memory
  ├─ every 0.7 s while speaking: decode the utterance so far → partial {raw, normalized, stable}
  └─ at the end: decode with word times → final {raw, normalized, normalization audit, words, requires_confirmation}
```

- **Raw audio is kept raw.** No gain, normalization or added noise. Resampling is only for the model's input rate.
- **Noise cancellation** (DeepFilterNet3, `tools/deepfilternet/deep-filter.exe`) is a separate switch in Settings › Voice, off by default. When on, the utterance is written to a temp folder, cleaned and read back, and the folder is deleted at once. It adds about 2.2 to 2.6 s per utterance on this CPU.
- **Partial versus final.** A partial is shown as you speak. Only its stable prefix (words that agree between decodes) is used, and only for early "open X" and for "stop". All other actions wait for the final.
- **Raw and normalized are kept apart.** The panel shows the normalized text, with the raw text as a tooltip. Session history keeps both. The normalizer's audit (each correction and why) comes with every final. The normalizer only fixes known mishearings (for example spidey → SPIDY); it does not add words.
- **Uncertain corrections.** If the normalizer sets `requires_confirmation`, SPIDY asks "Did I hear that right?" before acting.
- **Wake phrase.** A leading "Hey Spidy", "Spidy" (and Parakeet's spellings, such as ஹேய் ஸ்வரிடி or spidey) is removed from an instruction said in one breath. Nothing else is removed.

## Protocol

The sidecar speaks JSON lines on stdin and stdout (`src/main/spidy/sidecar.ts`, `voice.ts`).

- **Ops:** start, stop, mute, noise, devices, file, replay, stats, shutdown.
- **Events:** ready, listening, level, speaking, partial, final, stopped, muted, devices, replay_done, error.

The model loads once (2.7 to 4.3 s) at app start if the microphone is allowed, so the first sentence is not delayed.

## Measured (`I-spidy-voice`, real recordings from this microphone)

| | |
|---|---|
| Load | 2.66 s, 981 MB RSS |
| 30 s recording | decoded in 2.85 s; raw text **identical** to SPIDY-STT's own transcript |
| 16.4 s recording | 1.20 s; identical |
| Partial decode | 148 to 343 ms |
| With DeepFilterNet3 | +2.2 s; text nearly the same ("Relex" became "reelex") |

## Data rules

- The 90-row benchmark in `dataset/benchmark_master.csv` is **test only**. Its audio is still PENDING, so it was not used. SPIDY read the 59 owner-made recordings in `dataset/audio/live_tests` for testing only.
- Fine-tuning is not authorised and was not done. Training-eligibility fields were not touched.
- No audio is stored by SPIDY COMPUTER.
