// Builds the per-feature documents from one source of truth, docs/82_FEATURE_ACCEPTANCE_MATRIX.md, plus the Skydive
// findings of docs/SKYDIVE_REA_FORENSIC_INVESTIGATION.md. Statuses and evidence are never invented here: they are copied.
// Usage: node scripts/feature-reports.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const md = readFileSync('docs/82_FEATURE_ACCEPTANCE_MATRIX.md', 'utf8');
const cells = (l) => l.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
const rows = md.split('\n').filter((l) => /^\| [A-Z]+-\d+ \|/.test(l)).map(cells).map(([id, feature, status, ui, source, test, gap]) => ({ id, feature, status, ui, source, test, gap }));
if (rows.length !== 82 || new Set(rows.map((r) => r.id)).size !== 82) throw new Error(`expected 82 unique rows, got ${rows.length}`);

// What the spec asks to investigate for each feature (spec phase 3), and the Skydive evidence (forensic findings F01–F27).
// O = DIRECTLY OBSERVED by REA (T1, learn.chatgpt.com, ev_1c38ad5f…); D = PUBLICLY DOCUMENTED (web fetch of T2/T3, not REA); I = INFERRED.
const S = {
  'VOI-01': ['Actual physical microphone capture', 'O: F02 node 266 "hears audio from your microphone in real time"; F05 node 305'],
  'VOI-02': ['Continuous, low-latency voice interaction', 'O: F02, F08 node 348 (background listening); D: F20 audio tokens'],
  'VOI-03': ['Conversational instructions', 'O: F01 node 264 "Tell it what you want to do by speaking or typing"'],
  'VOI-04': ['Safe action begins while user is speaking', 'O: F02 node 266 "can start clicking, typing, or scrolling while you\'re still talking"'],
  'VOI-05': ['Stop an active task through voice', 'O: F09 node 354 "interrupt and steer it during any action"'],
  'VOI-06': ['Add voice instructions during execution', 'O: F09 node 354 "keep talking and tell it what to do differently"'],
  'VOI-07': ['Verify mute and unmute', 'D: F26 (help) mute the microphone to type without listening'],
  'VOI-08': ['Start, stop and reconnect voice sessions', 'O: F06 nodes 309, 335 (waveform ends the voice connection)'],
  'TXT-01': ['Type and execute instructions', 'O: F01 node 264'],
  'TXT-02': ['Add instructions to active tasks', 'O: F10 node 356 "type follow-up instructions while Skydive works"'],
  'TXT-03': ['Switch an active voice session to typing', 'O: F10 node 356 "even if you started with voice"'],
  'TXT-04': ['Switch an active text session to voice', 'D: blog — switch between text and voice in the same session'],
  'TXT-05': ['Change execution direction', 'O: F09 node 354'],
  'TXT-06': ['Understand normal conversational language', 'O: F01 node 264'],
  'SCR-01': ['Actual desktop capture', 'O: F02 node 266; F05 node 303 (screen recording permission)'],
  'SCR-02': ['Continuous capture and supported real-time model streaming', 'O: F02 "sees live video of your screen"; D: F20 "a live video feed of the entire desktop"'],
  'SCR-03': ['Understand visible content', 'O: F02 node 266'],
  'SCR-04': ['Identify buttons, fields and menus', 'I: pointing at controls (F23 pointers, blog "circle where to click"); the method is UNKNOWN'],
  'SCR-05': ['Identify UI changes', 'I: from live video (F02) and steering during actions (F09)'],
  'SCR-06': ['Understand the sequence of visual events', 'I: from live video (F02, F20); not stated'],
  'SCR-07': ['Observe execution and respond', 'O: F01 node 264 "watch it work across apps in real time"'],
  'SCR-08': ['Maintain context across applications', 'O: F01 "across apps"; F13 node 412'],
  'CMP-01': ['Actual mouse movement', 'D: F24 (help) "Skydive may take control of the pointer again"'],
  'CMP-02': ['Agent cursor control', 'D: help "Skydive can use its own cursor to make the change."'],
  'CMP-03': ['Actual click execution', 'O: F02 "start clicking"'],
  'CMP-04': ['Correct keyboard text entry', 'O: F02 "typing"'],
  'CMP-05': ['Actual scrolling', 'O: F02 "scrolling"'],
  'CMP-06': ['Navigate between applications', 'D: blog "click, type, and navigate through your apps"'],
  'CMP-07': ['Complete tasks across apps', 'O: F01 "work across apps"'],
  'CMP-08': ['Edit documents, spreadsheets and designs', 'O: F13 node 412 "Format a spreadsheet, adjust a design"'],
  'CMP-09': ['Convert instructions into verified actions', 'O: F01 "turns words into actions"'],
  'VIS-01': ['Real desktop overlay', 'O: F01 "draw directly on your screen"'],
  'VIS-02': ['Show contextual text', 'O: F01 "show text"'],
  'VIS-03': ['Draw graphics', 'O: F01 "draw"'],
  'VIS-04': ['Annotate UI elements', 'O: F01 "add annotations"'],
  'VIS-05': ['Circle a specific control', 'D: blog — circles where to click (layer-mask example)'],
  'VIS-06': ['Point to a location', 'D: F23 (help) pointers'],
  'VIS-07': ['Explain software visually', 'O: F01 (text + annotations + drawing)'],
  'VIS-08': ['Change text colour', 'D: F18 (blog) "change the color of the background or text"'],
  'VIS-09': ['Change overlay background', 'D: F18 (blog)'],
  'VIS-10': ['Remove drawings', 'D: F23 (help) ask to clear, or the X on a drawing'],
  'VIS-11': ['Remove pointers', 'D: F23 (help)'],
  'VIS-12': ['Remove notes', 'D: F23 (help)'],
  'COL-01': ['Redirect active tasks', 'O: F09 node 354'],
  'COL-02': ['Real-time feedback', 'D: blog "watch what it\'s doing, give feedback"'],
  'COL-03': ['Improve current output', 'D: blog "guide, refine"'],
  'COL-04': ['Change the approach', 'D: blog "take it in an entirely new direction"'],
  'COL-05': ['Voice-based updates', 'O: F09 "keep talking"'],
  'COL-06': ['Text-based updates', 'O: F10 node 356'],
  'COL-07': ['Human and agent work together', 'O: node 414 "do things with you"'],
  'COL-08': ['Continuous improvement', 'O: F09; node 412 "steer as you go"'],
  'CTRL-01': ['Stop current action', 'O: F11 node 359 "Stop cancels the current action"'],
  'CTRL-02': ['Two ESC presses within one second', 'O: F11 node 359 "Esc twice within one second… outside the Skydive text box"; D: F27'],
  'CTRL-03': ['Physical mouse movement restores control', 'O: F11 "Move your mouse… to take over"; D: F24'],
  'CTRL-04': ['Physical typing restores control', 'O: F11 "start typing in another app to take over"'],
  'CTRL-05': ['Resume after safe user inactivity', 'O: F11 "Skydive can resume when you pause"; D: F24'],
  'CTRL-06': ['Minimize the interface', 'D: help (read 23 Dec, SKYDIVE_REFERENCE_AUDIT) — the panel can be minimized'],
  'CTRL-07': ['Reopen using shortcut', 'O: F07 node 313'],
  'CTRL-08': ['Mute and unmute', 'O: F06; D: F26'],
  'CTRL-09': ['Safely exit the session', 'D: F19 (blog) stop and exit by button, Esc twice or the start shortcut'],
  'SET-01': ['Save and apply instructions', 'O: F12 node 380'],
  'SET-02': ['Change shortcuts', 'O: F12 node 377'],
  'SET-03': ['Adjust cursor movement', 'O: F12 node 385'],
  'SET-04': ['Adjust action speed', 'D: F25 (help) Deliberate / Balanced / Fast'],
  'SET-05': ['Default/Fastest where supported', 'O: F04 node 274; node 387'],
  'SET-06': ['Type follow-up instructions while agent controls other apps', 'O: F12 node 387 "Keep focus in Skydive"'],
  'SET-07': ['View and manage memory', 'O: F12 node 387 "Memory"'],
  'SET-08': ['Reset memory safely', 'O: F12 node 387 "Reset Skydive\'s memory"'],
  'SAF-01': ['Monitor actions and responses', 'D: F15 (blog) checks "in real time"'],
  'SAF-02': ['Block unsafe operations', 'D: F15 (blog) "can block the response or stop the action"'],
  'SAF-03': ['Prevent unsafe execution', 'D: F15 (blog)'],
  'SAF-04': ['User input overrides agent', 'D: F17 (blog) "prioritize user inputs over agent inputs"; O: F11'],
  'SAF-05': ['Detect risky actions', 'D: F16 (blog) sending a message, deleting files permanently'],
  'SAF-06': ['Pause before sensitive actions', 'D: F16 (blog) "pause for a few seconds"'],
  'SAF-07': ['Request explicit confirmation', 'I: help "Watch what Skydive does, especially before it sends a message" — Skydive pauses; an explicit Yes is SPIDY\'s stricter choice'],
  'SAF-08': ['Cancel immediately', 'O: F11; D: F19'],
  'SAF-09': ['Control access permissions', 'O: F05 nodes 303, 305'],
  'PRI-01': ['No default persistent video retention', 'D: F21 (blog), F22 (help)'],
  'PRI-02': ['No default persistent audio retention', 'D: F21, F22'],
  'PRI-03': ['No application-data model training', 'D: F22 (help) "we do not train on any data from the Skydive app"'],
  'PRI-04': ['Screen permissions', 'O: F05 node 303'],
  'PRI-05': ['Microphone permissions', 'O: F05 node 305'],
};
for (const r of rows) if (!S[r.id]) throw new Error(`no Skydive evidence entry for ${r.id}`);

