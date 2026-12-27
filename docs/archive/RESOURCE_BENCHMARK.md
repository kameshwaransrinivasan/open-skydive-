# Resource benchmark

The owner's computer: i5-11400H (12 threads), 8 GB memory, RTX 3050 Laptop 4 GB, Windows 11 26200. Measured on 23 December 2026, on 0.2.0.

## Memory

| Process | Working set | Notes |
|---|---|---|
| SPIDY COMPUTER (Electron, 7 processes: browser, GPU, utility, 4 pages) | 544 MB | 8 s after start, nothing running |
| `spidy-helper.exe` | 29 MB | Input hooks, UI Automation, Credential Manager |
| Wake-word host (Python, ONNX) | ~62 MB | Listening |
| STT sidecar (Parakeet INT8, CPU) | 981 MB after load; up to 1176 MB after long jobs | Loaded once; CPU only, no VRAM |
| **SPIDY total with voice on** | **≈ 1.6–1.8 GB** | |
| Ollama server (idle, no model loaded) | ~30 MB | Installed 23 December 2026 |
| `qwen3-vl:2b-instruct` loaded (`llama-server.exe`) | 583 MB working set; 1.8 GB on the GPU at context 4096 | Unloads after 2 min idle |

## Speed

| | |
|---|---|
| App start to first page (installed) | 3.7 s |
| STT model load | 2.7–4.3 s (done once at start) |
| Partial transcript | 148–343 ms each, every 0.7 s while speaking |
| Final transcript | 1.2 s for 16 s of speech; 2.8 s for 30 s (about 10× faster than real time) |
| Noise cancellation (DeepFilterNet3) | +2.2–2.6 s per utterance, when on |
| Wake word | 2.5 ms per 80 ms chunk; host start plus a full scoring 1.6 s |
| Screen observation (frame + controls) | 2.2 s on 0.2.0 (`I-agent`) |
| Stop, request to stopped | 3 ms |
| Takeover | under 700 ms from the first movement |

## Qwen3-VL 2B Instruct on Ollama (23 December 2026)

Measured by `tests/integration/qwen3-vl.test.ts` and `qwen-agent.test.ts`. Raw numbers are in `test-results/qwen3-vl-local.json`. The owner's usual apps (ChatGPT, VS Code, Chrome, Claude) stayed open throughout, so only 0.6–1.6 GB of RAM was available at the start of each run.

| | Value |
|---|---|
| Cold load | 6.3–11.4 s (depends on free RAM) |
| First token, already loaded | about 0.2 s for text |
| One picture | ~1,090 prompt tokens; ~1.1 s to encode (~20 ms when repeated) |
| Answer speed | 100–143 tokens/s |
| GPU placement at context 4096 | **100% GPU** (`ollama ps`), 1.8 GB |
| VRAM, whole card | 856 MiB idle → 3,450–3,600 MiB with the model |

**Configurations** (lowest available RAM reached during each):

| | Configuration | Time | RAM available, min | VRAM peak | CPU avg | Notes |
|---|---|---|---|---|---|---|
| A | Qwen alone (load + answer) | 8.3 s | 657 MB | 3,533 MiB | 27% | 100% GPU |
| B | Parakeet alone, 16.4 s of speech | 1.6 s inference | 490 MB | 895 MiB | 37% | CPU only |
| C | Wake word + Parakeet | 1.4 s inference | 462 MB | 828 MiB | 45% | wake peak 0.9995 |
| D | Qwen + Parakeet together | Qwen 11.0 s, STT 1.4 s | **170 MB** | 3,480 MiB | 55% | no out-of-memory error; Qwen still 100% GPU |
| E | SPIDY app + Qwen task + Parakeet + wake word | task 20 s, STT 1.8 s | 361 MB | 3,435 MiB | — | everything finished |

A cold load with little free RAM briefly took available RAM down to about 100 MB. Windows paged other programs out, and nothing failed.

**Context size vs. GPU** (two pictures, 2,172 prompt tokens):

| Context | Loaded size | Placement | Load | Total |
|---|---|---|---|---|
| 4096 | 1.8 GB | 100% GPU | 7.6 s | 11.0 s |
| 6144 | 2.5 GB | 25% CPU / 75% GPU | 10.1 s | 14.7 s |
| 8192 | 2.4 GB | 24% CPU / 76% GPU | 9.4 s | 13.5 s |

The default therefore stays at **4096**, the only size that stays fully on this 4 GB card. Settings › Models lets you raise it.

## Limits applied

- Bounded queues: microphone 200 blocks (drops when full); partial decoding keeps only the newest request; one model stream per task.
- One local LLM at a time (`OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_QUEUE=4`). STT on the CPU so it never takes VRAM from the vision model.
- SPIDY's own limits for local models: context 4096, answers up to 512 tokens, unload after 2 minutes idle. One request runs and one waits per server; a third is refused as busy.
- Out of memory: unload, wait up to 6 s for RAM, retry once at the smallest context that fits, then report how much RAM is free.
- When voice starts with less than 900 MB free while a local model is loaded, the model is unloaded first. The wake word is never paused.
- Noise cancellation is off by default because it adds seconds per utterance.
