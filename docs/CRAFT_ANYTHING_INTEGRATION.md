# Craft Anything integration

**Craft Anything** (https://github.com/storytold/craft-anything, MIT or Apache-2.0), **0.7.0** portable, SHA-256 pinned.

## How it is used

- **Where you use it:** in Work, in your own words, for example “recreate this website”. There is no separate page. SPIDY asks first, then the task follows Craft's own Study → Build → Check → Ready. Craft's questions and approvals, Pause, Stop, Resume, Fix what is missing, Preview, Open project and Refine are in the engine card on the Work page. Stop also stops the build.
- It is installed on request into `%LOCALAPPDATA%\Slipstream\engines\craft` and driven over its CLI and MCP (`src/main/engines/craft.ts`).
- Flow: REA studies the target, Craft builds a project in `Documents\SPIDY COMPUTER Projects`, Craft checks it visually at 1440, 768 and 390 px, and REA can inspect the result.
- **Builder.** Craft Anything needs a coding-agent CLI to write code. It supports Claude Code, Codex or Gemini CLI, and SPIDY uses whichever is signed in (`install.ts` `ensureBuilder`). This is Craft Anything's own requirement and is kept because the brief says not to remove libraries Craft needs. **These CLIs are not SPIDY model providers**: SPIDY's planning never uses them.
- Starting a rebuild always asks first. Craft's own approval questions can be answered only by you.

## Test (0.2.0, `test-results/craft.log`)

`I-craft` "REA → Craft → check → REA on the rebuild": **PASS** in 103 s. All three visual checks passed, with an overall similarity of **97.8%** to the original page.
