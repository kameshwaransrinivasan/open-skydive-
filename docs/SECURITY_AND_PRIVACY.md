# Security and privacy

_Updated 1 January 2027 (branch `spidy-security-tinyasr-2027-01-01`). The only model is Qwen3.5-2B in Ollama on this computer. Speech is recognised on this computer by TinyASR (Tamil model, Apache-2.0) inside SPIDY's own native engine; Parakeet and every Python speech path were removed. Password fields are blacked out in every visible window of the captured display, in what Qwen sees and in screen recordings. Deep Audit remediation: `DEEP_AUDIT_REMEDIATION_REPORT.md`._

## What leaves the computer

| Data | Goes to | When |
|---|---|---|
| A picture of the display or one window (password fields blacked out), control names and values, window titles, popup text, your instruction, custom instructions, remembered preferences | **Qwen3.5-2B in Ollama on this computer.** The address must be 127.0.0.1, localhost or [::1]. Any other address, provider or cloud tag is refused in code (`providers/index.ts` `assertQwen`). The earlier/current frame comparison and the screen-change readings are refused for a non-local address (unit-tested). | Each planning turn, each comparison or reading after a screen change, each popup explanation, and the final check |
| Your voice | **Nobody.** TinyASR runs inside SPIDY's own speech engine (`resources/bin/spidy-asr.exe`) and returns text over its standard output. It has no network code (a unit test checks the vendored source). | While the microphone is on |
| Pictures you attach in the panel | Qwen3.5-2B on this computer, with that instruction. JPEG at most 1600 px, with photo metadata removed. | When you send them |
| Web pages | Only the sites you ask SPIDY to open, in your own browser | When a task opens them |

**No telemetry.** Nothing is sent to SPIDY's makers, and SPIDY trains nothing. A unit test (`U-privacy`) fails if any `http(s)://` host appears in the source other than this computer and an allowlist: `nodejs.org` and `github.com` (left from the removed engine downloads; nothing in `src/` contacts them now) and `example.com` (a sample address in the model's instructions). Site names such as youtube.com, used when you ask to open a site, are opened in your browser only on request.

`tests/integration/privacy-audit.test.ts` recorded every connection during a session with screen capture, the observer and a local Qwen request. All went to 127.0.0.1, and the data folder held no pictures or audio (see `docs/FINAL_PERFORMANCE_REPORT.md`).

## Stored on this computer

| What | Where | Notes |
|---|---|---|
| Settings | `%APPDATA%\SPIDY COMPUTER\settings.json` | No keys. One model: Qwen3.5-2B. |
| Session history | `sessions/` | Text only: instructions, their source, steps. Encrypted with Windows DPAPI for your user account (Electron safeStorage) since 1 January 2027; older plain files are still read. Delete under Sessions. With history off, sessions stay in memory only. |
| Memory | `memory.json` | Text preferences, added only when you ask. Encrypted with DPAPI. Passwords, one-time codes, PINs, card and account numbers, API keys and tokens (GitHub, GitLab, Slack, AWS, Stripe, JWT, private keys) are refused (also in Tamil: கடவுச்சொல்). |
| Screen frames | **Not stored** | Kept in memory in a ring capped at 8 MB, and emptied on Stop |
| Pictures you attach | **Not stored** | Kept in memory for that task only |
| Microphone audio | **Not stored** | The speech engine reads it in memory; its source has no file writes (unit test) |
| Wake-word event logs (testing only) | `test-results/` | Only with `SPIDY_WAKE_EVENTS` set in a test run: transcript text and timing, no audio |
| SPIDY link token | `spidy-link.token` | Random; required for every pipe request |

## Controls

- **Consent.** Screen, control and microphone are off until you turn them on, and this is enforced in the main process.
- **You have priority.** Mouse or keyboard input that is not SPIDY's own cancels the current action and releases held keys. All of these stop the task:
  - pressing Esc twice;
  - Stop;
  - the stop shortcut (Ctrl+Alt+Backspace);
  - the tray;
  - saying or typing "stop", "niruthu" or "நிறுத்து".

  If Windows removes the input hooks, the task stops. Measured worst-case Stop latency under load is 4.4 ms (`docs/FINAL_PERFORMANCE_REPORT.md`).
- **Fail closed** (`agent/decide.ts`). Each of these needs your OK:
  - an unnamed control;
  - a click on a bare window, pane or page area;
  - a control of an app Windows cannot identify;
  - any dialog button other than Cancel, Close, Help, Back, Minimize/Maximize/Restore or Details.

  Send, delete, pay, submit, publish and sharing always ask. So do signing in, account changes, terminal commands, Enter in a web form, and send or delete shortcuts. Risk is recognised from English, Tamil and Tanglish words. No answer within 60 s counts as no.
- **Approval binding** (`agent/approval.ts`). An OK covers one exact action: the task, the window (handle, process, class, position), the control and the screen state. It expires after 60 s. SPIDY reads the screen again right after the OK; if anything changed, nothing runs and it asks again. A step that needs an OK also waits until the spoken sentence is final, never acting on a partial transcript.
- **Popups** (`windows/dialogs.ts`). SPIDY reads a popup's text and buttons and explains them using only that text. It presses only the button you name. It never enters product keys, never works around licensing activation, never purchases, and never discards unsaved work without your OK.
- **Passwords.** Never read, typed into or clicked. Blacked out in every picture: before each change frame is captured, a quick password-only search runs, and the full read runs if that search fails.
- **Untrusted content.** Text on screen, in documents or on websites is treated as data. It can raise the risk of a step but never lower it or override your instruction.
- **Model output.** Thinking text is removed before parsing. A looping, endless or over-long answer is stopped (`providers/guard.ts`). A step whose result could not be confirmed is recorded as unverified, never as done.
- **The wake word is not authentication.** "Spidy" or "Hey Spidy" only opens a voice session. "Dey Spidy" and talking about SPIDY ("Spidy should …") do not.
- **Pages** are sandboxed: no Node access, a strict content policy, and a fixed list of calls each window may make.

## Known limits

- The risk check is word-based (English, Tamil and Tanglish stems). Unnamed controls now ask, but a control with a misleading name in another language may not be recognised.
- SPIDY cannot see or control apps running as administrator, the sign-in screen or UAC prompts. This is Windows' own protection.
- A popup from an app in the background is noticed only once that app is in front.
- Owner voice verification and PIN protection belong to SPIDY Brain, which is deferred and not on this computer.
