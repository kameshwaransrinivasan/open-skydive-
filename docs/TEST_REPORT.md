# Test report

22 December 2026, version 0.1.2. Windows 11 Home build 26200, i5-11400H, 8 GB memory, RTX 3050 4 GB, one display.

| Suite | Result | What is real |
|---|---|---|
| Type check | clean | |
| `tests/unit` | 60 of 60 | Logic only, with stand-ins for the desktop and providers |
| `desktop.test.ts` | 13 of 13 | Mouse, keyboard, accessibility, input hooks |
| `agent.test.ts` | 8 of 8 | The whole app, screen, input and a local model (qwen3-vl:2b-instruct) |
| `voice.test.ts` | 3 of 3 | Windows speech recognition, on synthesised speech |
| `ui.test.ts` | 8 of 8 | The app's own windows, Credential Manager, restart |
| `rea.test.ts` | 4 of 4 | REA on a real program and a real page, and a local model explaining it |
| `craft.test.ts` | 1 of 1 | Craft Anything with a signed-in Claude Code; about 4½ minutes |
| `check-installer.mjs` | all checks pass | The packaged installer: install, start, second start, uninstall |

The unit tests and type check were run on 0.1.2. The integration suites were last run on 0.1.0, before the fixes listed under *Hands-on test*.

Input tests used a purpose-built window. Nothing was sent, bought or deleted in a real app.

## Hands-on test of the installed app

Installed with the real installer and operated through its own windows, with a local 2B model (qwen3-vl:2b-instruct) and *Send pictures* off.

| Test | Result |
|---|---|
| Install, start, open every page | Pass |
| "Open Notepad" | 0.1.0: Notepad opened, but the model did not notice and gave up. 0.1.1: pass, 4.4 s |
| "Type Hello World in Notepad" | Pass on 0.1.0: exactly 11 characters. Not repeated on 0.1.2 |
| "Show me where the File menu is" | 0.1.0: **failed**, answered without drawing. 0.1.1: pass, File outlined, menu left closed |
| Stop button, and Esc twice, while typing | Pass on 0.1.0: typing ended partway both times |
| A person moves the physical mouse | **Not done.** On 0.1.1 the model never started typing; the repeat on 0.1.2 did not take place |
| Real microphone | **Not done** |
| REA investigation | Pass, about 10 s |
| Craft Anything rebuild | Pass: study, build, check, ready in about 90 s, after the app asked for permission |
| Cloud model without a key | Pass: asks for a key, stores nothing |
| Upgrade 0.1.0 to 0.1.1 to 0.1.2 | Pass: settings, history and engines kept |

Fixed as a result: opening one app no longer needs a model; a "show me" request always points when the control is on screen; an app already in front is not opened again (0.1.2, unit tests only); saved sessions record how they ended; old drawings are cleared; two unclear messages.

## Measurements

| | |
|---|---|
| Stop, from request to stopped | 3 ms |
| Click task, controls only, model already loaded | 1 to 3 s |
| Click task with a picture | 3 to 58 s; the slow end was picture encoding on this graphics card while memory was short |
| Speech to finished click | 6.7 s, including the speech |
| Rebuilt page against the original | 98% overall: 100% at 1440 and 768 px, 94% at 390 px |

## Problems the tests found, now fixed

| Problem | Fix |
|---|---|
| **"One app only" could still open or switch to other apps, and named other open windows to the model.** In a test, the model brought ChatGPT Classic to the front about 20 times; nothing was clicked or typed there. | Refused in the safety gate; other windows are removed before the model sees anything |
| **A task was reported as done when the text had not arrived.** The model chose the label "Name" instead of the field, and the app assumed success when it could not read the text back. | Labels are refused and the real field is named; what cannot be read back is reported as not confirmed; the fallback is tied to its window |
| Stop between two steps allowed one more look at the screen | Checked before every look |
| Repeated window switching never counted as getting nowhere | Limited to two unless something else gets done |
| Holding Esc counted as pressing it twice | Waits for the key to be released |
| A fallback model's coordinates were read in the first model's grid | Each model uses its own |

## Not tested

- OpenAI, Anthropic, Gemini and OpenRouter with real keys
- A person speaking into a real microphone, or moving a physical mouse during a task
- More than one display, or mixed scaling
- Long tasks across several real apps
- Windows 10, Windows on Arm, a computer without developer tools
- A large rebuild, or a rebuild of a desktop program
- Decompiling native code (needs Ghidra or IDA)