const live = (r) => r.status === 'VERIFIED' ? 'Done: real execution on this computer (see Test Evidence)' : `Needed: ${r.gap.replace(/\*\*/g, '') || 'see matrix'}`;
const connected = (r) => r.id === 'SCR-02' ? 'Yes, as timestamped screenshots through the local Ollama (the earlier and current frames reach the planning turn); not native video input' : 'Yes';
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const counts = rows.reduce((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {});
const totals = ['VERIFIED', 'TESTED', 'IMPLEMENTED', 'IN PROGRESS', 'NOT STARTED', 'BLOCKED'].map((k) => `${k} ${counts[k] ?? 0}`).join(' · ');

writeFileSync('docs/SKYDIVE_VS_SPIDY_COMPARISON.md', `# Skydive and SPIDY COMPUTER, feature by feature

${today}. Generated by \`scripts/feature-reports.mjs\` from the acceptance matrix and the REA forensic investigation. Do not edit by hand.

**Skydive Evidence** labels and finding numbers:
- **O**: DIRECTLY OBSERVED by REA on learn.chatgpt.com (evidence \`ev_1c38ad5f…\`; the node is REA's accessibility node)
- **D**: PUBLICLY DOCUMENTED on openai.com or help.openai.com, read by web fetch because REA met a bot check there
- **I**: INFERRED
- **F01–F27**: the findings in \`SKYDIVE_REA_FORENSIC_INVESTIGATION.md\`

**Totals:** ${totals} (82 in all)

| Feature ID | Feature | Skydive Evidence | SPIDY Source File | Implementation Status | Automated Test | Live Test | Final Status | Missing Work |
|---|---|---|---|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.feature} | ${esc(S[r.id][1])} | ${esc(r.source.split(' — ')[0])} | ${r.status === 'BLOCKED' ? 'Implemented in part (see Missing Work)' : 'Implemented'} | ${esc(r.test)} | ${esc(live(r))} | **${r.status}** | ${esc(r.gap || '—')} |`).join('\n')}
`);

writeFileSync('docs/82_FEATURE_GAP_ANALYSIS.md', `# 82-feature gap analysis

