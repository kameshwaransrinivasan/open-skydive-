# Local model setup: Ollama + Qwen3-VL 2B Instruct

Set up on 23 December 2026 on the owner's laptop. Every figure here was measured on this machine; none is from a spec sheet.

## The machine, before installation (baseline)

| Item | Measured |
|---|---|
| CPU | Intel Core i5-11400H (6 cores, 12 threads) |
| RAM | 7.73 GB visible. **About 0.8 GB available** (Windows "Available MBytes": 821 MB; free 0.71 GB). 18.5 of 26.7 GB committed, so Windows is already paging. The rest is held by the apps that were open (ChatGPT, VS Code, Chrome, several Claude windows), which were left alone. |
| GPU | NVIDIA GeForce RTX 3050 Laptop, 4096 MiB. 800 MiB in use (by Windows and apps), **3163 MiB free**, 3% busy |
| Driver / CUDA | 621.47 / CUDA 13.5 |
| Disk | C: 238.7 GB free |
| Ollama | Not installed: only an uninstaller left from an earlier install. `%USERPROFILE%\.ollama` held no models. |
| Model servers | None listening on 11434 (Ollama) or 1234 (LM Studio) |
| SPIDY COMPUTER | Not running at the time. Its own use is in [RESOURCE_BENCHMARK.md](RESOURCE_BENCHMARK.md): about 0.55 GB, or 1.6–1.8 GB with voice on. |

## Installation

| Step | Result |
|---|---|
| Installer | `https://ollama.com/download/OllamaSetup.exe`, which redirects to Ollama's GitHub release. 2,108,669,680 bytes. |
| Signature | **Valid** Authenticode: *CN=Ollama Inc.*, Toronto, issued by *DigiCert G5 CS ECC SHA384 2021 CA1*, timestamped by DigiCert. SHA-256 `60604424688D1F4FAF091DB6FC83B7C995124F2F5880EF49385108CD8FAD2489`. |
| Install | `OllamaSetup.exe /VERYSILENT /NORESTART /SUPPRESSMSGBOXES`, per user, into `%LOCALAPPDATA%\Programs\Ollama`. No other dependencies. |
| Version | **0.40.25** (the requirement was ≥ 0.12.7) |
| Server | `http://127.0.0.1:11434` (`OLLAMA_HOST` = 127.0.0.1, so only this computer can reach it). `/api/version` and `/api/tags` answer. |
| Starts with Windows | `Ollama.lnk` in the user's Startup folder (made by the installer) |
| GPU detection (server log) | `library=CUDA compute=8.6 name=CUDA0 description="NVIDIA GeForce RTX 3050 Laptop GPU" … total="4.0 GiB" available="3.2 GiB"`. The Intel UHD integrated GPU is skipped. |

## The model

| Item | Value |
|---|---|
| Pulled | `ollama pull qwen3-vl:2b-instruct`, nothing else |
| ID / digest | `qwen3-vl:2b-instruct` / `afc393e3572c…` |
| Size on disk | 1.93 GB (1,930,568,531 bytes; the models folder is 1.84 GB) |
| Format | GGUF, **Q4_K_M**, 1.7B parameters, family qwen3vl + clip (vision), llama.cpp runner |
| Capabilities (Ollama) | completion, **vision**, **tools** |
| Advertised context | 262,144 tokens. **Not used as the default.** |
| Stored in | `C:\Users\kames\.ollama\models` |
| First run | `ollama run qwen3-vl:2b-instruct "In one short sentence, what is the capital of France?"` answered "The capital of France is Paris." in 8.2 s, including the cold load |
| Where it runs | `ollama ps`: **1.8 GB, 100% GPU**, context 4096. VRAM went from 856 to 3449 MiB (+2.6 GB); 514 MiB stayed free. |
| RAM it costs | `llama-server.exe` working set 583 MB. Available RAM went from 803 to 771 MB. The weights are on the graphics card. |

## Server limits (user environment variables, read by Ollama at start)

| Variable | Value | Why |
|---|---|---|
| `OLLAMA_NUM_PARALLEL` | 1 | One request at a time: a second would need a second context in VRAM |
| `OLLAMA_MAX_LOADED_MODELS` | 1 | Never two models in memory |
| `OLLAMA_MAX_QUEUE` | 4 | Back-pressure: more waiting requests are refused rather than piling up |
| `OLLAMA_KEEP_ALIVE` | 2m | The model leaves VRAM and RAM 2 minutes after its last use (SPIDY sets this per request; see below) |
| `OLLAMA_CONTEXT_LENGTH` | 4096 | The default for any client that does not set one |
| `OLLAMA_FLASH_ATTENTION` | 1 | Already set before. Less VRAM for attention. |
| `OLLAMA_KV_CACHE_TYPE` | q8_0 | Already set before. Halves the context cache's VRAM. |

The installer started Ollama before these were set, so the server log showed `OLLAMA_CONTEXT_LENGTH:0`. Ollama was restarted, and its log now shows every value above.

## SPIDY's own limits (per model, Settings › Models › Ollama)

| Setting | Default | Notes |
|---|---|---|
| Context | 4096 tokens | A cap. A request that needs more is refused with the numbers, never silently cut. See the benchmark for what a SPIDY screen turn needs. |
| Longest answer | 512 tokens | |
| Unload when idle | 2 min | Sent as `keep_alive` with each request. *Unload from memory* frees it at once. |
| Queue | 1 running + 1 waiting per server | A third request is refused with "The local model is busy". A stopped waiter leaves the queue. |
| Out of memory | Unload, wait for RAM, retry once | Then a readable error giving the free RAM |

## Everyday use

1. Ollama starts with Windows (tray icon). Nothing needs to be started by hand.
2. In SPIDY COMPUTER, go to **Settings › Models › Add Ollama**, type the model `qwen3-vl:2b-instruct`, and press **Test connection**. The *Ollama status* box shows download, loaded/unloaded, GPU share and free memory.
3. To use it, choose it as **Main model**. SPIDY never switches between Gemini and Ollama by itself.
4. If Ollama is not running, SPIDY says **"Local model server is not running."** and does not fall back to Gemini.
