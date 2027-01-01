# TinyASR model files: notices

These files are redistributed unmodified from TinyASR, https://github.com/dkaraush/tinyasr, commit
`caecfc07cc1ebc5cc13337642ae7641c56455a6d`:

| File | Upstream path | SHA-256 |
|---|---|---|
| `ta-te-kn-ml.tzf.gz` | `models/ta-te-kn-ml.tzf.gz` | `650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853` |
| `silero_vad.onnx.gz` | `models/silero_vad.onnx.gz` | `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13` |

- TinyASR, including its model files, is licensed under the Apache License 2.0 (`LICENSE` in this folder).
- Per the TinyASR README, the models were trained primarily on YODAS v3 (ESPnet,
  https://huggingface.co/datasets/espnet/yodas3, CC BY 3.0), a corpus of Creative Commons-licensed YouTube audio;
  see that dataset card for per-source attribution.
- Voice activity detection uses Silero VAD (https://github.com/snakers4/silero-vad, MIT License).

`spidy-asr.exe` checks both files against `manifest.json` (size and SHA-256) before loading them and refuses a file
that does not match. They are unpacked in memory, never to disk.
