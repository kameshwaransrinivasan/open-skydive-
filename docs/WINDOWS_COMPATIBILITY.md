# Windows compatibility

_Updated for 0.3.0 (27 December 2026)._

| Item | State |
|---|---|
| Windows 11 (build 26200), x64 | Developed and tested here, including the installer |
| Windows 10 2004 or newer, x64 | Expected to work; not tested. Older builds cannot leave SPIDY's windows out of captures. |
| Windows on Arm | Not built |
| .NET Framework 4.8 | Needed by the helper; part of Windows 10 1903 and later |
| Python | **Not bundled.** Only the wake word uses Python, from `C:\SPIDY-WakeWord\.venv`. Without it, everything else works and Settings › Voice says the engine is not installed. |
| Ollama | Needed for tasks: Qwen3.5-2B runs in Ollama on this computer. Recommended tag `qwen3.5:2b-q4_K_M` (about 1.9 GB) for 8 GB RAM and a 4 GB graphics card. The first load of the model may take minutes; SPIDY waits up to 420 s. |
| Microphone | Used only by the wake-word engine, with its own audio settings. There is no speech-to-text and no microphone choice in SPIDY COMPUTER. |
| Several displays, mixed scaling | Implemented (one overlay per display, physical-pixel mapping). **Not tested: only one display was connected.** |
| Display scaling | Physical pixels in the helper and capture, scaled units in pages; converted per display |

## Limits set by Windows

- Input cannot reach apps running as administrator, the lock screen or UAC prompts.
- Protected video and windows that opt out of capture appear black.
- Apps without accessibility information (many games, some canvases) can only be used by coordinates, which needs a model that locates things well in pictures. Such clicks ask first, and drawings there are refused.
- Some games and remote-desktop windows ignore synthetic input.
