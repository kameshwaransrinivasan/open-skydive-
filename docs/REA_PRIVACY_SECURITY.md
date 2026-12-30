# REA Privacy and Security — Skydive (Stage 1)

## What Skydive sends — CONFIRMED BY REA
Consent text: Skydive "sends a live view of your screen to OpenAI and can click and type across apps". Microphone audio (Opus) and screen video (H.264) go over WebRTC to a ChatGPT realtime endpoint while a session is connected — including an **idle** connected session (L02, OBSERVED connection; content INFERRED).

## Local data — OBSERVED
- Task store: titles/states/timestamps in plaintext; reasoning, command and command-result payloads **encrypted** (`ciphertext`). Not decrypted.
- `memory.md`, `preferences.md`, custom instructions.

## Protections — CONFIRMED BY REA
- Own overlays excluded from screen capture (`SetWindowDisplayAffinity`).
- Approval/review UI accepts only hardware-origin input (D-12) — the agent cannot approve its own action.
- Elevated windows block injected input (OS rule); Skydive reports it instead of escalating.
- Held-input release on failure ("attempts to release held input"); held-key snapshot on hook start.
- Windows privacy entry for programmatic capture (`ms-settings:privacy-graphicscaptureprogrammatic`).

## Observations of concern (factual, no conclusion drawn)
- Sessions were observed opening without a spoken instruction (F-L01-U1, L02, session 6). While connected, screen video and microphone are, per the design above, available to the remote model. Trigger causes are UNEXPLAINED/UNVERIFIED.

## Investigation conduct
No modification, injection, decryption, credential/cookie/token access or TLS interception was performed. Read-only REA observation under administrator rights was approved by the owner.

## Relevance to SPIDY
SPIDY is local-only: no audio or screen leaves the machine. Adopt: own overlays excluded from capture; approval UI accepting hardware input only; release held input on any failure; visible indicator whenever SPIDY is listening or acting.
