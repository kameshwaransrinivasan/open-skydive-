# Security and privacy

_Updated for 0.3.0 (27 December 2026): the only model is Qwen3.5-2B in Ollama on this computer; there is no cloud model and no speech-to-text._

## What leaves the computer

| Data | Goes to | When |
|---|---|---|
| A picture of the display or one window, control names and values, window titles, your instruction, custom instructions, remembered preferences | **Qwen3.5-2B in Ollama on this computer.** The address must be 127.0.0.1, localhost or [::1]; any other address, any other provider and any cloud tag are refused in code (`providers/index.ts` `assertQwen`). | Once per planning turn during a task, and once for the final check |
| Your voice | **Nobody.** There is no speech-to-text. The wake-word engine listens for "Spidy" / "Hey Spidy" on this computer and produces no text. | — |
| Pictures you attach in the panel | Qwen3.5-2B on this computer, with that instruction. JPEG at most 1600 px; photo metadata removed. | When you send them |
| What REA found | Qwen3.5-2B on this computer, if it is set up | During an investigation |
| Rebuild request and Craft's study | Craft Anything's builder, which SPIDY sets to Qwen3.5-2B through Ollama on this computer (`http://127.0.0.1:11434/v1`); cloud builders are turned off in SPIDY's private Craft settings | During a rebuild, after you agree |
| A website you ask REA to investigate | That website, loaded in a private headless browser | After you agree |
| Engine downloads | nodejs.org and github.com, pinned versions, SHA-256 checked | When you install REA or Craft Anything |

There is no telemetry. Nothing is sent to SPIDY's makers. Nobody trains a model on your data: Qwen3.5-2B runs on this computer and SPIDY COMPUTER trains nothing. A unit test (`U-privacy`) fails if any network host other than this computer or the pinned downloads appears in the source.

## Stored on this computer

| What | Where | Notes |
|---|---|---|
| Settings | `%APPDATA%\SPIDY COMPUTER\settings.json` | No keys. One model: Qwen3.5-2B. |
| Session history | `sessions/` | Text: instructions, their source (typed or SPIDY link), steps. Unencrypted; delete under Sessions. With history off, sessions are kept in memory only. |
| Memory | `memory.json` | Text preferences only, added when you ask it to remember. Passwords, one-time codes, PINs, card and account numbers and keys are refused (also in Tamil: கடவுச்சொல்). Edit, delete or reset in Settings › Memory. |
| Screen frames | **Not stored** | In memory only |
| Pictures you attach | **Not stored** | In memory for that task; history records only how many |
| Microphone audio | **Not stored** | Only the wake-word engine hears it, in memory |
| API keys | **None stored by 0.3.0** | Keys saved by earlier versions for removed models stay in Windows Credential Manager untouched; the start-up notice says so |
| SPIDY link token | `spidy-link.token` | Random; required for every pipe request |

## Controls

- **Consent.** Screen, control and microphone are off until you turn them on. They are enforced in the main process and the browser layer, not just the interface. Without microphone consent the wake word does not start, and muting pauses it.
- **You have priority.** Mouse or keyboard input that is not SPIDY's own cancels the current action and releases held keys. Esc twice, Stop, the stop shortcut (Ctrl+Alt+Backspace), the tray, and typing "stop / niruthu / நிறுத்து" all stop. If Windows removes the input hooks, the task stops.
- **Keep Focus** exempts only SPIDY's own windows (by process id) from takeover. Esc twice still works there.
- **Confirmation** before sending, posting, deleting, paying, signing in, account changes, terminal commands and rebuilds; before Enter in a web form field (not the address, search or find box), common send shortcuts (Ctrl+Enter, Alt+S, Ctrl+Shift+Enter) and delete shortcuts in messaging apps and browsers; before typing a card, Aadhaar or IBAN-like number you did not give; before opening a web address you did not name, starting an email, investigating a website, a click where no named control is, and a drag that ends at a bare screen position. Risk is recognised from English, Tamil and Tanglish words on the control and in the window. No answer within 60 s counts as no.
- **Passwords.** Never read, typed into or clicked, and blacked out in pictures (when the app marks the field for accessibility).
- **Untrusted content.** Text on screen, in documents or on websites is data. The prompt says so, and the gate judges each command itself, so on-screen text can raise the risk but never lower it or override your instruction.
- **Model output.** Thinking text is removed before parsing, and a looping, endless or over-long answer is stopped before it can act again (`providers/guard.ts`).
- **Wake word is not authentication.** "Hey Spidy" only opens the panel. Requests over the SPIDY link are not owner authentication either.
- **Pages** are sandboxed, with no Node access, a strict content policy, and a list of calls each window may make.
- **Engines** are downloaded over https at pinned versions, with SHA-256 checks for Craft and Node.

## Known limits

- The risk check is word-based (English plus Tamil and Tanglish stems). An icon-only button, or a name in another language, may not be recognised. Watch tasks that matter.
- SPIDY cannot see or control apps running as administrator, the sign-in screen or UAC prompts (Windows' own protection).
- Craft Anything lets its builder run commands in its project folder.
- Owner voice verification and PIN protection belong to SPIDY Brain, which is not on this computer. SPIDY COMPUTER does not claim to protect owner-only data on its own.
