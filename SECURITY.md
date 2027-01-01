# Security policy

SPIDY COMPUTER is a Windows desktop agent that can see the screen and move the mouse and keyboard. Security problems in
it can matter more than in an ordinary app, so please report them privately.

## Reporting a vulnerability

- Use GitHub's private vulnerability reporting on this repository (**Security › Report a vulnerability**). Please do not
  open a public issue for a security problem.
- Include the version or commit, what you did, what happened, and what you expected. A proof of concept helps.
- Never send real passwords, keys, recordings or screenshots of your own accounts. Use dummy data.

You should get an acknowledgement within 7 days. Fixes are made on a branch, with a regression test, and released
before details are published.

## Supported versions

Only the latest commit on `main` and the latest installer are supported.

## What is in scope

- The safety gate (`src/main/agent/decide.ts`): any way to make SPIDY send, delete, pay, publish, change security
  settings or press risky key combinations without the person's confirmation.
- The native helper (`native/Helper.cs`) and its pipe: any way for another program or user to drive input, read the
  screen or reach `test.*` commands in a release build.
- The speech engine (`native/asr`): loading an unverified model, reading files it was not asked to read, or writing
  audio to disk.
- Privacy: any path by which screen pictures, typed text, audio, password fields or memory leave the computer or are
  stored unprotected. The only network peer SPIDY uses is Ollama on 127.0.0.1.
- IPC between Electron windows, and the renderer's access to Node.

## Design summary

Read [docs/SECURITY_AND_PRIVACY.md](docs/SECURITY_AND_PRIVACY.md) for the full model and
[docs/DEEP_AUDIT_REMEDIATION_REPORT.md](docs/DEEP_AUDIT_REMEDIATION_REPORT.md) for the 1 January 2027 audit fixes. In short:

- One local model (Qwen3.5-2B on Ollama, loopback only). No cloud model, no telemetry.
- Risky actions wait for the person's OK; the person's own mouse or keyboard takes over at once; Esc Esc stops.
- The helper's pipe is per-user, with an explicit DACL, a random name per session and a token. Release helpers refuse
  every `test.*` command.
- Password fields in every visible window are blacked out in model pictures and recordings.
- Sessions and memory are encrypted at rest with Windows DPAPI; secrets are refused by memory.
- The Tamil speech model is checked against its SHA-256 before it is loaded; a mismatch stops the engine.