${today}. Generated by \`scripts/feature-reports.mjs\`. **Totals:** ${totals}.

The ten questions of the spec, one row per feature:
1. What Skydive documents, and what REA observed. These are one column, with labels as in SKYDIVE_VS_SPIDY_COMPARISON.
2. What SPIDY implements, and where.
3. Whether it is connected to the agent.
4. Whether it works (the status).
5. Whether an automated test exists.
6. Whether a live test is needed.
7. Whether it passed.
8. What is missing.

A status of TESTED means the automated tests pass, but one real element, named in "Missing", has not been exercised. It is **not** VERIFIED.

| ID | Feature | Skydive (documented / observed) | SPIDY implementation and location | Connected to the agent | Status | Automated test | Live test | Missing |
|---|---|---|---|---|---|---|---|---|
${rows.map((r) => `| ${r.id} | ${r.feature} | ${esc(S[r.id][1])} | ${esc(r.source)} | ${connected(r)} | **${r.status}** | ${esc(r.test)} | ${esc(live(r))} | ${esc(r.gap || '—')} |`).join('\n')}

## The critical gaps

${rows.filter((r) => r.status === 'BLOCKED').map((r) => `- **${r.id} ${r.feature}: BLOCKED.** ${esc(r.gap)}`).join('\n')}
- **Rows without a finished implementation:** ${rows.filter((r) => ['NOT STARTED', 'IN PROGRESS'].includes(r.status)).map((r) => r.id).join(', ') || 'none (by matrix status)'}. This line is computed from the matrix, not asserted.
- **What most TESTED rows need to become VERIFIED** is a live run that only the owner can provide: speaking into the microphone, physically pressing keys or moving the mouse, or a second display. See \`VOICE_AND_WAKEWORD_TEST_PLAN.md\` and TEST_REPORT "Tests for you".
`);

