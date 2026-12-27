import { expect, test } from 'vitest';
import { asksToRemember } from '../../src/main/agent/orchestrator';
import { systemPrompt } from '../../src/main/agent/prompt';

test('memory is offered only when the person asks to remember something', () => {
  for (const w of ['remember that I use dark mode', "don't forget my folder is D:\\work", 'idha nyabagam vachiko', 'இதை நினைவில் வை']) expect(asksToRemember(w), w).toBe(true);
  for (const w of ['rename the company to Globex', 'open notepad', 'File menu enga irukku?']) expect(asksToRemember(w), w).toBe(false);
});

test('the action prompt tells the model to use set for field text', () => {
  const p = systemPrompt({ guide: false, space: 'norm1000', image: true, custom: '', engines: false });
  expect(p).toContain("use set with the field's number"); expect(p).not.toContain('remember "');
});
