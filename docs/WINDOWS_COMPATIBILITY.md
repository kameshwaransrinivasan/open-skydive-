# Windows compatibility

| Item | State |
|---|---|
| Windows 11 (build 26200), x64 | Developed and tested here, including the installer |
| Windows 10 2004 or newer, x64 | Expected to work; not tested. Older builds cannot leave SPIDY's windows out of captures. |
| Windows on Arm | Not built |
| .NET Framework 4.8 | Needed by the helper; part of Windows 10 1903 and later |
| Python | **Not bundled.** Voice needs `C:\SPIDY-STT\.venv` and `C:\SPIDY-WakeWord\.venv`; the paths can be changed in Settings › Integrations › Folders. Without them, text and screen work and Settings › Voice says what is missing. |
| Microphone | WASAPI. Tested device: Realtek Microphone Array (WASAPI index 29). Any WASAPI input can be chosen. |
| Several displays, mixed scaling | Implemented (one overlay per display, physical-pixel mapping). **Not tested: only one display was connected.** |
| Display scaling | Physical pixels in the helper and capture, scaled units in pages; converted per display |

## Limits set by Windows

- Input cannot reach apps running as administrator, the lock screen or UAC prompts.
- Protected video and windows that opt out of capture appear black.
- Apps without accessibility information (many games, some canvases) can only be used by coordinates, which needs a model that locates things well in pictures.
- Some games and remote-desktop windows ignore synthetic input.
