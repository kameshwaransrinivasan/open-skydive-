# Release notes

## 0.3.0, Qwen3.5-2B only (27 December 2026)

**One local model**
- SPIDY COMPUTER now runs only **Qwen3.5-2B** (`Qwen/Qwen3.5-2B`) through Ollama on this computer. The default tag is `qwen3.5:2b-q4_K_M` (about 1.9 GB), sized for 8 GB RAM and a 4 GB graphics card. Other `qwen3.5:2b` quantizations are allowed; nothing else.
- Removed: Gemini (including the Live API check and *Model speed*), LM Studio, Qwen3-VL, the checking model and the fallback model. Any other model, provider, cloud tag or an Ollama address off this computer is refused in code.
- Settings from earlier versions that name removed models are cleaned at start-up and listed once. Keys saved for them stay in Windows Credential Manager untouched.
- Settings › Model shows the one model: Ollama tag, address, *Download*, *Unload from memory*, *Test the model*, and context (default 8192), longest answer (512) and idle unload (2 min). The first load may take minutes; SPIDY waits up to 420 s.
- Thinking is off (`think:false`) with the model card's sampling settings. A stream guard removes thinking text and stops looping, endless or over-long answers.

**Voice**
- **Speech-to-text is removed** (Parakeet, the SPIDY-STT service, noise cancellation, live partial text, early action, the microphone button and choice). Qwen3.5-2B takes no audio. Instructions are typed, or come over the SPIDY link.
- The **wake word** ("Spidy" / "Hey Spidy") stays as a keyword spotter. It only opens the panel; it produces no text.

**Agent**
- When it has acted, Qwen3.5-2B checks the final screen before a task counts as done; without a YES the answer says it could not be confirmed.
- Drawings must be on a numbered control, and can take colours ("circle #3 red", "label #3 text white bg black").
- New confirmations: a click where no named control is, a drag to a bare screen position, Enter in a web form field, send and delete shortcuts, typing a card, Aadhaar or IBAN-like number you did not give, opening a web address you did not name, starting an email, investigating a website.
- A step Windows does not answer in time is reported as "outcome unknown". Your own mouse or keyboard input now also cancels a planning turn, not only an action.
- `remember` is offered only when you ask it to remember something.
- Removed: the model-free "open X" shortcut.

**Integrations**
- Craft Anything builds with a local "SPIDY Qwen3.5-2B" builder through Ollama; cloud builders are turned off in SPIDY's private Craft settings.
- REA explains its evidence with Qwen3.5-2B when it is set up.

**Known limits**
- No spoken instructions: features that need speech-to-text are BLOCKED in the acceptance matrix.
- `C:\SPIDY-WakeWord` was not on this computer at release, so the wake word could not run here.
- The model sees sampled frames, one per planning turn, not video.
- See archive/TEST_REPORT.md and KNOWN_LIMITATIONS.md.

## 0.2.0, SPIDY COMPUTER (23 December 2026)

Slipstream becomes **SPIDY COMPUTER**, part of the SPIDY ecosystem.

**UI scope cleanup** ([UI_SCOPE_AUDIT](UI_SCOPE_AUDIT.md))
- The main window has only **Work, Sessions and Settings**. The Reverse Engineer and Rebuild pages are gone.
- REA and Craft Anything now run **inside a Work task**. Ask in your own words. The task follows the real engine and ends with its real result: REA's findings with evidence ids, or Craft's Study → Build → Check → Ready. Stop stops the engine too. Craft's questions, approvals and controls are in an engine card on the Work page.
- Settings: Engines and SPIDY are merged into **Integrations**. Checking model, Fallback, Coordinates and the Gemini Live check are under **Advanced**.
- The demo investigation (API keys, helper exe), the unit converter demo rebuild and its sample output are removed. They were backed up first to `Documents\SPIDY COMPUTER backups\2026-12-23 demo cleanup`. Real sessions are kept.

**Voice**
- Speech recognition is now Parakeet Tamil Kili (INT8, on this computer) from `C:\SPIDY-STT`. Live partial text appears while you speak. Tamil, Tanglish and English work. Raw and normalized transcripts are both kept, and uncertain corrections are confirmed before acting.
- A **"Hey Spidy" / "Spidy"** wake word, from `C:\SPIDY-WakeWord`. It opens listening only; it is never authentication.
- Noise cancellation (DeepFilterNet3) has its own switch. Microphone mute is on the panel and in the tray. Choose any WASAPI microphone.
- Early action: "open Chrome and…" opens Chrome while you are still speaking. Say "stop", "niruthu" or "நிறுத்து" to stop.
- Removed: Windows speech and cloud transcription.

**Models**
- Gemini is the active model; you enter its key in Settings. *Find models* lists every model your key can use, with Google's own limits and methods; no model is built in. *Test connection* really tries streaming, pictures, tools and JSON. *Check Live API* opens a short real Live session (text and a video frame) to see what the Live models do.
- Attach pictures in the panel (paste, drop or 📎, up to 3). They are not stored.
- Gemini (cloud), Ollama and LM Studio (local) only. Other providers are removed, and old settings for them are dropped and listed once. The active model is always shown with "cloud" or "local", and SPIDY never switches between them by itself.
- *Model speed: Fastest* for Gemini (least thinking). "Delete the saved key".

**Control**
- **Keep Focus**: type to SPIDY while it works in another app.
- Automatic resume after takeover, with a quiet time you can set; or turn it off and resume with the button or by saying "continue".
- A separate stop shortcut (Ctrl+Alt+Backspace). Minimize, End session.
- Clear drawings, pointers and notes separately.

**Memory**: SPIDY remembers your preferences (text only, never secrets). View, edit, delete or reset in Settings › Memory.

**SPIDY link**: the SPIDY assistant can hand tasks to SPIDY COMPUTER over a local, token-protected named pipe.

**Upgrade**: settings, history, investigations and rebuilds are copied from Slipstream; nothing is moved or deleted. Keys saved by Slipstream keep working.

**Known limits**
- The model sees sampled frames, not live video.
- Gemini, Ollama and LM Studio were not tested live on this computer.
- SPIDY Brain was not found, so it is not integrated beyond the link.
- See archive/TEST_REPORT.md.

## 0.1.2 (22 December 2026), Slipstream

An app already in front is no longer opened again; fixes from hands-on testing.

## 0.1.1, 0.1.0, Slipstream

The first versions: the agent loop, overlay, takeover, REA and Craft Anything.
