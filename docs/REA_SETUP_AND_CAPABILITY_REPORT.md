# REA Setup and Capability Report (Stage 1)

## Toolchain — CONFIRMED BY TEST
| Component | Version / location |
|---|---|
| REA (rea-agents) | 7.2.0, `~/.claude/TRADEXZEN/.research-tools/rea-run/node_modules/rea-agents`, Node 24.24.0; MCP registration in `~/.claude.json` → `mcpServers.rea` |
| Ghidra | 12.2 (NSA release `Ghidra_12.2_build`, zip SHA-256 `2c2cd776…a7be67` verified) at `C:\Users\kames\tools\ghidra_12.2_PUBLIC` — installed 2026-12-30 with owner approval |
| JDK | Eclipse Temurin 25.0.5.1+2 (zip SHA-256 `849d380a…5eb5b` verified) at `C:\Users\kames\tools\jdk-25.0.5.1+2` |
| Env | User env `GHIDRA_INSTALL_DIR`, `JAVA_HOME`; REA registration env also `GHIDRA_HEADLESS_MAXMEM=4G`, `REA_GHIDRA_STARTUP_TIMEOUT_MS=2400000` |
| Heap | `ghidra_12.2_PUBLIC\support\analyzeHeadless.bat` `MAXMEM_DEFAULT` 2G→4G (original kept as `analyzeHeadless.bat.orig`) |
| Config backups | `C:\Users\kames\SPIDY-backups\2026-12-30-rea-ghidra-setup\` |

`rea setup --client claude-code` doctor: Ghidra provider **available**, 10/10 checks healthy. IDA not configured; Hopper and Kuna are unsupported on Windows; JADX not needed.

## Capability matrix against Skydive
| REA capability | Result | Label |
|---|---|---|
| `inspect_desktop_application`, `inspect_pe_imports`, `inspect_native_exports`, `inspect_file_strings` | worked (static) | CONFIRMED BY REA |
| `observe_native_ui`, `sample_windows_process` (medium integrity) | refused: "elevated or protected processes cannot be observed without matching privileges" | NOT ACCESSIBLE |
| same, Claude Code run as administrator | worked read-only (UIA tree, screenshot, modules, handles) | CONFIRMED BY REA |
| `binary_overview` (Ghidra), attempt 1 | timeout at 330 s | — |
| attempt 2 (40-min deadline, 2 GB heap) | `OutOfMemoryError: Java heap space` | — |
| attempt 3 (4 GB heap) | **succeeded**: 25,048 functions, 20,341 strings | CONFIRMED BY REA |
| Decompile `FUN_1406b3d90` (mouse-hook body) | failed (overlapping instructions) | NOT ACCESSIBLE |
| Server-side model, prompts, planning | out of reach of any local tool | NOT ACCESSIBLE |

## Instruments written for live tests (dev-only, `scripts/qa/`, uncommitted)
- `skydive-observer.ps1` — metadata only (cursor, idle, foreground, Skydive CPU/memory/threads/UDP/TCP); no pixels, no audio.
- `input-origin-recorder.ps1` — LL hooks; logs injected flag + `dwExtraInfo`, no key codes. Verified with a tagged SendInput (`0x5EED`).
- `mic-level-meter.ps1` — loudness only. **Retired** at the owner's request; not used after L03 started.

## Evidence bundles
`docs/rea/evidence/stage1-static-01.json`, `stage1-live-admin-01.json`, `stage1-ghidra-input-01.json`.
