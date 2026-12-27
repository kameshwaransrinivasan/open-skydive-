# Task context design

27 December 2026. This document covers short-term memory of the active task. It is separate from the persistent personal memory (Settings › Memory), and the two are never mixed. It is based on Agent 2's and Agent 4's audits:
- `orchestrator.ts:38` keeps the task as plain strings.
- `:53-60` cancels the running step on every new instruction.
- `:62` turns a follow-up into a new task.
- `:201` lets words from a cancelled segment still open a site without asking.

## Shape
```ts
interface Segment { id: string; raw: string; normalized: string; source: 'voice' | 'text' | 'spidy'; state: 'partial' | 'stable' | 'final' | 'cancelled';
  kind: 'new' | 'follow_up' | 'correction' | 'question' | 'stop' | 'incomplete'; command?: string; at: number; cancels?: string[] }
interface ActionRecord { id: string; segmentId: string; turn: number; epoch: number; kind: string; target: string; key?: string;
  risk: 'low' | 'ask' | 'refuse'; state: 'planned' | 'validated' | 'running' | 'done' | 'failed' | 'cancelled' | 'obsolete' | 'unknown';
  detail?: string; startedAt?: number; endedAt?: number }
interface TaskContext { id: string; goal: string; segments: Segment[]; actions: ActionRecord[];   // ledger, see execution.ts
  app: { hwnd?: number; title?: string; process?: string; url?: string };   // what is being controlled
  screen: { at: number; frameSeq: number; elements: { id: number; name: string; role: string; rect: number[] }[] } | null;
  pending: { id: string; question: string; actionId?: string }[];          // approvals and questions waiting
  corrections: { segmentId: string; cancelled: string[]; replacement?: string }[];
  status: 'listening' | 'planning' | 'acting' | 'observing' | 'waiting' | 'done' | 'failed' | 'stopped' }
```

## Rules
1. **Goal.**
   - The first `new` segment sets the goal.
   - A `follow_up` extends it: "YouTube open pannu" after "Chrome open pannu" is the same task.
   - A new task starts only when the person names an unrelated goal, or after "new task" or "pudhu task".
   - A follow-up within 2 minutes of the end of a task continues that task, with its app and screen context.
2. **Segments** keep raw and normalized text side by side. A `partial` segment is shown in the panel but never acted on. A `cancelled` segment stays in the history, marked as such, and its words no longer count as the person's words for the safety gate.
3. **Corrections.**
   - The rules pick what is negated (12 of 12 in the Phase 0 measurement).
   - That segment's pending actions become `obsolete`. The running action is cancelled only if it belongs to that segment.
   - Done actions stay done: Chrome stays open.
   - The replacement becomes a new segment.
4. **Actions** live in the ledger with IDs. A `done` or `running` key is never repeated; it is shown as "already done (aN)". An action interrupted after it was sent becomes `unknown`, and the next observation decides what happened.
5. **Screen.** The latest observation (the element list with positions) is kept, so follow-ups like "adhukku pakkathula enna irukku?" are answered from the same screen. Neighbours are found from the element positions, in the same row or column.
6. **Prompt block** (Qwen gets this every turn):
   - It is capped at ~1,000 tokens: the last 8 segments in full and older ones on one line each.
   - It lists completed, running and remaining actions, the app (title, URL), pending questions and corrections.
   - Measured: 20 segments take 655 tokens, and a full turn stays under ~4.5k of 8192.
7. **Lifetime.**
   - The context lives in memory for the session, and is saved with the session text only if "Keep session history" is on.
   - Stop ends dispatch.
   - The context stays until the person starts a new task, so "continue" works.
