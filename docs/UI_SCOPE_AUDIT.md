# UI scope audit

> **Note (27 December 2026, SPIDY COMPUTER 0.3.0).** Work, Sessions and Settings remain the only pages. In Settings, the Models section is now **Model** (Qwen3.5-2B only); the checking model, fallback, Gemini Live check, LM Studio, Qwen3-VL and the speech-to-text and noise-cancellation controls were removed in 0.3.0. Voice now holds only the wake word.

SPIDY COMPUTER 0.2.0, 23 December 2026. Done against the 82-feature spec, section 3 ("Current UI cleanup").

**How this was done.** The screenshots named in the spec were not attached to the conversation. Instead, the audit read the UI source directly:
- navigation: `src/ui/workspace.tsx`, `TABS`
- routes: the `tab` strings sent by `openWorkspace` in `src/main/main.ts`
- every Settings section and control: `src/ui/settings.tsx`
- the panel: `src/ui/panel.tsx`
- stored history: `%APPDATA%\SPIDY COMPUTER\{sessions,investigations,rebuilds}`
- the Graphify code graph: `graphify-out/`, rebuilt after the change with `graphify update . --force`

Each item was sorted into one of four kinds:
1. one of the 82 features
2. a required integration
3. unnecessary or duplicate
4. demo or test content

Only kinds 1 and 2 stay in the product.

## Main navigation

| Item (before) | Kind | Decision | Why |
|---|---|---|---|
| Work | 1 (TXT-01, TXT-05, COL-*, CTRL-01, CMP-09) | **Keep** | The main place for work. |
| Reverse Engineer page | 3 | **Removed from navigation** | A separate workflow page. REA itself is **kept**: it now runs inside a Work task (below). |
| Rebuild page | 3 | **Removed from navigation** | A separate workflow page. Craft Anything itself is **kept**: it now runs inside a Work task (below). |
| Sessions | 1 (CTRL-07 Session Reopen) | **Keep** | Reopening and continuing a past task. |
| Settings | 1 (SET-*, SAF-09, PRI-*) | **Keep** | |
| Footer indicators "Screen is being read" and "Microphone is on" | 1 (PRI-01, PRI-02) | **Keep** | |

Old links still work: `reverse` and `rebuild` open Work, and `settings:engines` and `settings:spidy` open Settings › Integrations. This is tested in `I-ui` "scope: …".

## REA and Craft Anything: integrated, not removed

| Before | After |
|---|---|
| The agent's `investigate` command started REA, opened the Reverse Engineer page and ended the task at once with "findings appear in the Reverse Engineer tab". | The task stays running while the **real** REA engine works. The task status shows REA's progress, for example "REA: 4 tools finished, last inspect_pe_imports". The task's answer is REA's real result: the answer, the findings with their confidence and REA evidence ids, and the path of `report.md` (`investigationText` in `src/main/engines/rea.ts`). |
| The agent's `rebuild` command started Craft, opened the Rebuild page and ended the task at once. | It still asks first (safety gate: it runs a coding agent). The task then stays running through Study → Build → Check → Ready, **as Craft's own project file reports them**. It ends with Craft's real status, its last check and the project folder. |
| Stop did not reach the engines. | Stop, Esc twice and "Stop Spidy" abort the engine as well: `rea.stop` and `craft.pause(stop)`. |
| Craft's questions and approvals, Pause, Stop, Resume, Fix what is missing, Preview, Open project, Refine: all on the Rebuild page. | The same controls in an **engine card on the Work page**, shown only when the current task has started an engine (`EngineWork` in `src/ui/workspace.tsx`). REA's findings, evidence ids, tools run and Export report are in the same card. |
| Settings › Engines (install) and Settings › SPIDY | Merged into **Settings › Integrations**. The text says to ask for REA and Craft in Work, in your own words. |

Unchanged underlying code: `engines/rea.ts`, `engines/craft.ts`, `engines/install.ts`, `engines/mcp.ts`, every IPC call (`startInvestigation`, `controlRebuild` and the rest) and the REA → Craft evidence bridge (`withEvidence`). No working code was deleted because its page went away.

## Settings

