# SPIDY Brain integration report

> **Deferred (owner, 28 December 2026):** SPIDY Brain is outside this release. It is not restored, connected, started or tested, and it is not counted as a gap. This page is kept only as the record of the 28 Dec check.

Date: 28 December 2026. Evidence only. Nothing here is simulated.

## Result

**NOT CONNECTED. BLOCKED on a missing component.** SPIDY COMPUTER has no live link to SPIDY Brain,
and no test claims one.

## What was looked for, and what was found

| Check | Result |
|---|---|
| `C:\SPIDY-BRAIN` | Does not exist |
| Any `*BRAIN*` folder on C: or G: (top level, user profile, My Drive) | None |
| SPIDY Brain code anywhere on this computer | Yes: `C:\SPIDY-TRAINING\archive\application\brain\` (Python: `core.py`, `access.py`, `memory.py`, `protect.py`, `registry.py`, `model.py`, `speech.py`, `personal.py`) |
| State of that code | Archived. `C:\SPIDY-TRAINING\archive\README.md`: "To run SPIDY Brain and its tests again, copy the content of `application/` over a copy of the project folder." Milestone 1 was approved on 23 Dec 2026 and tested with a scripted model only |
| Brain's own spec of how it reaches a desktop agent | `specifications/SPIDY_BRAIN_INTEGRATION_v0.2.md` §4: "Desktop: `observe()`, `act()`, `verify()` — Simulated" |
| Any reference in Brain to SPIDY COMPUTER or its pipe `\\.\pipe\spidy-computer` | None (grep of `archive/application` for `pipe`, `spidy-computer`, `spidy computer`: no hits) |

## The interface SPIDY COMPUTER offers today

`src/main/spidy/bridge.ts` exposes a local Windows named pipe, `\\.\pipe\spidy-computer`.
- **Token:** every request carries a token. SPIDY COMPUTER writes the token to its own data folder (`spidy-link.token`).
- **Methods:** `status`, `instruct {text}`, `stop`, `show`. Each message is one JSON object per line.
- **Path:** requests run through the same agent, safety gate, confirmations, Stop and takeover as the person's own words.
- **Not authentication:** the link is not owner authentication. SPIDY-TRAINING's rule: "A wake event is never authentication", and protected data needs Brain's voice check and PIN.
- **Tests:** covered by unit tests with a real pipe, called from Node.

## What a real connection needs (not done, not invented)

1. The owner decides whether Brain stays archived or is restored, for example to `C:\SPIDY-BRAIN`.
2. On the Brain side, a desktop adapter would implement Brain's `observe/act/verify` contract by calling the pipe above. Brain is the owner's code under the SPIDY-TRAINING rules ("Never bypass SPIDY Brain security"; the owner approves each day). Writing it is outside this repository and was not done.
3. Then an end-to-end test: Brain → pipe → SPIDY COMPUTER → result back to Brain, with Brain's access levels enforced on the Brain side.

Until then, the matrix row for the SPIDY link stays at what its own tests show: the pipe works from a Node client. It is never reported as a working Brain connection.
