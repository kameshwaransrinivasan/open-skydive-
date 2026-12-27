# Security and privacy

## What leaves the computer

| Data | Goes to | When |
|---|---|---|
| A picture of the display or one window, control names and values, window titles, your instruction, custom instructions, remembered preferences | The model you chose. With Ollama or LM Studio it stays on this computer; with Gemini it goes to Google. | Once per planning turn during a task |
| Your voice | **Nobody.** Parakeet and the wake word run on this computer. | — |
| Pictures you attach in the panel | The model you chose, with that instruction. JPEG at most 1600 px; photo metadata removed. | When you send them |
| Live API check | Google: test prompts, random synthetic test frames (a shape, colour and number) and Windows' synthetic voice. Never your screen, your microphone or your voice. The report (`test-results/gemini-live.json`, `.log`) is checked to contain no key. |
| What REA found | The model you chose, if one is set | During an investigation |
| Rebuild request and Craft's study | The coding agent Craft Anything uses | During a rebuild, after you agree |

There is no telemetry. Nothing is sent to SPIDY's makers.

**Gemini and training.** SPIDY COMPUTER trains nothing. Google's terms say that prompts sent on the **unpaid** Gemini API tier may be used to improve Google's products; prompts on a paid (billing-enabled) key are not. Use a paid key if screen pictures must not be used that way.

## Stored on this computer

| What | Where | Notes |
|---|---|---|
| Settings | `%APPDATA%\SPIDY COMPUTER\settings.json` | No keys |
| Session history | `sessions/` | Text: instructions, raw and normalized transcripts, steps. Unencrypted; delete under Sessions. |
| Memory | `memory.json` | Text preferences only. Passwords, one-time codes, PINs, card and account numbers and keys are refused (also in Tamil: கடவுச்சொல்). Edit, delete or reset in Settings › Memory. |
| Screen frames | **Not stored** | In memory only |
| Pictures you attach | **Not stored** | In memory for that task; history records only how many |
| Microphone audio | **Not stored** | In memory per utterance. The noise-cancel temp files are deleted straight after use. |
| Gemini key | Windows Credential Manager, `SPIDY COMPUTER/model-<id>` | Never in files, pages, logs or screenshots. It can be changed, or deleted with "Delete the saved key". |
| SPIDY link token | `spidy-link.token` | Random; required for every pipe request |

## Controls

- **Consent.** Screen, control and microphone are off until you turn them on. They are enforced in the main process and the browser layer, not just the interface. Without microphone consent neither the STT nor the wake word starts.
- **You have priority.** Mouse or keyboard input that is not SPIDY's own cancels the current action and releases held keys. Esc twice, Stop, the stop shortcut (Ctrl+Alt+Backspace), the tray, and saying "stop / niruthu / நிறுத்து" all stop. If Windows removes the input hooks, the task stops.
- **Keep Focus** exempts only SPIDY's own windows (by process id) from takeover. Esc twice still works there.
- **Confirmation** before sending, posting, deleting, paying, signing in, account changes, terminal commands and rebuilds. It is recognised from English, Tamil and Tanglish words on the control and in the window. No answer within 60 s counts as no.
- **Passwords.** Never read, typed into or clicked, and blacked out in pictures (when the app marks the field for accessibility).
- **Untrusted content.** Text on screen, in documents or on websites is data. The prompt says so, and the gate judges each command itself, so on-screen text can raise the risk but never lower it or override your instruction.
- **Wake word is not authentication.** "Hey Spidy" only opens listening. Requests over the SPIDY link are not owner authentication either.
- **Keys** are sent only to the address they were saved for; changing the address deletes the key. They are never sent over plain http to another computer, and are removed from error messages. LM Studio is restricted to localhost.
- **Pages** are sandboxed, with no Node access, a strict content policy, and a list of calls each window may make.
- **Engines** are downloaded over https at pinned versions, with SHA-256 checks for Craft and Node.

## Known limits

- The risk check is word-based (English plus Tamil and Tanglish stems). An icon-only button, or a name in another language, may not be recognised. Watch tasks that matter.
- SPIDY cannot see or control apps running as administrator, the sign-in screen or UAC prompts (Windows' own protection).
- Craft Anything lets its coding agent run commands in its project folder.
- Owner voice verification and PIN protection belong to SPIDY Brain, which is not on this computer. SPIDY COMPUTER does not claim to protect owner-only data on its own.
