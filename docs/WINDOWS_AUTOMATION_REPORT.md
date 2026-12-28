# Windows automation report (Agent 4, 28 December 2026)

Scope: the native helper (`native/Helper.cs`), its Node client (`src/main/helper.ts`), Stop and cancel, and UI Automation (UIA) blocking.
Only measured numbers appear here. Anything that was not run is marked **NOT VERIFIED**.

## Machine

- Windows 11 Home 10.0.26200.
- One monitor, `\\.\DISPLAY1`: 1920×1080 at 144 Hz, 96 DPI (scale 1.0), rotation 0°. The helper's new `monitors` method reported this.
- Helper built with the .NET Framework 4.8 `csc.exe` (C# 5): `npm run native` passes.

## What was wrong (Phase 0 gaps)

| Gap | State before | State now |
|---|---|---|
| A hung UIA call could block Stop | `cancel`, `timing`, `takeover` and `input.keepFocus` already ran on the stdin thread, never queued. Every UIA call in a lane already went through `Bounded()` with a time limit. Two gaps remained: `act.type` called `Uia.Focused()` directly (up to 900 ms, ignoring Stop), and a lane worker blocked outside `Bounded` had no recovery. | `act.type` now checks the focused control inside `Bounded(..., epoch)`, so Stop ends the wait within one 8 ms poll. The read lanes are watched and restarted (below). |
| No recovery for a hung UIA worker | A lane could stay stuck for as long as the stuck call lasted. `Bounded` allowed limits up to 60 s. | A watchdog checks every 200 ms. A `reads` or `background` lane held for 15 s or more gets a fresh worker; the stuck worker exits when its call returns. The `lane_restarted` event is sent **before** the new worker starts, so it always reaches Node ahead of that worker's replies. `Bounded` limits are capped at 12 s, so a legitimate read never trips the watchdog. The action lane is never restarted, because two actions must never run at once; all its waits end on Stop instead. |
| Abandoned UIA threads were invisible | Not counted. | `timing` now reports `uiaAbandoned` (total given up), `uiaStuck` (still running now), `uiaGenerations` and `laneRestarts`. A `uia_hung` event is sent when a call is given up. When 16 calls are stuck, new UIA calls fail at once with `uia_busy` instead of piling up threads. |
| The first Stop after the helper started was slow | Not measured. | Measured cold at **73-180 ms** (JIT and serializer warm-up of the request switch, the `Input` class and the JSON reply). The helper now warms these paths before it sends `ready`. The cold first cancel now measures **1.87-2.89 ms** in 6 of 7 runs; one run measured 31.5 ms. |
| Element ids voided by every snapshot | Each snapshot replaced all earlier ids. So the observer could not read UIA in the background (`backgroundUia = false`), and a drawing could not be followed after the next look. | The helper keeps the ids of the last **8 snapshots per lane** (foreground and background separately). An old id still has to be on screen to be used. `backgroundUia` is now `true`. |
| A snapshot past its deadline lost everything | The `Bounded` timeout threw away all elements read so far. | `elements` returns what it has read so far with `timedOut: true, truncated: true`, and the walk is told to stop. |

New test-only helper methods (refused unless `SLIPSTREAM_TEST_INPUT=1`):
- `test.slow` and `act.testSlow`: a slow call that goes through `Bounded` like a real UIA call.
- `test.hang`: blocks its lane worker directly, outside `Bounded`.
- `test.moveWindow` and `test.closeWindow`.

`SPIDY_TEST_LANE_LIMIT_MS` shortens the watchdog limit, in test mode only.

## Measured: UIA blocking never delays Stop

Suite: `tests/integration/uia-watchdog.test.ts`, 7 tests. It sends no mouse or keyboard input. On the final helper build it passed **7 of 7 consecutive runs**.

Figures are ranges over those 7 runs, measured in Node as round trips through the real helper process. Some figures were added to the results file during the runs, so their run count is given. The person was using the computer at the same time, so these are figures under load.

| Measurement | Result |
|---|---|
| First `cancel` after the helper starts (cold) | 1.87-2.89 ms in 6 runs, one outlier of 31.5 ms. Before the warm-up: 73-180 ms. |
| `cancel` round trip while a 5 s UIA read is stuck on the read lane | 0.33-0.94 ms |
| `timing` round trip in the same state (3 runs) | 0.18-0.44 ms |
| Stop request → the action waiting on a stuck UIA call is rejected `cancelled` (10 per run, 70 samples) | all 70 `cancelled`. Per-run p50 0.36-14.4 ms, max 28.4 ms. The limit is 100 ms. |
| `cancel` round trip while the read lane is blocked outside any limit (`test.hang`) | 0.33-0.72 ms |
| A read past its 800 ms limit fails with `timeout` (3 runs) | 802.9-806.2 ms |
| Next read after that timeout (3 runs) | 0.16-0.26 ms |
| Next read while the read lane is hung (test watchdog limit 1.5 s, checked every 200 ms) | 1398-1551 ms. Without the watchdog it waits the full 6 s. |
| Main-lane read while the background lane is hung | 0.39-1.11 ms |
| Abandoned calls counted, then cleared when they finish | `uiaAbandoned` ≥ 10, `uiaStuck` back to 0 within 6 s |
| Foreground ids still valid after 6 background snapshots | yes, every run |
| Foreground ids still valid after 8 newer foreground snapshots | no (`stale_target`), as designed |
| UIA snapshot of the fixture window, last 3 runs | first in a fresh helper 244-1281 ms; then 63-983 ms on the background lane (wide spread because the machine was in use) |

## Stop latency end to end (real keyboard and mouse)

`tests/integration/stop-latency.test.ts` (`npm run test:stop`) measures from the Stop request (Node calling `cancel`) to the last input event the running action injected. The time is mapped onto the helper's own monotonic clock, with the clock offset taken as the best of 5 round trips. A new series was added: a 650 ms mouse glide across the fixture window, stopped 200 ms in, which checks the pointer does not move 150 ms and 500 ms after the stop.

| Series (20 runs each) | Stop request → last injected input | Stop request → cancel took effect | `cancel` round trip | Result |
|---|---|---|---|---|
| Typing into the fixture's Notes box, stopped by `cancel` | **p50 0.84 ms, p95 1.21 ms, max 1.29 ms** | p50 0.19 ms, p95 0.86 ms, max 1.44 ms | p50 0.41 ms, p95 1.46 ms, max 1.98 ms | **PASS** (limit p95 < 100 ms). In every run the field never grew after the stop. Saved in `test-results/stop-latency.json`. |
| Typing, stopped by a simulated key press from the person | – | – | – | **NOT VERIFIED** |
| Long mouse move (new), stopped by `cancel` | – | – | – | **NOT VERIFIED** |

**Why two series are NOT VERIFIED.** They were tried 3 times, each time after `scripts/wait-idle.ps1` reported 6-8 s of idle. Each attempt was cut short by real input from the person. The helper's takeover guard cancelled the running action ("Stopped: you took over"), and the suite stopped there. That is the safety feature working, not a latency failure. Sampling `GetLastInputInfo` between attempts showed input every 0-0.8 s, and one 3-minute wait for 20 s of idle never got it. These two series must be run when nobody is using the computer.

## Desktop suite (real keyboard and mouse)

`tests/integration/desktop.test.ts`: **12 of 14 passed** in the last run. Passed:
- left, double and right click;
- drag;
- Unicode typing ("Zoë & Ravi ₹42");
- set value through UI Automation, using ids from the new store that keeps several snapshots;
- shortcut;
- person takeover;
- Keep Focus;
- a held button let go on stop;
- Esc twice;
- an action planned before a stop is refused;
- an off-target click is refused;
- password never read.

The 2 failures ("scrolls the list" and "refuses to type into a password field") both failed with "Stopped: you took over", from real input mid-suite. The run before that was cut short by the same cause after the first test. **"Scrolls the list" and the password refusal are NOT VERIFIED in this session.**

## Open issues

- A UIA COM call cannot be torn down. An abandoned thread stays until the target app answers. The cap of 16 stuck calls bounds this; it is not tested against a real hung app (simulated only).
- The watchdog restarts the read lanes only. A hang in the action lane outside `Bounded` is still possible in principle. No such call is known: SendInput, window focus through `Bounded`, and `Process.Start` for launch.
- Moving the mouse while SPIDY is thinking: the helper reports every person input as a `user_input` event, and main.ts passes it to `agent.personInput()`. Whether that pauses planning is orchestrator behaviour (not in this agent's files) and was not re-tested here.
