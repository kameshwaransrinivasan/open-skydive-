# Deep Audit remediation report

Branch `spidy-security-tinyasr-2027-01-01`, 1 January 2027, on the owner's laptop (Windows 11 Home 26200, i5-11400H,
8 GB RAM, RTX 3050 Laptop 4 GB). The baseline is the Deep Audit of commit `0034dae`. The owner's copy of it is kept
outside the repository in `SPIDY-backups/pre-remediation-2027-01-01/`.

Status words: **FIXED** means a code change plus a regression test that passed here. **NOT RUN** means it was not
executed; it is never counted as passed. **OWNER** means it needs the owner at the computer (microphone, real desktop,
decisions).

## 1–3. Findings, reproduction and fixes

Every finding was first reproduced against `0034dae` plus the owner's uncommitted Round 12 work. That work was
committed first as `751516f`, with a backup tag `backup/pre-remediation-wip-2027-01-01` and a patch and tar outside
the repository.

| # | Finding (audit) | Reproduced | Fix | Commit | Regression test | Status |
|---|---|---|---|---|---|---|
| F1 | `hold` + `press` bypassed the gate (hold Ctrl, press Enter = unconfirmed Ctrl+Enter) | yes | Held modifiers are folded into every later press and type check; typing while Ctrl or Alt is held is refused | 848c20b | `security-regressions` F1 ×2 | FIXED |
| F2 | `SLIPSTREAM_TEST_INPUT=1` enabled `test.*` in shipped helpers | yes | `test.*` compiled out of release builds (`#if`); the packaged app passes no test variable | 129b5f2 | `helper-test-hooks` (release helper refuses `test.*` with both variables set) | FIXED |
| F3 | External Python STT code run from old folders (`sys.path`, `SPIDY_STT_ROOT`) | yes | Parakeet and every Python path removed; speech runs in the app's own `spidy-asr.exe` with checksummed model files | f34fddf, a65cb80 | `privacy` "Deep Audit F3" (no python.exe, `sys.path.insert`, `SPIDY_STT_ROOT` or Parakeet; packaged resources hold no sidecars) | FIXED |
| F4 | Vulnerable build dependencies (tar, minimatch, semver) | yes (`npm audit`) | Scoped `overrides` | e35647f | `npm audit`: 0 vulnerabilities (prod and dev); CI step | FIXED |
| F5 | Static named pipe with default security | yes | Helper-owned pipe with a per-user DACL, a random name per session, a session token, connection limit and idle timeout | da53364 | `spidy` "SPIDY link … (audit F5)", `spidy-link` integration (DACL read back) | FIXED |
| F6 | Unused Credential Manager commands (`vault.*`) | yes | Removed from the helper | 06fc2fc | `helper-test-hooks` F6 | FIXED |
| F7.1 | URL query and path leakage (a named site could carry unsaid text) | yes | A site name may not carry a path or search text the person did not say | 848c20b | F7.1 | FIXED |
| F7.2 | Test hooks reachable in production | yes | As F2 | 129b5f2 | as F2 | FIXED |
| F7.3 | Risky names on non-button roles were not confirmed | yes | Every pressable role with a risky name asks first | 848c20b | F7.3 | FIXED |
| F7.4 | Windows Settings URIs opened without confirmation | yes | Ordinary pages open; security and privacy pages always ask | 848c20b | F7.4 | FIXED |
| F7.5 | Start menu and Windows search could run commands | yes | Start alone, Windows search and Enter in Start ask first | 848c20b, c698fd9 | F7.5 | FIXED |
| F8 | A lone carriage return was not treated as Enter | yes | CR, CRLF, U+2028/2029 count as Enter | 848c20b | F8 | FIXED |
| F9 | Predictable anti-spoofing input tags | yes | 64-bit tags from the OS CSPRNG | 06fc2fc | `helper-test-hooks` F9 (16 hex digits, distinct) | FIXED |
| #8 | Password masking only in the window in front; recordings unmasked | yes | Helper `passwords.visible` reads every visible window on the region (SPIDY's own left out); unreadable windows are blacked out whole. Model frames and observer stills use it. Recordings encode a masked canvas, and frames stay black until the first mask arrives | a36e2a3 | `password-mask` integration (Fixture app's dummy password box found while not in front; skipPids and regions), `round11` 30-minute limit | FIXED (unit + integration); live recording review OWNER |
| #10a | JPEG zero-length segment loop, PNG decompression bomb | yes | Bounds checks, pixel cap, `maxOutputLength` | fc85bb5 | "#10 frame decoder bounds" ×2 | FIXED |
| #10b | `isLocalUrl` accepted user info, paths and queries | yes | `localOrigin`: http loopback only, fixed paths, localhost pinned to 127.0.0.1; Ollama refuses anything else | fc85bb5 | "#10 strict local Ollama address" | FIXED |
| #10c | Memory secret filter missed modern tokens | yes | GitHub, GitLab, Slack, AWS, Stripe, JWT, PEM and bearer patterns | fc85bb5 | "#10 modern credential formats" | FIXED |
| #10d | Environment overrides (data folder, test mode) honoured in the installed app | yes | Read only when not packaged | fc85bb5 | "#10 no environment overrides" | FIXED |
| #10e | Sessions and memory stored in plain text | yes | DPAPI through Electron safeStorage; old plain files still load | fc85bb5 | "#10 protected at rest" | FIXED |
| §3.1 | 31 raw desktop captures and workstation paths in the public tree | yes | Removed from the tree, moved to a private backup, `.gitignore` blocks new ones, paths scrubbed | 467ac08 | `privacy` scan | FIXED in the tree; **history still holds them** (see §12) |
| §3.1 | Unrun vLLM proof of concept | yes | Removed | db534de | — | FIXED |
| §3.1 | Stale `shots.mjs`, Slipstream `.env.example` | yes | Updated to current tabs, state and variables | db534de | `node --check` | FIXED |
| §3.1 | Contradictory `.gitignore` rules for Graphify | yes | One rule: `graphify-out/` is never committed | 467ac08 | — | FIXED |
| §3.2 | Overlapping and stale docs (Parakeet, 0.2.0) | yes | 12 moved to `docs/archive/` with links rewritten | 81c9d19 | — | FIXED (partial consolidation, see §12) |
| Graph | decide.ts ↔ voice/intent.ts import cycle | yes | Shared data moved to `spidy/early-targets.ts`; `scripts/check-cycles.mjs` in CI | 57bce95 | cycle check reports the old cycle at the previous commit and none now | FIXED |
| §3.2 | Dead exports | partly | `MAX_RECORDING_MS`/`DRAIN_MS` are now used by the limit test; the rest were reviewed and left (public helper types) | — | — | Reviewed, no change |
| Licence | Root LICENSE | — | Owner: "Skip LICENSE for now". Third-party notices are updated | — | — | Deferred by owner |

