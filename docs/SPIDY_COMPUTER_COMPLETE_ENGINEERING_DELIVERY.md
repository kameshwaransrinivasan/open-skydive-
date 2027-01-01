# SPIDY COMPUTER: engineering delivery, 1 January 2027

Branch `spidy-security-tinyasr-2027-01-01`, based on `origin/main` = `0034dae` (the audited commit). It is pushed
without force and not merged into `main`.

Status words:
- **PASS**: ran here and passed.
- **NOT RUN**: not executed, never counted as passed.
- **OWNER**: needs the owner at the computer or the owner's decision.

## What was implemented

| Area | Result | Detail |
|---|---|---|
| Deep Audit F1–F9 and #8, #10 | FIXED, each with a regression test | [DEEP_AUDIT_REMEDIATION_REPORT.md](DEEP_AUDIT_REMEDIATION_REPORT.md) |
| Privacy | 31 raw captures and workstation paths out of the tree; `.gitignore` blocks new ones; DPAPI at rest; password masking in every visible window, in model frames and recordings | same |
| Speech | TinyASR is the only engine (Rust/WASAPI `spidy-asr.exe`, Tamil model); Parakeet and all Python STT removed | [TINYASR_COMPLETE_INTEGRATION_REPORT.md](TINYASR_COMPLETE_INTEGRATION_REPORT.md), [TINYASR_TAMIL_ENGLISH_MIGRATION.md](TINYASR_TAMIL_ENGLISH_MIGRATION.md) |
| Architecture | decide ↔ intent import cycle removed; cycle check in CI; graph regenerated at HEAD and validated | [GRAPHIFY_FORENSIC_ARCHITECTURE_REPORT.md](GRAPHIFY_FORENSIC_ARCHITECTURE_REPORT.md) |
| Infrastructure | GitHub Actions CI (Windows), Dependabot (npm, cargo, actions), SECURITY.md, updated third-party notices | `.github/`, `SECURITY.md` |
| Cleanup | vLLM proof of concept removed; scripts and docs updated; 12 stale docs archived | — |

Unchanged:
- Qwen3.5-2B on local Ollama is the only model (now strictly 127.0.0.1).
- TTS was not touched.
- Round 11 modules (crash recovery, display checks, recording, ink and erase, session search) are kept.
- Graphify is kept as a local tool; its output is not published.

## What was removed

- `sidecars/spidy_stt_service.py` and its test helper.
- The Python and STT-folder settings and environment variables.
- The `sidecars` package resources.
- `scripts/vllm-poc/`.
- 31 raw capture files (kept privately outside the repository).
- Credential Manager commands in the helper.
- `test.*` in release helpers.

## Model files (committed, normal Git blobs under 100 MB)

| File | Bytes | SHA-256 |
|---|---|---|
| `resources/models/tinyasr/ta-te-kn-ml.tzf.gz` | 38,749,394 | `650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853` |
| `resources/models/tinyasr/silero_vad.onnx.gz` | 1,936,861 | `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13` |

Apache-2.0 `LICENSE` and `NOTICE.md` sit beside them. The English pack was not added; the owner chose the Tamil model
only.

## Build results

| Step | Result |
|---|---|
| `npx tsc --noEmit -p .` | PASS |
| `node scripts/build-native.mjs` (C# helper, test window, `cargo build --release --locked`) | PASS |
| `cargo test` | 3/3 PASS |
| `npm audit` | 0 vulnerabilities |
| `node scripts/check-asr-vendor.mjs` | PASS |
| `node scripts/check-cycles.mjs` | PASS (63 files, no cycles) |
| Installer `release/SPIDY-COMPUTER-Setup-0.3.0.exe` | built; 163,066,564 bytes; SHA-256 `79253ddb1e15510ff323650e21d3dfc8a346bfec85f9b14faa35dbc724584d5c`; **unsigned** (no certificate) |
| `node scripts/check-installer.mjs` (silent install to a temporary folder) | 12/12 PASS: files, notices, engine, model checksums, licence, no Python or Parakeet, no REA/Craft/Brain, **installed engine loads the packaged model (820 ms, 57 MB)**, uninstall |
| Full installed-app start (`--launch`) | NOT RUN in this check: an installed app uses the real profile by design. An earlier attempt started the installed app twice: it opens the panel (not the workspace), and only Chromium caches in the owner's profile were written (settings, sessions and memory unchanged) |

The installer is a build output and is not committed. It is in `release/` on this computer.

## Test results

| Kind | Suite | Result |
|---|---|---|
| Unit | 35 files | **589/589 PASS** |
| Integration (real helper, no input) | `helper-test-hooks` | PASS |
| Integration (Fixture app) | `password-mask` | 1/1 PASS |
| Integration (real speech engine, owner recordings) | `stt-replay` 12/12, `stt-mic-recovery` 3/3, `wake-longrun` 5/5 | PASS |
| Integration | `wake-dey` | **1/2**: one "Dey Spidy" recording wakes (OWNER decision) |
| Integration | `wake-accuracy` (90 recordings, live set): PRELIMINARY, labels from Parakeet transcripts, not audio-verified | confirmed wakes missed 1/27 (Parakeet 4/27); false wakes 0/21 (0/21); wake detected during speech 25/26 (17/23); "Dey Spidy" woke 1/2 (0/2) |
| Desktop (real mouse and keyboard) | `desktop`, `stop-e2e`, supported apps | **NOT RUN on this branch (OWNER)** |
| Microphone | live Tamil, English, Tanglish, wake, interruption, unplugging, 30-minute session | **NOT RUN (OWNER)** |
| Privacy runtime | `privacy-audit` (connections) | NOT RUN on this branch |
| Model | Qwen tasks (`qwen-*`) | NOT RUN on this branch |

## Performance (this laptop, TinyASR, 4 threads)

- Load 0.66–1.8 s; RSS 56–68 MB.
- About 2.0 cores during real-time replay.
- Partial lag p50 595 ms, p95 1,370 ms.
- English WER 18.1 % (30 synthetic clips).
- Tamil WER not measured: there are no verified references.

## Remaining issues

1. **REA and Craft Anything:** there is no product integration; they were removed on 28 Dec on the owner's instruction.
   Restoring them (source last in `888a32f`) needs the owner's decision. This is OWNER.
2. **Git history** still holds the raw captures. The plan is in [GIT_HISTORY_CLEANUP_PLAN.md](GIT_HISTORY_CLEANUP_PLAN.md);
   it is not executed and needs approval and a force-push.
3. **Wake phrase:** the "Hey Spidy" bias lets one "Dey Spidy" recording wake.
4. The desktop, microphone, privacy-audit and Qwen suites must be re-run by the owner before calling this a release.
5. The installer is unsigned. There is no LICENSE, by the owner's choice.
6. `start()` has no lifecycle test. Documentation is archived, not fully merged.

## Git

Commits from `751516f` (the owner's Round 12 work) to the branch head. List them with
`git log --oneline 0034dae..origin/spidy-security-tinyasr-2027-01-01`.

Repository: https://github.com/kameshwaransrinivasan/open-skydive-/tree/spidy-security-tinyasr-2027-01-01
