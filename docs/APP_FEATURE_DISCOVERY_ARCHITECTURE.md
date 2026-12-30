# App Feature Discovery Architecture (Part 25)

## Today — CONFIRMED FROM SOURCE
Discovery is **per observation**: each turn the helper walks the visible UIA tree of the active window (bounded), and the planner sees the listed controls. Hidden features (closed menus, ribbon tabs not selected, dialogs not opened) are seen only after the planner opens them during a task.

## Proposed: safe, read-only feature discovery — PROPOSED (not built)
Goal: know an app's reachable commands before a task needs them, without changing the app's data.

1. **Static UIA harvest.** For the foreground app, read the visible tree plus, through UIA `ExpandCollapse`, the contents of top-level menus and ribbon tabs. Expand and then collapse at once; never `Invoke` a leaf.
2. **Safety rules.** Only expand/collapse and keyboard-free navigation; never invoke, never type, never touch password fields; pause on any person input (existing takeover); skip elevated windows; stop at any dialog.
3. **Record.** Per app (keyed by image path + file version): control path (menu › item), role, name, accelerator key (UIA `AcceleratorKey`/`AccessKey`), enabled state, timestamp. Stored locally next to task memory; deletable from Settings › Memory.
4. **Use.** `resolve.ts` may then propose "open menu X, choose Y" for an instruction whose target is not on screen. The planner still chooses; the gate and approvals are unchanged.
5. **Freshness.** Entries expire when the app's file version changes.

Constraints respected: no new model, no cloud, no app modification. Needs owner approval before it is built, because it adds UI exploration the person did not ask for.
