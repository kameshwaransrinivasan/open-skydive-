# Privacy report: what leaves the computer (28 December 2026)

Measured with `scripts/qa/live-audit.mjs`, which:

- starts the built app (`dist/main.cjs`, Electron 45.8.2) with a fresh, empty profile
- records every TCP connection and new DNS name from the app and its child processes, sampled through `scripts/qa/net-sample.ps1`
- records every process the app spawns, with its call site
- records memory, CPU and GPU use in each phase

It ran twice: `test-results/qa/live-audit-2026-12-28T05-46-15.json` and `…05-49-39.json`.

## Result

| Phase | Non-local connections | New DNS names |
|---|---|---|
| Idle with no consent (30 s) | 0 | 0 |
| Screen + control consent given, idle (20 s) | 0 | 0 |
| Idle after work (20 s) | 0 | 0 |
| Close | 0 | 0 |

- **Connections.** The only connections were from SPIDY to `127.0.0.1:11434`, which is Ollama, the local Qwen3.5-2B.
- **Spawned processes.** The app spawned its own helper (`resources/bin/spidy-helper.exe`) and `nvidia-smi`, the GPU status shown in Settings › Models. Nothing else.
- **Spellcheck.** Every window has `spellcheck: false` (`src/main/main.ts`), so Electron downloads no dictionary.

## Memory on this laptop

| Run | Free RAM, lowest | Commit charge, peak | SPIDY private memory, peak |
|---|---|---|---|
| 1 | 252 MB | 28.6 of 28.9 GB, near the limit | 1.9 GB |
| 2 | 243 MB | 28.7 of 29.9 GB | 398 MB |

The commit charge running near its limit explains the `std::bad_alloc` and image failures seen when several heavy tests ran at once (`docs/LIVE_VIDEO_REPORT.md`).

## Not covered by this audit

- **A full task with Qwen and the STT sidecar running.** The `qwen` and `stt` phases did not run. A task's traffic is the same localhost Ollama call (`src/main/providers/ollama.ts`), but this run did not measure it.
- **Raw audio and screen video.** Nothing is kept by default. That is checked in code and unit tests (`tests/unit/privacy.test.ts`), not by this audit.
