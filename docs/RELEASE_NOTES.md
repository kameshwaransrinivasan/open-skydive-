# Release notes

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
- See TEST_REPORT.md.

## 0.1.2 (22 December 2026), Slipstream

An app already in front is no longer opened again; fixes from hands-on testing.

## 0.1.1, 0.1.0, Slipstream

The first versions: the agent loop, overlay, takeover, REA and Craft Anything.