writeFileSync('docs/TEST_PLAN_ALL_82.md', `# Test plan: all 82 features

${today}. Generated by \`scripts/feature-reports.mjs\`. There is one test case per feature ID. "Actual result" and "Evidence" are copied from the acceptance matrix, which cites the test files that produced them. Status is the matrix status. A defect reference is given where a gap remains.

${rows.map((r, n) => `## TC-${String(n + 1).padStart(3, '0')} · ${r.id} ${r.feature}

| Field | Value |
|---|---|
| Test ID | TC-${String(n + 1).padStart(3, '0')} |
| Feature ID | ${r.id} |
| Objective | ${esc(S[r.id][0])} |
| Preconditions | SPIDY COMPUTER built (\`npm run build\`); ${/VOI|CTRL-08|TXT-03|TXT-04|COL-05/.test(r.id) ? 'the Parakeet STT environment (C:\\SPIDY-STT) present; microphone consent' : /CMP|CTRL-0[2-5]|SAF-0[2348]|SCR/.test(r.id) ? 'screen and control consent; the computer idle (the tests move the real mouse)' : 'a fresh test profile (SLIPSTREAM_DATA)'}${/model|Live with a model|0\.1\.0 E2E/i.test(r.gap + r.test) ? '; Qwen3.5-2B (qwen3.5:2b-q4_K_M) running in the local Ollama' : ''} |
| Procedure | Run the automated test named under Evidence${r.status !== 'VERIFIED' ? `, then the live step: ${esc(r.gap.replace(/\*\*/g, '') || 'see matrix')}` : ''} |
| Expected result | ${esc(r.source.split(' — ')[1] ?? r.source)} |
| Actual result | ${r.status === 'VERIFIED' ? 'As expected, on real Windows input, screen and engines' : r.status === 'TESTED' ? 'As expected in the automated tests; the live step is not yet done' : 'Not achievable yet; see Defect'} |
| Evidence | ${esc(r.test)} |
| Status | **${r.status}** |
| Defect reference | ${r.gap && r.gap !== '—' ? `GAP-${r.id}: ${esc(r.gap)}` : 'none'} |
`).join('\n')}`);

mkdirSync('test-results', { recursive: true });
writeFileSync('test-results/82-feature-results.json', JSON.stringify({ generated: new Date().toISOString(), source: 'docs/82_FEATURE_ACCEPTANCE_MATRIX.md', totals: counts, total: rows.length, features: rows.map((r) => ({ ...r, skydiveEvidence: S[r.id][1], objective: S[r.id][0], connectedToAgent: connected(r), liveTest: live(r) })) }, null, 2));
console.log('82 rows;', totals);
