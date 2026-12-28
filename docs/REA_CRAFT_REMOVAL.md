# REA and Craft Anything: dependency review and removal

Date: 28 December 2026. Owner's instruction: REA and Craft Anything are not part of SPIDY COMPUTER. Remove them only after checking that nothing else depends on them, without destroying user data.

## Dependency review (before removal)

| Where | What used REA or Craft | Used by anything else? |
|---|---|---|
| `src/main/engines/rea.ts`, `craft.ts`, `install.ts`, `mcp.ts` | The engines, their installer and the MCP client that talked to REA | No. Imported only by `main.ts`, `tests/unit/misc.test.ts` and the three integration tests below. `mcp.ts` was imported only by `rea.ts` |
| `src/main/agent/commands.ts` | `investigate` and `rebuild` commands | No other command uses them (Agent 3 removes them in its files) |
| `src/main/agent/prompt.ts` | `engines` option and its prompt lines | No (Agent 3) |
| `src/main/agent/orchestrator.ts` | `engine` hook and the `investigate`/`rebuild` case | No |
| `src/main/agent/decide.ts` | Confirmation rules for those two commands | No |
| `src/main/main.ts` | Engines object, REA, Craft, 10 API methods, `pickTarget`, the Craft model hook, closing Craft on quit | `pickTarget` and `projectsDir` were used only by Craft |
| `src/shared/types.ts`, `api.ts` | `Investigation`, `Finding`, `Rebuild`, `RebuildStage`, `EngineStatus`, `Session.reaId/rebuildId`, `Settings.projectsDir`, events `engines`, `investigation`, `rebuild` | No |
| `src/ui/workspace.tsx`, `settings.tsx` | REA/Craft cards in Work; engines list in Settings › Integrations | No; the SPIDY link section stays |
| `package.json` | No dependency was ever added for them | — |

## What was removed

- `git rm`: `src/main/engines/` (four files), plus `tests/integration/craft.test.ts`, `rea.test.ts` and `skydive-rea.test.ts`. They remain in git history (last present in 888a32f).
- All the code paths in the table above.
- The REA/Craft unit tests in `misc.test.ts`, `orchestrator.test.ts` and `decide.test.ts`.
- `git mv` to `docs/archive/`: REA_INTEGRATION, CRAFT_ANYTHING_INTEGRATION, REA_EVIDENCE_REGISTER, SKYDIVE_REA_FORENSIC_INVESTIGATION and UI_SCOPE_AUDIT. Also `scripts/rea-*.mjs` to `scripts/archive/`.

UI now: Work, Sessions, Settings. Nothing else.

## What was deliberately NOT deleted (user data and tools)

- `%LOCALAPPDATA%\Slipstream\engines\` (`craft`, `craft-config`, `node`, `rea`): the engines installed earlier. The app no longer reads this folder. It holds the owner's files, so deleting it is the owner's choice.
- Saved investigation and rebuild records in the app's data folder, and `test-results/rea-skydive/`, `test-results/craft/`: old evidence, kept as history. Existing sessions that carry `reaId`/`rebuildId` still load, because the extra fields are ignored.
- The REA MCP server configured in Claude Code. It is a developer tool outside the product, and SPIDY COMPUTER does not use it.

## Checks after removal

`npx tsc --noEmit -p .` clean; `npx vitest run tests/unit`: 175/175 passed (before the other agents' test additions). `grep` finds no `engines/`, `investigate`, `rebuild`, `REA` or `Craft` in `src/`, except in files owned by Agent 3, which it is removing in parallel.
