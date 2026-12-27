# Original Skydive: installation and access check (phase 1)

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** Its findings about Skydive are unaffected. Its mention of Qwen3-VL refers to the 0.2.0 model, which 0.3.0 replaced with Qwen3.5-2B.

23 December 2026, about 23:10. This check only read things. Nothing in the ChatGPT app was clicked, changed, updated or signed into. No chat titles, chat text or project names are copied here.

The public-documentation investigation done with REA is in `SKYDIVE_REA_FORENSIC_INVESTIGATION.md`; the IDs F01–F25 below are its findings. This report adds what is actually on this computer.

## Result: Skydive is NOT available on this computer, so it was not tested

| Check | Method | Result | Label |
|---|---|---|---|
| Windows version | `Win32_OperatingSystem` | Windows 11 Home Single Language 10.0.26200 (build 26200). Skydive needs build 19041 or later (F03). | DIRECTLY OBSERVED: **meets the requirement** |
| ChatGPT desktop app | `Get-AppxPackage` | `OpenAI.ChatGPT-Desktop` **1.2026.190.0**, installed 10 July 2026. Its executable is `app\ChatGPT Classic.exe`; it was running (6 processes) and the window title is "ChatGPT Classic". | DIRECTLY OBSERVED |
| Is this version recent enough? | Compared with REA evidence | OpenAI's Skydive demo was published on 14 December (REA `rea-my08t3up-e3cd71`, YouTube `publishDate`). The docs say "Update your ChatGPT desktop app to the latest version" (node 287). The installed build is about five months older than the launch. | INFERRED: **too old** |
| Skydive entry point | UI Automation, read only: the app's button names | The docs place a **Skydive** button next to your profile in the sidebar (node 287). It is **absent**: the sidebar has New chat, Search, Library, Projects and Open profile menu. The only element named "Skydive" is the title of one of your own chats, not the entry button. | DIRECTLY OBSERVED: **no entry point** |
| Plan eligibility | Not checked | At launch, Skydive is offered on Pro (outside the EEA, UK and Switzerland), or with a Business Premium seat. On Windows it also needs the rollout to reach your account (nodes 274, 277, 291). Your plan was not read, because that would mean opening the profile menu. | UNKNOWN |
| Microphone permission | Windows ConsentStore (HKCU) | Global: Allow. `OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0`: **Allow**. | DIRECTLY OBSERVED |
| Screen permission | Windows ConsentStore (HKCU) | Programmatic screen capture: global Allow. Windows has no per-app entry for this app; the app declares `runFullTrust`, `microphone` and `webcam`. Skydive's own screen and control consent would appear inside the app on first use. | DIRECTLY OBSERVED (the Windows layer only) |

### The exact reason Skydive is unavailable

1. **The installed app predates Skydive.** Version 1.2026.190.0 is "ChatGPT Classic", from July 2026, and has no Skydive button.
2. **Plan and rollout are unconfirmed.** Even on the latest app, Skydive needs Pro or a Business Premium seat, and the Windows rollout has to reach your account.

Only you can fix either of these. Updating or replacing the official app is your decision, and this investigation must not change it.

## What this means for the benchmark

- Phase 2, observing Skydive with REA, and phases 3–4, running the same tests on both apps, **cannot be done until Skydive is available**. No Skydive result in any report is measured. Every "Skydive" cell stays **NOT OBSERVED**, or **PUBLICLY DOCUMENTED** with an F-number.
- REA has no tool for driving a native desktop app. Once Skydive is available, the plan is to observe it **from outside**:
  - you speak or type the identical scenario
  - SPIDY's own screen capture and helper timestamps record what happened, on the same computer and from the same starting state
  - every finding gets an evidence ID that points to a saved timing file. Screen recordings are not saved; only timings and a text description are kept.

  No traffic interception, no reading of the app's private files and no bypassing of protections.
- SPIDY's side can be measured now: `qwen3-vl:2b-instruct` is configured in SPIDY's Settings › Models, and Ollama is serving it. Those numbers are not a comparison until the Skydive side exists.
