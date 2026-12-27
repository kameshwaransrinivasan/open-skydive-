# REA integration

**REA** (https://github.com/morluto/rea, MIT), npm package `rea-agents` **7.2.0**, pinned.

## How it is used

- **Where you use it:** in Work, in your own words, for example “investigate how C:\…\app.exe imports files”. There is no separate page. The task stays running while REA works, shows REA's progress as its status, and ends with REA's real answer: findings with evidence ids and the path of `report.md`. The Work page's engine card shows the findings, the tools run and Export report. Stop also stops REA.
- It is installed on request from Settings › Integrations into `%LOCALAPPDATA%\Slipstream\engines\rea`. The old folder is kept so nothing is downloaded twice. A private Node 24.24.0 (SHA-256 pinned) runs it.
- SPIDY talks to it over MCP on stdio (`src/main/engines/mcp.ts`, `rea.ts`). Only read-only tools are allowed, on the target you chose.
- It works on programs (files are read and never run) and websites (a private headless Chrome or Edge with an empty profile).
- Every finding must cite evidence REA actually produced. Claims without evidence are marked unknown. The report, evidence bundle and target hash are written to `investigations/`.
- A model is optional. If Qwen3.5-2B is set up in Ollama (0.3.0: the only model), it chooses further read-only REA tools and explains the evidence; without it the investigation still runs and reports what REA found. Investigating a website asks first. REA's own libraries were not removed.

## Tests (0.2.0, `test-results/rea.log`; the model step now targets `qwen3.5:2b-q4_K_M`)

| Test | Result |
|---|---|
| Investigates a real program (`spidy-helper.exe`); cites SendInput and CredWrite/Read/Delete; the target hash is unchanged | PASS |
| Investigates a website in a private browser | PASS |
| Can be stopped; refuses a missing target | PASS |
| Qwen3.5-2B explains the evidence | SKIPPED: needs Ollama with the model and `SLIPSTREAM_OLLAMA` |
