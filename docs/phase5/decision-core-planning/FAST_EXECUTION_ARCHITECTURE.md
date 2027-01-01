# Deliverable 5: Fast execution architecture

**Status: proposed.** IDs are defined in [EVIDENCE_LEDGER.md](EVIDENCE_LEDGER.md).

## 1. Goal

A simple command should reach Windows after a few milliseconds of SPIDY's own work, with no model call, no status call and no screen picture. After that, the time belongs to the app being opened.

## 2. Today and proposed, for "Chrome open pannu"

| Step | Today | Proposed |
|---|---|---|
| Clean and recognise | Under 1 ms (E-M01) | Same |
| Consent check | After the early start, for voice (D-01) | Before anything acts |
| `nvidia-smi` and Ollama status | 0.2–0.3 s (E-M04) | Not called |
| Screen picture and control list | Taken for the model | Not taken; a window list is enough |
| Qwen plans | 1 call | None |
| Open the app | Early start, in parallel with the above | The only step |
| Qwen checks | 1 call | None; the window is checked directly |
| Model load if cold | 10.5–15.3 s (E-R01, E-R02) | None |
| Reply | Written by Qwen | Fixed sentence |

The early start already makes the app *appear* quickly. What the person waits for today is SPIDY finishing: until then it is busy, uses the GPU and may report a wrong result.

## 3. The path

```mermaid
flowchart LR
  A[Words] --> B{Stop?}
  B -- no --> C[One pass: action, names, leftovers]
  C --> D{One action, nothing left over, name resolved?}
  D -- yes --> E[Consent]
  E --> F[Gate]
  F --> G[Ledger: already done?]
  G --> H[Tool]
  H --> I[Direct check]
  I --> J[Fixed reply]
  D -- no --> K[Other routes]
```

Combined: detection, intent and entities are one pass. Skipped: context lookup (unless a reference word is present), workflow planning, model status, picture, control list, model check, generated reply.

Never skipped: Stop, consent, gate, ledger, result check.

## 4. Tool registry

One typed table in code. It is not a plugin system.

```ts
interface Tool<A> {
  name: ToolName;
  parse(args: unknown): A | null;        // null: invalid, refused before the gate
  effect: 'read' | 'reversible' | 'external' | 'destructive';
  key(a: A): string | undefined;         // duplicate key for the ledger
  run(a: A, ctx: RunContext): Promise<ToolResult>;
  check(a: A, before: Seen, ctx: RunContext): Promise<CheckResult>;
  timeoutMs: number;
  modelMayUse: boolean;
}
```

| Tool | Effect | Exists today? | Direct check | Qwen may use? |
|---|---|---|---|---|
| `open_app` | reversible | Yes; lookup must be extended | Window of that app in front | Yes |
| `go_site` | reversible | Yes | Address bar host and page title | Yes |
| `volume` | reversible | **No** | Read the value back | No, at first |
| `mute` | reversible | **No** | Read the state back | No, at first |
| `screenshot` | reversible (writes a file) | **No** | File exists and opens as an image | No |
| `close_window` | reversible, may lose work | **Test-only** | Window handle is gone | No |
| `close_tab` | reversible, may lose form text | **No** | Tab is gone and the window remains | No |
| `click`, `type`, `press`, `scroll` | by context | Yes | By workflow | Yes, as today |
| `read_project` | read | **No** | File list within the granted folder | No; its output is given to Qwen |

New tools are **not** added to Qwen's command language at first, so the model gains no new power from this work. The registry has no tool for trading, shutdown, deletion or running shell commands.

## 5. Opening an app: the approved application list

### The problem

The app finds programs only in the Windows Start apps list. Chrome is not in that list on this laptop (E-M08), so "Open Chrome" fails unless a window is already open. The same failure is recorded from 23 December (E-R18).

### Options

| Option | For | Against | Decision |
|---|---|---|---|
| Add a Start menu shortcut for Chrome by hand | No code; expected to work, not tested | Fixes one app on one laptop | Good workaround for the owner in the meantime |
| Open a web address instead | Works today, since Chrome is the default browser | Opens an unwanted page; wrong if the default changes | Rejected for "open Chrome" |
| **Read Windows App Paths as a second source** | Standard Windows registration; covers Chrome and Edge | Needs a helper change; must be restricted | **Chosen** |
| Search Program Files | Finds more | Slow; could find unwanted programs | Rejected |
| Follow taskbar and desktop shortcuts | Chrome is pinned there | Shortcuts can carry arguments | Rejected |

