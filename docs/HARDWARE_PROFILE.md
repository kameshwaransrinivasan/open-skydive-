# Hardware profile (measured on the owner's laptop)

Measured on 28 December 2026 with `Get-CimInstance`, `nvidia-smi` and `ollama ps`, while other work was running. These are measured values, not estimates.

| Part | Measured |
|---|---|
| CPU | 11th Gen Intel Core i5-11400H @ 2.70 GHz, 6 cores / 12 threads |
| RAM | 8 GB installed, 7.7 GB visible to Windows; **0.7 GB free** at the time of measurement (Ollama, the STT replay tests and the developer tools were all running) |
| GPU | NVIDIA GeForce RTX 3050 Laptop GPU, 4096 MiB; 2552 MiB in use with Qwen loaded; driver 621.47 (also Intel UHD Graphics) |
| Disk | C: 228 GB free |
| Qwen3.5-2B in Ollama | `qwen3.5:2b-q4_K_M`, 1.7 GB, **100% GPU**, context 8192 |
| Parakeet STT sidecar | 981 MB RSS after load; 14.8 s load (from the replay tests in `archive/REALTIME_VOICE_TEST_REPORT.md`) |

## What this means

- Qwen runs fully on the GPU, so it takes no system RAM for its weights. The STT sidecar (about 1 GB) plus Electron share about 7.7 GB with Windows and the browser SPIDY drives.
- With 0.7 GB free, memory pressure is real. Keep the STT sidecar loaded only while listening (it already closes when the microphone is turned off). Avoid a second model process (Ollama limits: one loaded model, one parallel request).
- No number on this page comes from a synthetic benchmark. Latency numbers are in the Qwen, STT and automation reports, each measured on this laptop.
