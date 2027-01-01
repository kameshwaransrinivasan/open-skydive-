# SPIDY ecosystem integration

_Updated for 0.3.0 (27 December 2026): SPIDY-STT is no longer used (speech-to-text is not allowed); the wake word only opens the panel._

## What exists on this computer

| Component | Path | State |
|---|---|---|
| SPIDY-STT | `C:\SPIDY-STT` | **Not used since 0.3.0** (speech-to-text is not allowed). SPIDY COMPUTER does not start or read it. |
| SPIDY-WakeWord | `C:\SPIDY-WakeWord` | Used for the wake word only (archive/WAKEWORD_INTEGRATION.md). The folder is fixed; a setting cannot point it elsewhere. If it is missing, the wake word cannot run and Settings › Voice says so. **At the 27 December 2026 review the folder was not on this computer.** |
| **SPIDY Brain** | `C:\SPIDY-BRAIN` | **Not found.** Nearby folders (`C:\SPIDY-TRAINING`, `C:\ReverseCraftAI`, `~/.gemini/antigravity/brain`) are something else. |

Because Brain is missing, no Brain API was assumed or called. SPIDY COMPUTER does not duplicate Brain's memory, decision engine, owner voice verification or PIN. It keeps only its own short preference memory (SET-07), which is clearly separate.

## Two ways to run

1. **On its own.** Start SPIDY COMPUTER from the Start menu or tray. All features work without Brain.
2. **Called by the SPIDY assistant.** A local Windows named pipe, `\\.\pipe\spidy-computer`, carries one JSON object per line:

```
→ {"token":"<64 hex>","method":"instruct","params":{"text":"Open Notepad"}}
← {"ok":true,"result":"accepted"}
```

| Method | Does |
|---|---|
| `status` | Run state, status line, last answer, session, wake-word state, model (Qwen3.5-2B) |
| `instruct` | Same path as typing; up to 4000 characters; shown as "from SPIDY" in the session |
| `stop` | Same as the Stop button |
| `show` | Shows the panel |

- **Token.** 32 random bytes in `%APPDATA%\SPIDY COMPUTER\spidy-link.token`, inside your own user profile (Windows lets only your account and administrators read it), and checked in constant time. Wrong or missing tokens are refused and counted.
- No TCP port is opened. The pipe is a Windows named pipe, and every request needs the token, so another computer or another user cannot drive SPIDY without it. It can be turned off in Settings › Integrations.
- Instructions from the pipe go through the same safety gate, confirmations and the same single local model (Qwen3.5-2B) as anything typed. A request from SPIDY is **not** owner authentication.
- A client is included: `bridgeCall(token, method, params)` in `src/main/spidy/bridge.ts`.

Tested in `U-spidy` "SPIDY link" over a real named pipe: status, instruct and stop with the right token; a wrong token and an unknown method are refused.

## When SPIDY Brain is found

Tell SPIDY COMPUTER where Brain is, and give it Brain's documented interface. Then:

- Brain calls the pipe above to hand over desktop tasks.
- Protected data and apps keep Brain's owner-voice and PIN check. SPIDY COMPUTER would ask Brain before acting on anything marked protected; it does not have that list today.
- Memory stays in Brain. SPIDY COMPUTER's own memory can be turned off in Settings › Memory.
