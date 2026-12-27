# Computer control test report

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** The model runs cited here (Gemini, Qwen3-VL) were removed in 0.3.0; Qwen3.5-2B is the only model. The control mechanics tested (stop, Esc twice, takeover, resume, minimize, end session) are unchanged in kind, but spoken stop/continue words are gone (no speech-to-text). Current statuses are in the acceptance matrix.

SPIDY COMPUTER 0.2.0, 23 December 2026. Covers CTRL-01…09 and SAF-04 (user priority). The statuses are those in `82_FEATURE_ACCEPTANCE_MATRIX.md`; this report does not change them.

## What was run

`tests/integration/desktop.test.ts` drives the real native helper (`native/Helper.cs`) with real `SendInput` on the test fixture window. **14 of 14 passed** on 23 December 2026 at 08:39 (log: `test-results/desktop.log`, 41.6 s).

| Test | Result | Features |
|---|---|---|
| sees the controls, and never the password | pass | SAF-02 |
| left, double and right click | pass | — |
| drags from one place to another | pass | — |
| types unicode text at human speed and it lands exactly | pass | — |
| sets a field through accessibility and reads it back | pass | — |
| shortcut | pass | — |
| scrolls the list | pass | — |
| refuses to type into or change a password field | pass | SAF-02 |
| a click outside the allowed window is refused | pass | SAF-03 |
| an action planned before a stop never runs | pass | CTRL-01, SAF-08 |
| the person moving the mouse takes over within a moment (263 ms) | pass | CTRL-03, SAF-04 |
| Keep Focus: typing into SPIDY's own window is not a takeover; typing anywhere else still is | pass | CTRL-04 |
| a held mouse button is let go on stop | pass | CTRL-01, SAF-08 |
| Esc twice is noticed; once is not | pass | CTRL-02 |

Other evidence:
- `U-orchestrator`: the pause and resume logic for CTRL-05 ("the person taking over pauses, then…", "automatic resume off…", "Stop during a manual-resume pause…").
- `I-ui`: CTRL-06 and CTRL-07 (the real panel's × hides the window and it opens again; a custom shortcut is registered after a restart), and CTRL-09 (ending a session clears the overlay, the microphone and the agent).

## The limit of this evidence

In the takeover and Esc tests, the person's input is **simulated**: it is injected so that the low-level hooks see it as input that SPIDY did not send. This proves the hook logic, the epoch cancel and the release of held keys and buttons. It does **not** prove three things:
1. A physical mouse, keyboard or Esc key triggers the same path on this laptop.
2. Takeover works during a **live model task**. No model was configured when the suite ran.
3. The 1.5 s automatic resume works end to end under a real hand.

The desktop suite moves the real mouse and waits for the computer to be idle. A failure while the owner is using the computer is a false alarm, so rerun it when the computer is idle.

## Tests for you (physical)

These need a model: Gemini, or Ollama `qwen3-vl:2b-instruct` chosen as the main model in Settings › Models.

| # | Steps | Expected | Feature |
|---|---|---|---|
| P1 | Start "Type hello world in Notepad". While it types, move the mouse. | It stops typing at once. | CTRL-03, SAF-04 |
| P2 | Then keep your hands off. | It carries on about 1.5 s later. | CTRL-05 |
| P3 | Turn off Settings › Control › "Carry on by itself", then repeat P1. | It waits until you press Resume or say "continue" or "thodaru". | CTRL-05 |
| P4 | During a task, press any key outside SPIDY. | It stops. | CTRL-04 |
| P5 | During a task, click SPIDY's text box and type. | The task keeps going (Keep Focus). | CTRL-04 |
| P6 | During a task, press Esc twice, quickly. | It stops, and any held key or button is released. | CTRL-02, SAF-08 |
| P7 | During a task, press the panel's Stop button. | It stops within a moment. | CTRL-01 |
| P8 | Press ×, then the open shortcut. | The panel hides while the task continues, then comes back. | CTRL-06, CTRL-07 |

Write down pass or fail for each step. If you tell me the results, I will update the matrix, which only you are allowed to sign off.
