# Phase 2: finishing what the voice architecture promised

28 December 2026. Branch `qwen35-migration`. Phase 1 (`888a32f`) connected the pipeline end to end. Phase 2 closes the gaps between `REALTIME_VOICE_ARCHITECTURE.md` and the code, and brings the matrix up to date.

## What changed
| Gap | Change |
|---|---|
| Settings › Voice still said "spoken instructions are not available" | Rebuilt. It now shows the engine status (found, loaded, load time, memory, device) and the engine folder (only the two known locations). It also has the microphone name, end-of-speech time (300–1500 ms), early start on or off, pause for media, and the wake word. |
| End-of-speech was fixed when the sidecar started | The sidecar's `start` takes `endMs`, so the setting applies the next time listening starts. File replay keeps the default. |
| Changing the engine folder did nothing until a restart | A new folder closes the old sidecar and makes a new one. If voice was on, it reopens. |
| `keepAudio` was saved but did nothing (a dead setting) | Removed. Old settings files drop it on load. Audio is never written. |
| Rule 8 (echo) was not built | After SPIDY clicks or presses in a media app or site (YouTube, Spotify, Netflix and others), listening pauses until the person presses the mic again. This can be turned off. Stop and Esc Esc still work. |
| Turning off microphone consent stopped only the wake word | It now stops speech recognition too. |
| Matrix voice rows still said "STT prohibited" | Updated: 11 rows BLOCKED → TESTED, and VOI-08 BLOCKED → IN PROGRESS (shortcut and wake-word start not built). PRI-02 and PRI-05 have new text with the same status. Totals: TESTED 78, IN PROGRESS 3, BLOCKED 1 (SCR-02, video). |
| Line endings | `spidy_stt_service.py` was LF before Phase 1 but went into `888a32f` with CRLF. It and three Phase 1 files are LF again. |

## Evidence
- `npx tsc -p . --noEmit`: passes.
- `npm test`: 180 of 180 pass. New tests:
  - echo rule (`U-voice-session`)
  - `keepAudio` migration (`U-misc`)
  - `endMs` sent with start (`U-stt-client`)
- `tests/integration/stt-replay.test.ts` was re-run on the real engine after the sidecar change: 7 of 7 pass.
- A compiled `sidecars/__pycache__/*.pyc` had been tracked since the `24cb357` snapshot. It is untracked now (the file stays on disk), and `__pycache__/` and `*.pyc` are in `.gitignore`.

## Not done, needs the owner, or for later
- **Live microphone rows V1–V8** (`archive/REALTIME_VOICE_TEST_REPORT.md`). No voice row can be VERIFIED before they run.
- **VOI-08:** starting voice from the shortcut, and the wake-word start with a 15 s silence timer. The shortcut could be built now. The wake-word part needs the engine.
- **Echo rule limits:**
  - It is a heuristic: a click or key press with a media window in front.
  - It does not hear sound from other apps.
  - It does not catch media started some other way.
  - A real fix needs the wake-word engine, or acoustic echo cancellation, which the STT engine does not have.
- **Desktop integration suites** (`npm run test:desktop`): they move the real mouse and were not run.
