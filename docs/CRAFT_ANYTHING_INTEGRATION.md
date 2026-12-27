# Craft Anything integration

**Craft Anything** (https://github.com/storytold/craft-anything, MIT or Apache-2.0), **0.7.0** portable, SHA-256 pinned.

## How it is used

- **Where you use it:** in Work, in your own words, for example “recreate this website”. There is no separate page. SPIDY asks first, then the task follows Craft's own Study → Build → Check → Ready. Craft's questions and approvals, Pause, Stop, Resume, Fix what is missing, Preview, Open project and Refine are in the engine card on the Work page. Stop also stops the build.
- It is installed on request into `%LOCALAPPDATA%\Slipstream\engines\craft` and driven over its CLI and MCP (`src/main/engines/craft.ts`).
- Flow: REA studies the target, Craft builds a project in `Documents\SPIDY COMPUTER Projects`, Craft checks it visually at 1440, 768 and 390 px, and REA can inspect the result.
- **Builder (0.3.0).** Craft Anything writes code through a builder backend. SPIDY sets up its own backend, **“SPIDY Qwen3.5-2B”**: Craft's `openai_compatible` kind pointed at Ollama's OpenAI-compatible endpoint on this computer (`http://127.0.0.1:11434/v1`, model `qwen3.5:2b-q4_K_M`), and chooses it as the builder (`src/main/engines/install.ts` `ensureBuilder`). Every other backend in SPIDY's private Craft settings (cloud agents such as Claude Code, Codex or Gemini CLI) is turned off, not deleted. The person's own Craft settings are never touched (`CRAFT_ANYTHING_CONFIG_DIR` is SPIDY's own folder).
- Starting a rebuild always asks first ("runs Craft Anything with Qwen3.5-2B"). Craft's own approval questions can be answered only by you.

**Limit.** The builder always uses the default tag and address above, not the tag and address saved in Settings › Model. A 2-billion-parameter model writes much weaker code than the coding agents Craft was designed for; expect simpler rebuilds.

## Test

- 0.2.0 (`test-results/craft.log`, historic): `I-craft` "REA → Craft → check → REA on the rebuild" passed in 103 s with an overall similarity of 97.8%. **That run used a cloud coding agent as the builder, which 0.3.0 no longer allows.**
- 0.3.0: `I-craft` with the local Qwen3.5-2B builder has not been run yet (needs `SLIPSTREAM_CRAFT=1`, Ollama and the model). See TEST_REPORT.md.
