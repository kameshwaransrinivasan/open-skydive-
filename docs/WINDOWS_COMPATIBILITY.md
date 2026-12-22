# Windows compatibility

| Item | State |
|---|---|
| Windows 11 (build 26200), x64 | Developed and tested here |
| Windows 10 2004 or newer, x64 | Expected to work; not tested. Older builds cannot leave the panel out of captures. |
| Windows on Arm | Not built |
| .NET Framework 4.8 | Needed by the helper; included in Windows 10 1903 and later |
| Several displays, mixed scaling | Implemented (one overlay per display, physical-pixel mapping). **Not tested: only one display was active.** |
| Offline speech | Uses the recognisers installed in Windows. Here: en-US, en-GB, zh-TW, zh-CN. |

## Limits set by Windows

- Input cannot reach apps running as administrator, the lock screen or permission prompts.
- Protected video and windows that opt out of capture appear black.
- Apps without accessibility information (many games, some drawing surfaces) can only be used by coordinates, which needs a model that locates things well in pictures.
- Chromium-based apps build their control list when first asked, so the first look at one can take up to a second longer.
- Some games and remote-desktop windows ignore synthetic input.