## 4. Files changed

See `git diff --stat 0034dae..HEAD`. Main areas: `src/main/agent/decide.ts`, `desktop-live.ts`, `frame-pad.ts`,
`spidy/voice.ts`, `spidy/engine-check.ts`, `spidy/memory.ts`, `spidy/early-targets.ts` (new), `voice/tanglish.ts`
(new), `providers/local-url.ts` (new), `store.ts`, `main.ts`, `ui/capture.ts`, `ui/settings.tsx`; `native/Helper.cs`;
`native/asr/**` (new); `resources/models/tinyasr/**` (new); removed `sidecars/spidy_stt_service.py` and
`scripts/vllm-poc/`; tests, scripts, CI and docs.

## 5. Security regression tests

All of these ran on this laptop on 1 January 2027:

| Suite | Result |
|---|---|
| `npx tsc --noEmit -p .` | clean |
| `npx vitest run tests/unit` (35 files, including `security-regressions`, `privacy`, `round11`) | **589/589 PASS** |
| `tests/integration/helper-test-hooks.test.ts` (F2, F6, F9 on the real helpers) | PASS |
| `tests/integration/spidy-link.test.ts` (F5) | PASS (run during F5, commit da53364) |
| `tests/integration/password-mask.test.ts` (#8, Fixture app, no real credentials) | 1/1 PASS |
| `node scripts/check-cycles.mjs` | no runtime import cycles (63 files) |
| `npm audit` (prod and dev) | 0 vulnerabilities |
| `node scripts/check-asr-vendor.mjs` | vendor files and model checksums match |
| `cargo test` (native/asr) | 3/3 PASS |

## 6. Privacy validation

- The tree holds no raw captures, recordings, datasets or personal paths (`privacy` unit scan).
- The speech engine has no file writes and the vendored TinyASR has no network code (unit checks).
- Memory and sessions are encrypted at rest.
- Password fields in every visible window are masked in model frames and recordings (integration test with a dummy
  password).
- `tests/integration/privacy-audit.test.ts` (connections stay on 127.0.0.1) is **NOT RUN** on this branch. It last
  passed before the TinyASR change.

## 7. TinyASR migration evidence

See [TINYASR_TAMIL_ENGLISH_MIGRATION.md](TINYASR_TAMIL_ENGLISH_MIGRATION.md) and
[TINYASR_COMPLETE_INTEGRATION_REPORT.md](TINYASR_COMPLETE_INTEGRATION_REPORT.md). In short:

- One engine: TinyASR `ta-te-kn-ml` (Tamil used), with a Rust/WASAPI sidecar on the existing JSONL protocol.
- Model: `ta-te-kn-ml.tzf.gz`, 38,749,394 bytes, SHA-256 `650a602c…4853`. VAD: `silero_vad.onnx.gz`, 1,936,861
  bytes, SHA-256 `4f4fd094…7fbc13`. A model with one flipped byte is refused.
- Measured results:
  - stt-replay 12/12, stt-mic-recovery 3/3, wake-longrun 5/5.
  - Wake accuracy, PRELIMINARY (labels from Parakeet transcripts, not audio-verified): confirmed wakes missed 1/27
    (Parakeet 4/27), false wakes 0/21 (0/21), detected during speech 25/26 (17/23), "Dey Spidy" woke 1/2 (0/2).
  - English WER 18.1 % on 30 synthetic SAPI clips.
  - Tamil is qualitative only, because no verified references exist.
- "Dey Spidy must not wake" fails for one of two recordings (`wake-dey` 1/2). This is an owner decision.

## 8. 82-feature status

This branch promoted no row. `docs/82_FEATURE_ACCEPTANCE_MATRIX.md` stays the authority. Voice rows (VOI-*) now run
on TinyASR: their automated evidence was re-run (above), but live-microphone acceptance is OWNER. REA and Craft
Anything: see §12.

## 9. Real-world acceptance

| Area | Status |
|---|---|
| Real microphone: Tamil, English and Tanglish commands, live wake, interruption, unplugging a real mic, Windows privacy switches, 30-minute live session | **NOT RUN (OWNER)** |
| Real mouse and keyboard desktop suite (`desktop.test.ts` and related) | **NOT RUN on this branch (OWNER)**. The safety fixes changed the gate, so it must be re-run before release |
| Screen recording review with a dummy password window visible | **NOT RUN (OWNER)**: masking is integration-tested, but no recorded file was reviewed by eye |
| Replayed owner recordings through the real engine | PASS (see §7) |

## 10. Hardware performance

TinyASR on this laptop, 4 threads, real-time replay of 69 s:

- Load 1.8 s; RSS 56–68 MB.
- About 2.0 CPU cores.
- Partial lag p50 595 ms, p95 1,370 ms.
- 0 dropped blocks.

Concurrent Qwen plus TinyASR was **NOT RUN** on this branch.

## 11. Build and installer

See [SPIDY_COMPUTER_COMPLETE_ENGINEERING_DELIVERY.md](SPIDY_COMPUTER_COMPLETE_ENGINEERING_DELIVERY.md) for the
installer result.

## 12. Remaining risks

1. **Git history** still holds the 31 captures, 12 path lines and the owner's e-mail on 10 commits. A rewrite plan is in
   [GIT_HISTORY_CLEANUP_PLAN.md](GIT_HISTORY_CLEANUP_PLAN.md). Not executed: it needs the owner's approval and a
   force-push.
2. **REA and Craft Anything.** No product integration exists in the current code. It was removed on 28 December 2026
   on the owner's earlier instruction (`REA_CRAFT_REMOVAL.md`; last present in `888a32f`; the engines installed under
   `%LOCALAPPDATA%\Slipstream\engines` were kept). The 1 January instruction makes both mandatory. Restoring about 400
   lines of engine, installer and MCP client code reverses a standing owner decision, so it is **not done and needs the
   owner's choice**. REA is still used as the engineering tool (the REA MCP server, `docs/rea/`, the skydive-parity
   skill).
3. **Wake phrase:** the "Hey Spidy" bias makes one "Dey Spidy" recording wake.
4. **English** goes through the Tamil pack (WER 18.1 % on synthetic speech). A second, English pack was not added, to
   keep one engine and 8 GB headroom. This is the owner's decision.
5. Documentation consolidation into one canonical file per area is partial: the old files are archived, not merged.
6. The desktop, microphone and privacy-audit suites have not been re-run on this branch (§9).

## 13. Commits and push

See the delivery report for the pushed hashes. The branch is pushed without force; nothing is merged into `main`.
