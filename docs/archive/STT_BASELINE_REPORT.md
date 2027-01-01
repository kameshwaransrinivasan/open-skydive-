# STT baseline report: Parakeet Tamil Kili INT8

27 December 2026. Phase 0 of the real-time voice directive. Measured by Agent 1, Audio and Voice. Nothing in the engine workspace was changed. Raw results are in the session scratchpad, `voice\bench_full.json`, `bench_roll2.json` and `load_*.json`.

## The engine as it is
| Item | Finding |
|---|---|
| Location | `<synced drive>\SPIDY-STT`, on Google Drive. It was `C:\SPIDY-STT` in 0.2.0. It contains the model, its own `.venv`, the Kili inference code and the SPIDY Tanglish Normalizer scripts. |
| Model | `models/parakeet_kili/onnx`: `encoder_int8.onnx`, 3.3 MB, plus `encoder_int8.onnx.data`, 838 MB; `dec.npz`, 77 MB; `frontend.npz`; `meta.json` |
| Architecture | FastConformer encoder with a TDT decoder (an LSTM prediction network) |
| Owner rule | "STT is finished by the owner: never rebuild or modify it" (SPIDY-TRAINING). SPIDY COMPUTER changes only its own wrapper, `sidecars/spidy_stt_service.py`. |

## Native streaming: not possible (evidence)
- **The encoder has no cache.** The ONNX encoder takes only `feats` and `flen`. It has no cache or state tensors, and its attention is dense within ±256 frames.
- **Results depend on the window.** Mel features are normalised over the whole input window, so the same audio gives slightly different output in different windows.
- **Upstream says so too.** `wyoming_server.py` in the engine's own code says: "The model is not a streaming model: chunked encoding needs ~2 s of lookahead."
- **Only the decoder can resume.** It is stateful (an LSTM), and `decode_windows()` already carries its state across chunks.

**Conclusion:** SPIDY uses **chunked rolling-window inference**. It is never described as native streaming.

## Baseline measurements
i5-11400H, 4 threads, quiet machine.

| Measurement | Result |
|---|---|
| Model load from G: (Google Drive) | 6.9–7.7 s |
| Model load from a local copy | 3.9–4.4 s (Drive costs ~3 s) |
| RAM at rest | ~1.0 GB |
| RAM while encoding 20 s windows | ~1.35 GB working set, 2.0 GB private |
| Free RAM with Ollama idle | ~0.7–1.3 GB; the laptop has 8 GB |
| Full decode, 8–10 s command | 0.39–0.61 s |
| Full decode, 20 s | 1.1 s (~0.05 of real time), 2–4 cores |
| Encoder cost | ~150 ms fixed per call; 380 ms for 8 s of audio, 1.4 s for 20 s |

## Window strategies compared
Each strategy was compared with the full decode of the same audio, using the owner's test recordings. Punctuation was ignored.

| Strategy | Cost per step | Word diff | Char diff | Verdict |
|---|---|---|---|---|
| Independent 1.0 s windows, 0.5 s overlap | low | 147% | – | Unusable. It invents "Thank you." at the edges and flips script. |
| Independent 1.5 s, 0.5 s overlap | low | 80% | – | Unusable |
| Independent 2.0 s, 0.5 s overlap | low | 57% | – | Unusable |
| **0.2.0:** whole utterance so far, every 0.7 s | 0.7 s at 8 s; 1.5–4.5 s at 20 s (grows with the square) | – | – | Early words flip. The stable prefix was empty in 4 of 5 partials in the old log. |
| Rolling: 1 s chunk, 4 s back, 1 s ahead, decoder state kept | 221 ms | 25% | 16% | Workable |
| **Rolling: 1 s chunk, 6 s back, 2 s ahead, decoder state kept** | **280 ms mean / 370 ms max, ~31% CPU** | **18.8%** | **9.9%** | **Chosen** |

## What 0.2.0 already had (reused)
- The JSONL sidecar protocol.
- WASAPI capture with a bounded queue, and native libraries loaded on the main thread.
- Energy VAD with pre-roll.
- Raw and normalized text kept apart, with every normalizer correction audited.
- The `file` and replay operations, used as the test harness.
- The `SpidyStt` wrapper, `stripWake`, and the stop check on both partial and raw text.

## Devices
The built-in microphone is "Microphone Array (Realtek(R) Audio)": WASAPI, 2 channels, 48 kHz. The ASUS AI noise-cancelling, AudioRelay and Steam virtual microphones are also present.

## Wake word and TTS
See `VOICE_BASELINE_REPORT.md`. No separate wake-word engine is on this computer (the wake phrase is spotted in STT transcripts). Text-to-Speech is intentionally excluded (28 Dec 2026 scope decision).
