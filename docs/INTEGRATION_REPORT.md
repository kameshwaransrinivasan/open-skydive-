# Integration report

## Skydive (reference)

Sources: OpenAI's announcement (openai.com/index/meet-skydive), help article 20001745, and the documentation page with its interactive demo (learn.chatgpt.com/docs/features/skydive). OpenAI does not document the panel's exact size, the frame rate or the companion's look, so sizes and colours were measured from the demo.

Reproduced: Ctrl+Shift+Space; panel at the top centre, draggable to the corners; pressing the shortcut again hides it; hover X; microphone and waveform; Stop that keeps the panel open; Esc twice within a second; taking over by moving the mouse, and resuming after a pause; confirmation before sending or deleting; text and drawings on screen with changeable colours and a hover X; mouse speed, pace, custom instructions; Settings from the taskbar menu.

Different: name and mark; you choose the model; the Work, Reverse Engineer, Rebuild and Sessions pages; no "Keep focus" setting; "Reset memory" is New task and Delete session, because nothing is remembered between sessions.

## Freefall

Repository: walidboulanouar/freefall at commit 67d3757, MIT. The brief gave no address; this is the project matching the name and purpose. Its Windows client is a dry-run preview and needs Rust, so its code could not be used. What its engineering changed here:

| In Freefall | Here |
|---|---|
| Planner writes one command per line, acted on while streaming | `agent/commands.ts`, `Orchestrator.plan` |
| A local decision step beside the big model | `agent/decide.ts`, plus an optional checking model |
| Safety gate between plan and input | `gate()`, extended with control names, password fields, terminals and messaging apps |
| Injected input is tagged so hooks can tell it from the person | `Native.Tag` in `Helper.cs` |
| Character-by-character typing with short pauses | `Input.Type`, 14 ms by default |

## REA

Connected through its official MCP server (`rea.mjs mcp`) at version 7.2.0, run by a private Node 24.24.0 because it needs 24.22.1 or newer. REA lists 288 tools. Slipstream runs a fixed read-only set for each kind of target, ranks what relates to the question, and exports REA's own evidence bundle. With a model that supports tools, the model may pick from 19 read-only tools. A claim that cites no real evidence id is shown as "unknown".

Limits: decompiling native programs needs Ghidra or IDA, which REA finds by itself if installed. Without them, native programs are studied through imports, strings, resources and .NET metadata. npm did not run the install script of REA's Frida dependency, so live instrumentation is unavailable; Slipstream does not use it.

## Craft Anything

Connected through its official MCP server at version 0.7.0, with settings in a private folder. Its own detection registers the coding agent on this computer. Stages, status, activity, checks and questions are read from the engine every 2.5 seconds.

| Button | Engine call |
|---|---|
| Start, Resume, Refine | `rebuild_start` (new, `resume`, follow-up) or `rebuild_note` while running |
| Pause, Stop | `rebuild_stop`. The engine has one stop; both keep the project, and it can be resumed. |
| Recheck | `rebuild_check` while running, otherwise a one-round follow-up that asks for a check |
| Preview, answers | `project_preview`; `project-inbox-answer` on the command line, because the engine accepts approvals only from a person |

Builds run inside the engine process, so quitting Slipstream pauses them.

## Working together

"Rebuild from this" adds REA's answer and its observed and inferred findings, with evidence ids, to the build request, and stores the investigation id with the project. "Inspect with REA" studies the rebuilt page with the original question and stores the project id with the new investigation. "Fix what is missing" sends the engine's last check back as a refinement. Both workspaces also work alone.
