# Release notes

## 0.1.2

- An app that is already in front is not opened again, and small models no longer get stuck doing so.
- Drawings from the last task are cleared when a new one starts.

## 0.1.1

- "Open Notepad" and similar requests are done at once, without waiting for a model.
- "Show me where…" always points at the control when it is on screen.
- Sessions record whether they finished, failed or were stopped.
- Clearer messages when Ollama has no models, and on the Rebuild page.

## 0.1.0

First version. Talk or type, and it works on your Windows desktop with the AI model you choose.

- A small panel at the top of the screen, opened with Ctrl+Shift+Space.
- Sees the screen you are on, or one app only, and works with the real mouse and keyboard.
- Move the mouse to take over. Esc twice, Stop, or saying "stop" ends the task.
- Ask "show me where…" and it draws on the screen without clicking.
- Asks first before sending, deleting, paying and similar actions.
- Works with OpenAI, Anthropic, Gemini, OpenRouter, OpenAI-compatible servers and Ollama.
- Reverse Engineer: study a program or website with REA, with evidence for each finding.
- Rebuild: recreate it with Craft Anything and your own coding agent.

### Known limits

- The cloud providers follow their documented formats but have not been tried with real keys.
- The model gets a fresh picture at each step, not video.
- Offline Windows speech recognition makes mistakes; a provider's transcription model is better.
- How well tasks go depends mostly on the model. Very small local models manage single steps, not long tasks.
- Not tested with several displays, on Windows 10, or on Arm.
- The installer is not signed.
- Studying native programs in depth needs Ghidra or IDA.
