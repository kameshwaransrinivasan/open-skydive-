# Architecture

Slipstream is an Electron app with one small native helper. It has its own name and mark; it follows the observable behaviour of OpenAI's Skydive but is not an OpenAI product.

```
 panel  overlay  workspace  capture (hidden)      renderer pages, sandboxed, one bundle, chosen by ?view=
   │       │        │          │
   └───────┴── api ─┴── frames, microphone PCM
                │
        main process (src/main/main.ts)
   ┌────────────┼─────────────┬───────────────┬──────────────┐
 Orchestrator  Voice      provider        Rea / Craft      Store
 (agent/)     (voice.ts)  adapters        (engines/)       settings, sessions
   │            │         (providers/)       │ MCP over stdio
 LiveDesktop    │                        rea-agents, craft-anything-cli
   └──────┬─────┘
   slipstream-helper.exe  (native/Helper.cs)  JSON lines over stdio
   SendInput · input hooks · UI Automation · Credential Manager · offline speech
```

## Main decisions

| Decision | Why |
|---|---|
| Electron and TypeScript, with a C# helper built by the compiler included in Windows | This computer has no Rust, MSVC or .NET SDK. Building needs only Node. |
| Screen: a live Chromium desktop stream (Windows Graphics Capture or Desktop Duplication underneath) held by a hidden window | The stream stays open; frames are drawn from it on demand. No capture binary to maintain, and single windows and several displays work. |
| Models receive **sampled frames**, not video | No adapter streams video. One frame goes with each planning turn. Between turns a 96×54 brightness signature is compared locally, to see whether an action changed anything and when the screen has settled. |
| One command per line, run as each line ends | Works with any text model, needs no tool support, and the first action happens before the plan is complete. The idea comes from Freefall. |
| Controls before coordinates | Commands name `#N` from the accessibility tree; the position is asked for again just before the click. Coordinates are the fallback. |
| Epochs | Every action carries the number of the moment it was planned in. Stop, takeover or a new instruction raises the number, and the helper refuses older ones, so a late action cannot run. |

## The loop (`agent/orchestrator.ts`)

1. **Observe**: windows, controls and one frame. Password boxes are blacked out before the picture leaves the capture window.
2. **Understand and plan**: the prompt holds the task, anything added since, what happened so far, and the controls. The reply streams into `LineParser`.
3. **Validate**: `gate()` in `agent/decide.ts` allows, asks or refuses. A click by coordinates is first matched to the control under it. Text on screen can only raise the risk.
4. **Execute** through the helper, limited to the intended window.
5. **Observe and verify**: wait for the picture to settle, read fields back, and record the outcome in words for the next turn.
6. **Continue or recover**: a repeated command with no effect is refused after two tries; a `done` right after a failure is challenged; an optional checking model must agree that the task is finished.

New words during a task join the same session: the current stream is aborted and the next turn sees the original task plus the addition. "Show me" requests run in guide mode, where the gate refuses every action and only drawing and explaining remain.

## Windows and coordinates

The helper and capture work in physical pixels; Electron pages work in scaled units. Each display has its own click-through overlay that converts from physical pixels. All floating windows are excluded from capture, so the model never sees Slipstream itself.

## Data on disk

`%APPDATA%\Slipstream`: `settings.json`, `sessions/`, `investigations/` (report, evidence bundle, screenshot of a studied website), `rebuilds/`. Screen frames and audio are never written. Keys are in Windows Credential Manager under `Slipstream/model-<id>`. Engines are in `%LOCALAPPDATA%\Slipstream\engines`. Rebuilt projects go to `Documents\Slipstream Projects`.
