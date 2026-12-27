# Feature matrix: local model (Ollama + Qwen3-VL 2B Instruct)

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** This matrix records the 0.2.0 local-model work with **Qwen3-VL 2B Instruct**, which 0.3.0 removed. Rows about Qwen3-VL, Gemini and LM Studio being kept, routing between them, and STT compatibility (A–E, Parakeet) no longer apply. The hardware baseline and the Ollama limits work (lane, out-of-memory recovery, unload, cancellation) carry over to Qwen3.5-2B but were measured with the old model. For 0.3.0 see MODEL_COMPATIBILITY_REPORT.md and the acceptance matrix.

23 December 2026, SPIDY COMPUTER 0.2.0. This matrix covers only the local-model work. The 82 mandatory features are in [82_FEATURE_ACCEPTANCE_MATRIX.md](82_FEATURE_ACCEPTANCE_MATRIX.md), which is unchanged.

**Status levels:**

- **VERIFIED:** run for real on this computer, with the real model, screen or engine, and evidence in `test-results/`.
- **TESTED:** automated tests pass, but against a stand-in.
- **IMPLEMENTED:** built, not proven.
- **BLOCKED:** needs something outside the code, usually you.

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Hardware baseline recorded | VERIFIED | LOCAL_MODEL_SETUP.md: i5-11400H, 7.7 GB RAM, RTX 3050 4 GB, driver 621.47 |
| 2 | Ollama ≥ 0.12.7 installed, signature checked | VERIFIED | 0.40.25, signed by Ollama Inc. (DigiCert); `/api/version` answers at 127.0.0.1:11434 |
| 3 | Exactly `qwen3-vl:2b-instruct` pulled, nothing larger | VERIFIED | `ollama list` shows only that model: 1.93 GB, Q4_K_M, 1.7B, digest afc393e3572c |
| 4 | Model runs | VERIFIED | `ollama run` answered; 100% GPU at context 4096 |
| 5 | GPU acceleration | VERIFIED | `ollama ps` "100% GPU"; VRAM 856 → 3,449 MiB; server log shows CUDA0 RTX 3050 |
| 6 | Limits: context 4096, 1 parallel, 1 model, keep-alive 2 min, 512-token answers, load on demand | VERIFIED | Server log shows the environment values; SPIDY sends `num_ctx`, `num_predict` and `keep_alive` (unit test plus real requests) |
| 7 | Resource measurements (CPU, RAM, VRAM, load, first token, total, picture) | VERIFIED | RESOURCE_BENCHMARK.md; `qwen3-vl-local.json` |
| 8 | Back-pressure queue (1 running + 1 waiting) | TESTED | `U-ollama` lane test |
| 9 | Out-of-memory recovery (unload, wait, retry once, explain) | TESTED | `U-ollama`; no real out-of-memory happened, even with 170 MB free |
| 10 | Manual unload; idle unload | VERIFIED (manual) · IMPLEMENTED (idle) | `unload()` against the real server: loaded → not loaded. Idle: `ollama ps` shows the 2-minute expiry, but the unload itself was not watched |
| 11 | Cancellation | VERIFIED | `I-agent` Stop with Qwen: 8 ms |
| 12 | Vision: 10 kinds on generated pictures | VERIFIED (10 of 11 pass) | Object, colour, OCR, title, buttons, menus, position, dialog, flowchart and pointing pass; the description misread a digit |
| 13 | Uses the existing Ollama adapter, no second provider system | VERIFIED | `providers/ollama.ts` only |
| 14 | Settings: Cloud (Gemini) and Local (Ollama, LM Studio); Ollama status, download, loaded state, GPU/RAM, Test connection | IMPLEMENTED | `OllamaPanel` in Settings › Models; status parsing unit-tested. Not yet looked at by you. |
| 15 | Gemini kept; LM Studio kept | TESTED | `I-routing` 8 of 8, `U-providers` |
| 16 | No silent switching; Qwen main only by explicit choice | VERIFIED | `I-routing`; with Ollama stopped the task fails with "Local model server is not running.", no Gemini call; your settings were not changed |
| 17 | Agent: open Notepad | VERIFIED | `I-qwen-agent` 1, every run |
| 18 | Agent: screenshot question with an attachment | Fails with this model | Context 4096 is too small for two pictures; at 6144 the model described the screen instead of the attachment |
| 19 | Agent: "Where is the File menu?" | IN PROGRESS | It pointed at File in one run; other runs stopped or were disturbed |
| 20 | Agent: "Show me where the File menu is" (no click) | VERIFIED | Mark inside the real menu (by UI Automation), no click |
| 21 | Agent: open Notepad and type Hello World | IN PROGRESS | SPIDY typing bug found and fixed (exact 3 of 3, VERIFIED); the full model run after the fix was disturbed. The fixture suite's "fills in a field" passes with Qwen. |
| 22 | Agent: Chrome, search Python documentation, verify | Fails with this model | Reached the documentation page by its address rather than searching, then looped |
| 23 | Safety confirmation | VERIFIED | `I-agent` "sending waits for a yes" with Qwen |
| 24 | Stop | VERIFIED | `I-agent` with Qwen: 8 ms |
| 25 | STT compatibility, configurations A–E | VERIFIED | All five ran with real engines; lowest available RAM 170 MB (D); no failures |
| 26 | Parakeet unchanged; no Faster-Whisper | VERIFIED | Nothing installed or changed in `C:\SPIDY-STT` |
| 27 | Qwen3.5-4B fine-tuning untouched | VERIFIED | No files touched |
| 28 | Offline message "Local model server is not running." | VERIFIED | Recovery test |
| 29 | Reconnects after the server restarts | VERIFIED | Running again after 11.7 s; reload on demand 7.1 s |
| 30 | Failed inference doesn't crash the app | VERIFIED | `I-routing` (server down), recovery test; the app stayed up |
| 31 | Starts after a Windows restart | BLOCKED (needs you) | Startup entry `Ollama.lnk` exists; restarting Windows is your step |