### Rules for App Paths launches

1. The helper lists the entries itself and gives each an ID such as `apppath:chrome.exe`. SPIDY sends back only that ID, never a file path.
2. The target must exist and end in `.exe`.
3. No arguments are ever passed.
4. Only names in SPIDY's own table use this source (Chrome, Edge, Firefox and similar). It is an allow list.
5. Command shells, script hosts and system tools are refused even if registered.
6. The Start apps list is tried first.

A-01 (that this launch works) is proven or disproven in MS2.

### Name matching

- Exact name or a known short name only. The present loose match, "shortest name containing the word", is not used by the fast route.
- No match: "I couldn't find an app called X." A miss does not clear the cached list (D-15).
- Several matches: ask.

## 6. System commands

### Volume

- **Method:** Windows Core Audio `IAudioEndpointVolume` in the existing C# helper (W-03). No new package: the helper declares the interface itself.
- **Why not volume keys:** they cannot report the result, and they cannot set "40".
- **Amounts (proposed):** "konjam" 5 points, no amount 10, "romba" 20, a number sets that value.
- **Check:** read back within 1 point.
- **Edge cases:** already at the limit, muted while raising (says that it is still muted), no audio device, device changed between steps.
- **Interaction:** the echo guard pauses listening when a SPIDY step may have started media (`src/main/main.ts:194-201`). A volume change alone must not trigger it; a test covers that.

### Screenshot

- Saves a PNG in the person's Pictures\Screenshots folder and says where.
- Uses the existing screen capture and its rules for hiding password fields and private windows.
- Needs the existing screen consent. The picture is not sent to the model.

### Closing an app or tab

- **App:** post a normal close request (`WM_CLOSE`) to that exact window. The app may then ask about unsaved work; SPIDY reports that and **does not answer it**. Never force a process to end.
- **Tab:** "YouTube close pannu" finds the tab by its name in the browser's tab strip, selects it, confirms that it is in front, then closes that one tab.
- **Several matches:** ask.
- **Asking first:** not by default when exactly one matches (Q-03).
- `alt+f4` and `ctrl+w` written by Qwen become confirm actions (D-05).

## 7. Speech and early start

Early start is worth keeping: it acts while the person is still talking. Three changes:

1. Consent is checked before it (D-01).
2. The final request adopts the early step through the ledger key, so nothing opens twice.
3. If the finished sentence turns out to be more than a simple command, the early step counts as the first step of the workflow.

Only opening a known app or site may start early, as now. Volume, close and screenshot wait for the final words.

## 8. Permission on the fast path

The fast path calls the same `gate()` as Qwen's commands. Two additions:

- **A consent check inside the executor**, not only in `prepare()`, so no caller can forget it.
- **Provenance.** The gate asks before opening a web address the person did not name. Addresses built into a workflow (`youtube.com`) are marked as coming from SPIDY's own code. Only code can set that mark; text from the person, the screen or Qwen cannot.

## 9. Replies

| Result | Reply |
|---|---|
| Opened | "Chrome is open." |
| Already open | "Chrome was already open. It's in front now." |
| Volume | "Volume is 60%." |
| Failed | "I couldn't open Chrome: it isn't installed." |
| Not confirmed | "I asked Windows to open Chrome, but no window appeared in 12 seconds." |

Text only; speech output is a separate system.

## 10. Timeouts, repeats and cancelling

| Tool | Timeout | Repeat |
|---|---|---|
| `open_app` | 12 s, the present value | None; look again first. A second launch could open two windows |
| `go_site` | 8 s, the present value, then "still loading" | Once |
| `volume`, `mute` | 1 s | Once; setting the same value twice is harmless |
| `screenshot` | 5 s | Once |
| `close_window`, `close_tab` | 5 s | None |

Stop cancels any wait at once through the existing epoch.

## 11. Expected effect

| Measure | Today | Expected |
|---|---|---|
| Qwen calls for T01 to T05 and T07 | 2 to 3 (E-M02) | 0 |
| Model load on a cold start | 10.5–15.3 s | None |
| Finish time after the app is visible, model warm | At least one planning reply, about 1.1 s median (E-R05), plus the check | One window check |

The last row is an expectation from existing measurements. The real figures come from the before-and-after benchmark in [PERFORMANCE_BENCHMARK_PLAN.md](PERFORMANCE_BENCHMARK_PLAN.md).