| Section and control | Kind | Decision |
|---|---|---|
| Models › provider: Google Gemini, Ollama, LM Studio | 2 | Keep. These are the only three providers; OpenAI, Anthropic and OpenRouter were already removed, and `I-ui` checks none appear. |
| Models › API key (Credential Manager), Address (local only), Find models, Name, Test connection, Save | 2 | Keep |
| Models › Ollama status (download, unload, context, memory) | 2 (hardware limits, spec §13) | Keep |
| Models › Main model | 2 | Keep |
| Models › Model speed | 1 (SET-05) | Keep |
| Models › Checking model, Fallback | 2 | **Moved under "Advanced"**, shown only with 2 or more models. Fallback is never silent: you are told when it is used. |
| Models › Coordinates | 3 (troubleshooting) | **Moved under "Advanced"** |
| Models › Check Live API (Gemini Live evaluation) | 3 (diagnostic) | **Moved under "Advanced"**. Also available as `npm run test:live`. |
| Privacy › See my screen, Use my mouse and keyboard, Hear me, What it may look at, App, Send pictures | 1 (SAF-09, PRI-01, PRI-02, PRI-04, PRI-05, SCR-08) | Keep |
| Voice › Microphone, Noise cancellation (DeepFilterNet3), Wake word, Listen when the panel opens, engine status | 1 and 2 (VOI-*, WakeWord, Parakeet) | Keep |
| Control › Open shortcut, Stop shortcut | 1 (SET-02, SAF-08) | Keep |
| Control › Mouse speed | 1 (SET-03) | Keep |
| Control › Pace | 1 (SET-04 Action speed) | Keep |
| Control › Keep Focus | 1 (SET-06) | Keep |
| Control › Carry on by itself after I take over, Quiet time | 1 (CTRL-05) | Keep |
| Control › Custom instructions | 1 (SET-01) | Keep |
| Memory › Use memory, list, edit, delete, Reset memory | 1 (SET-07, SET-08) | Keep |
| Look › Text colour, Background colour, Drawings colour, Text size, Companion pointer | 1 (VIS-08, VIS-09; the overlay appearance the spec asks for) | Keep |
| Look › Theme, Panel position | 1 (the floating interface's appearance) | Keep |
| Engines › REA and Craft Anything install, builder, projects folder | 2 | **Merged into Integrations** |
| SPIDY › the link that lets the main SPIDY assistant send tasks | 2 (SPIDY ecosystem) | **Merged into Integrations** |
| SPIDY › STT folder, WakeWord folder | 2 (technical) | **Moved under "Folders"** in Integrations |
| SPIDY › Brain notice | 2 | Keep. It states plainly that `C:\SPIDY-BRAIN` does not exist on this computer. |

No placeholder settings, unused switches or duplicate fields were found beyond the items above.

## Demo and test data

Records found in `%APPDATA%\SPIDY COMPUTER` (copied there from `%APPDATA%\Slipstream` on first start) and in the projects folder:

| Record | What it is | Decision |
|---|---|---|
| `investigations/rea-mxyvtfdo-901cd1`: "How does it store API keys and how does it type on the keyboard?" on `slipstream-helper.exe`, 22 Dec | The API-key and helper-executable demo investigation | **Deleted, after a backup** |
| `rebuilds/craft-mxyvu9h9-683803.json`: "Recreate this one-page unit converter…" from `http://127.0.0.1:47811/` (a local test server), 22 Dec | The unit converter demo rebuild | **Deleted, after a backup** |
| `Documents\Slipstream Projects\127-0-0-1` | The sample reconstruction output of that rebuild | **Deleted, after a backup** |
| `sessions/*.json` (9) | Real tasks that really ran, typed or spoken. Six include the owner's own Tamil and English voice commands. | **Kept**. They are not demo data. The three from 22 Dec ("Open Notepad", "Show me where the File menu is", "open chrome") were real runs on the real desktop, not seeded records. Delete any of them in Sessions if you do not want them. |

**Backup:** `C:\Users\kames\Documents\SPIDY COMPUTER backups\2026-12-23 demo cleanup\`, about 2.3 MB. It was checked byte for byte with `diff -r` before anything was deleted.

**Not touched:**
- `%APPDATA%\Slipstream`: the old app's own data, which still holds copies of the same demo records. It is never read again once SPIDY COMPUTER has settings.
- automated tests, test recordings, `test-results/`, the acceptance documents

The source has no seeding or demo-data code. A search for demo, sample, seed and fake in `src/` found only the deliberately wrong key that the Live evaluation uses as a negative test.

## Potential breakage risks and how they are covered

| Risk | Cover |
|---|---|
| A long Craft build keeps the task "acting" for minutes | Intended: it is one task. Stop ends it and stops Craft. Typing to steer still reaches the agent. To steer the build itself, use the engine card's "Tell the builder" box, which calls Craft's `rebuild_note`. |
| Craft's questions and approvals were on the removed page | They are in the Work engine card. The panel status says "waiting for you on the Work page". |
| Stop during an engine run must not report success | `U-orchestrator` "Stop during an engine run aborts the engine and reports nothing as finished" |
| The engine result must be the task's answer, and a failure must end the task as failed | `U-orchestrator` "REA and Craft Anything run inside the task…" |
| The Work summary must carry real evidence | `I-rea` "investigates a real program…": the real REA engine on `spidy-helper.exe`. Its `investigationText` contains the report path, the findings and `ev_` evidence ids. |
| Removed pages or old routes leave dead links | `I-ui` "scope: …" checks the navigation, the old routes, the Settings sections, and that REA and Craft still appear. |

## Evidence from this change

- `npm run typecheck`: clean
- `npx vitest run tests/unit`: 97 of 97 pass, 2 of them new
- `tests/integration/ui.test.ts`: 12 of 12 pass on the real Electron app, 1 of them new
- `tests/integration/rea.test.ts`: 3 pass, 1 skipped (the Ollama explanation test needs `SLIPSTREAM_OLLAMA`), on the real REA engine
- **Not yet run:** a full voice or text request, "investigate how … imports files", through the agent with a live model, end to end. It needs the computer idle, because the agent observes the real screen. The main model is now `qwen3-vl:2b-instruct` on Ollama. It is weak at multi-step planning, so a Gemini key would make this test meaningful.
