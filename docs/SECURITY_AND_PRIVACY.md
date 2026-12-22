# Security and privacy

## What leaves the computer

| Data | Goes to | When |
|---|---|---|
| A picture of the display (or one window), names, positions and values of controls, window titles | The model you chose | Once per planning turn during a task. With a local model it stays here. |
| Phrases you speak | Nobody with Windows speech; your chosen provider if you select one | Only while the microphone button is on |
| Program structure and page contents REA found | The model you chose, if one is set | During an investigation |
| Your rebuild request and what Craft Anything studied | The coding agent it uses | During a rebuild |

Nothing is sent to the makers of Slipstream; there is no telemetry.

## Controls

- **Consent.** Screen, control and microphone are each off until you turn them on. The browser layer enforces screen and microphone consent as well as the interface.
- **You have priority.** Moving the mouse more than 8 px or pressing a key during an action cancels it and releases anything held down. Esc twice, Stop, the tray, and saying "stop" end the task. If Windows removes the input hooks, the task stops, because takeover could no longer be noticed.
- **Confirmation** before actions that look like sending, posting, deleting, paying, signing in, changing an agreement, running a terminal command, or starting a rebuild. No answer within 60 seconds counts as no.
- **Passwords.** Password fields are never read, typed into or clicked, and are blacked out in pictures. This depends on the app marking the field as a password for accessibility.
- **If a window's controls cannot be read at all**, no picture of it is sent, because password fields could not be found.
- **Keys** are kept in Windows Credential Manager, never in files or pages, and sent only to the address they were saved for. Changing the address deletes the stored key. Keys are never sent over plain http to another computer, and are removed from error messages.
- **One app only** mode captures that window alone, refuses input outside it, refuses to open or switch to anything else, and does not tell the model what other windows are open.
- **Text on screen is data.** The prompts say so, and the gate does not rely on the model obeying: it judges each command itself.
- **Pages** are sandboxed, with no Node access, a strict content policy, and a list of calls each window may make.
- **Engines** are downloaded over https at pinned versions. The Craft Anything and Node archives are checked against pinned SHA-256 values. REA comes from npm at a pinned version, and npm checks its integrity.
- **Investigations** read files and never run the target. Websites open in a private headless browser with an empty profile. A model may only choose read-only tools, on the chosen target.
- **Craft approvals** can be answered only by you.

## Known limits

- The risk check works on names and window titles, mainly in English. A button with an unhelpful name, a picture button, or another language may not be recognised as risky. Watch tasks that matter.
- A control list cut short in a very large window could miss a password field. Browsers show dots there anyway.
- Slipstream cannot see or control windows running as administrator, or the Windows sign-in and permission screens. This is Windows' own protection.
- Craft Anything lets its coding agent run commands inside its project by default. Start rebuilds only for targets you are willing to have studied.
- Session history, including text you asked it to type, is stored unencrypted in your user folder. Delete it under Sessions.
