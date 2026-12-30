# REA Initial Environment Report (Stage 1)

Date 2026-12-30 · Machine: owner's laptop, Windows 11 Home Single Language 10.0.26200, x64, 7.7 GB RAM, NVIDIA + Intel GPUs (encoder MFTs for both are loaded by Skydive, see REA_VISUAL_PIPELINE).
Repository: `C:\Users\kames\claude code`, branch `spidy-final-gap-closure`, HEAD 73240c0. **No SPIDY source was changed during Stage 1.**

## Reference application — OBSERVED IN LIVE APPLICATION
| Item | Value |
|---|---|
| Package | `OpenAI.Codex` 26.1218.14179.0 (MSIX, `C:\Program Files\WindowsApps\OpenAI.Codex_26.1218.14179.0_x64__2p2nqsd0c76g0`) |
| Host | `app\ChatGPT.exe` — Electron / Chromium 159 |
| Skydive | `app\resources\skydive\Skydive.exe` 13,895,984 B, SHA-256 `ece36075547048ea3069fbbafd1dde77dcd93ccc784b2a82a493faef009f60ee` |
| RTC | `app\resources\skydive\SkydiveRTC.dll` 10,467,120 B |
| Also installed | `OpenAI.ChatGPT-Desktop` 1.2026.190 (no Skydive) |
| Account | Skydive enabled; onboarding 2026-12-30T03:31:36Z |
| Process | Skydive.exe ran as PID 28896 (from 09:01:34), later PID 1572 after a restart not performed by Claude |

## Other software relevant to the investigation (OBSERVED)
`codex-computer-use-swift.exe` (child of ChatGPT.exe), ASUS `GlideXRemoteService.exe`, `ego.exe`, Claude desktop and `chrome-native-host.exe`. Any of these can generate input; none is accused of anything.

## Privilege context
- Normal (medium-integrity) session: REA live UI/process tools were **refused** against Skydive (UIAccess). See REA_SETUP_AND_CAPABILITY_REPORT.
- Owner approved running Claude Code **as administrator** (option A). REA live tools then worked read-only.

## Constraints in force
No modification, patching, injection or decryption of the reference app. No tokens, cookies or session identifiers read. Skydive's encrypted task-store payloads were **not** decrypted. Microphone/audio instruments stopped at the owner's request ("without microphone and audio").
