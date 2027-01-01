# STT repository audit: C:\SPIDY-STT

Date: 28 Dec 2026. Read-only audit. Nothing tracked in C:\SPIDY-STT was changed.

## Repository

| Item | Evidence |
|---|---|
| Remote | https://github.com/kameshwaransrinivasan/STT.git |
| Commit | `2f615c929271a406b2fe852b39989d774957d4aa` ("Add SPIDY-STT Python dependencies") |
| Working tree | `git -C C:/SPIDY-STT status --short --ignored` shows only ignored paths: `third_party/parakeet-tamil-kili/.venv/` (the venv made for this audit) and `__pycache__/` folders (written by Python when the engine is imported; ignored by `.gitignore`) |
| Line endings | `core.autocrlf=true`: text files are checked out with CRLF. `diff -rq --strip-trailing-cr` shows `scripts/` is identical to `<synced drive>\SPIDY-STT\scripts` |

Layout:

- `third_party/parakeet-tamil-kili/` is the `kili` package 0.1.0 (Apache-2.0). It has inference, ONNX export, eval, LM, punct, synth, tokenizer and train modules. The app uses only `kili.infer.onnx_run` (`OnnxASR`, `new_state`, `tdt_greedy`).
- `models/parakeet_kili/onnx/` holds the INT8 encoder plus its external data, the numpy decoder weights, the frontend and `meta.json`.
- `scripts/` holds `spidy_live_stt.py` (the owner's Tk live STT app; its ROOT is hard-coded to `C:\SPIDY-STT`), `spidy_normalizer/` (the rule-based Tanglish normalizer and its JSON config) and the normalizer upgrade scripts.
- `tools/deepfilternet/` holds `deep-filter.exe` and `DeepFilterNet3_onnx.tar.gz`. These are ordinary git blobs, not LFS.
- `dataset/` holds `audio/live_tests` (57 WAV files at 48 kHz, mono, 16-bit, with .txt transcripts the owner's app saved), `noise_comparison/` (1 file), `noise_reduced/` (26 files), `metadata/dataset_config.json` (`training_allowed: false`, `fine_tuning_authorized: false`) and `transcripts/benchmark_master.csv`. The benchmark rows are still `PENDING_AUDIO` / `DRAFT_NOT_AUDIO_VERIFIED`, so there is no verified human reference yet.

## Git LFS

- `.gitattributes` sends `*.wav, *.mp3, *.flac, *.m4a, *.onnx, *.onnx.data, *.npz` to LFS.
- `git lfs ls-files` lists 88 files: 57 + 1 + 26 audio files, plus 4 model files (`dec.npz`, `encoder_int8.onnx`, `encoder_int8.onnx.data`, `frontend.npz`). `meta.json` is a normal git file.
- `git lfs fsck`: `Git LFS fsck OK`.
- Pointer check: I read the first 40 bytes of every one of the 88 files. None begins with `version https://git-lfs`, so there are 0 pointer files.

## Model files (SHA256)

| File | Bytes | SHA256 | Same as G: copy |
|---|---|---|---|
| encoder_int8.onnx.data | 879,004,160 | `b6a716f223959f99bec11a914282e77e3224f9e456cba9821195a7146cc36c21` | yes (the lead checked the prefix) |
| encoder_int8.onnx | 3,495,327 | `64291590f6a32f409edabbe1ec8de78f330d43641d23f94e15595d773dc30f61` | yes (sha256sum on both) |
| dec.npz | 80,345,974 | `f3aa8dc72903f00c67855b2aeed0f986b8e17a499a6ee1fc63db4b3250bf3c7c` | yes |
| frontend.npz | 133,686 | `dfca967e1a8b860686c59d00f8e02692f3ea47f7ad0f766cbd99a8b1452a9dd2` | yes |
| meta.json | 117,776 | `56c214994459a2fec824a3940b974068fabf20a125708da53d78fe312f2a9ad2` | yes |
| deep-filter.exe | 26,912,256 | `75e11fa16445f560cb6b021521ddb89e89270d13b83089705d98776f58fd7915` | not compared |
| DeepFilterNet3_onnx.tar.gz | 7,983,136 | `c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616` | not compared |

`meta.json`: vocabulary of 10,236 pieces, blank id 10236, TDT durations [0, 1, 2, 3, 4], max_symbols 10. Features: 16 kHz, n_fft 512, window 400, hop 160, 128 mel bands. Subsampling 8 (80 ms per encoder frame). Attention `rel_pos` with context [256, 256]. Source `parakeet-tamil-kili.nemo`.

Encoder I/O, read from the session: input `feats [1,128,T]` float plus `flen [1]` int64, output `f [_, Te, 640]` plus `n [1]`. The export has no cache inputs, so the encoder is stateless. Native streaming is not possible with this export, and the app's rolling window is the workaround.

## Decoder: token scores

`tdt_greedy` (kili/infer/onnx_run.py, lines 200–228) takes `argmax` of the joint logits and keeps only ids and frame times. It returns no scores. The joint logits are computed, though: `dec.joint(f_t, g)` returns them. The sidecar reads them through a pass-through wrapper object, so the engine code is not changed. The resulting per-token softmax probability is uncalibrated (see STT_INTEGRATION_REPORT.md).

## Python environment

- The G: venv `pyvenv.cfg` says CPython 3.12.10, created by uv 0.13.12. Its packages: numpy 2.5.5, onnxruntime 1.32.0, scipy 1.18.1, sounddevice 0.5.6, soundfile 0.14.0, kili 0.1.0, plus pytest.
- New isolated venv at `C:\SPIDY-STT\third_party\parakeet-tamil-kili\.venv`. This is the path the app expects, and it is git-ignored (`.venv/`). Commands:
  ```
  uv venv --python C:/Users/kames/AppData/Local/Programs/Python/Python312/python.exe --prompt kili third_party/parakeet-tamil-kili/.venv
  uv pip install --python third_party/parakeet-tamil-kili/.venv/Scripts/python.exe -r requirements.txt
  ```
  Every pin installed exactly as written: numpy 2.5.5, onnxruntime 1.32.0, sounddevice 0.5.6, soundfile 0.14.0, scipy 1.18.1, kili 0.1.0 (editable install). The install took 21 s. Global Python was not touched.
- Unpinned transitive packages resolved newer than in the G: venv: flatbuffers 26.12.11 (G: 25.12.19), packaging 26.4 (24.2), protobuf 7.37.1 (7.37.0). Inference output is unaffected: the replay tests give the same transcripts on both roots.

## ONNX load and real inference (new venv)

Script: scratchpad `smoke.py`, run with `-I`.

- `onnxruntime 1.32.0`. Available providers: Azure, CPU. Session providers: `['CPUExecutionProvider']`.
- Cold first load (first read of the 879 MB weights after the clone): 16.9 s. Warm load: 6.7 s, and 3.2–4.6 s inside the sidecar.
- `SPIDY_LIVE_20261211_163854.wav` (8.1 s): decode took 1.31 s. Text: `hey side என் mail-அ check பண்ணி எனக்கு இன்னைக்கு update கொடு.` This matches the owner's saved `.txt` for that recording character for character.
- Scored decode vs Kili's `transcribe_words` on all 57 live_tests recordings (scratchpad `equiv.py`): 57 identical (text and word times), 0 different.

## DeepFilterNet

- `deep-filter.exe --version` reports `deep_filter 0.5.6`. It is a command-line tool that takes `<FILES>...` and `-o OUTPUT_DIR`. It reads WAV files and writes WAV files, and has no stdin/stdout or streaming mode.
- Run on a copy of `SPIDY_LIVE_20261211_163854.wav` in a temp folder (`-m DeepFilterNet3_onnx.tar.gz -D`): exit 0, 2.16 s wall time for 8.1 s of audio, model load included. It produced a 48 kHz WAV of 774,764 bytes. The temp folder (input copy and output) was deleted afterwards.
- Parakeet on the enhanced copy gave `hey sweet என் mail-அ check பண்ணி எனக்கு இன்னைக்கு update குடுங்க.` (raw audio: `hey side … கொடு.`). That is one sample, so it shows no improvement either way.
- **Fit for SPIDY:** as shipped it is file-in, file-out only. Using it would mean writing the user's audio to disk, which breaks the app's no-audio-on-disk rule. It cannot sit in the live raw path, and it was not wired in. Options for an optional, switchable filter later:
  1. File-based, for test recordings only (as the owner's `spidy_live_stt.py` does after a recording ends).
  2. A streaming filter through DeepFilterNet's own library or Python bindings. Those are not in this repository. **NOT VERIFIED.**

## NOT VERIFIED

- Live microphone capture with the new venv. Device listing works: WASAPI inputs 27 (ASUS AI Noise-cancelling), 28 (AudioRelay Virtual Mic), 29 (Realtek Microphone Array), 30 (Steam). No stream was opened.
- Accuracy against human references: the dataset has none verified yet.
- Hashes of deep-filter.exe and the model tarball against any upstream release.
