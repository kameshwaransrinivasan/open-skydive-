import { expect, test } from 'vitest';
import { choiceBase, choicePrompt, choiceSchema, hasChoice, readChoice } from '../../src/main/agent/choose';
import { hintBlock, type Resolution } from '../../src/main/agent/resolve';

const r: Resolution = { intent: { kind: 'save' }, candidates: [{ line: 'press ctrl+s', why: 'Ctrl+S saves in this app', score: 0.9 }, { line: 'click #4', why: 'MenuItem "File" has that name', score: 0.8, el: 4 }] };

test('the schema allows only 0..number of options', () => {
  expect(choiceSchema(r)).toEqual({ type: 'object', properties: { option: { type: 'integer', enum: [0, 1, 2] } }, required: ['option'] });
  expect(hasChoice(r)).toBe(true); expect(hasChoice({ intent: { kind: 'unknown' }, candidates: [] })).toBe(false); expect(hasChoice(null)).toBe(false);
});
test('the chosen option becomes its parsed commands; 0, out of range and garbage give null', () => {
  expect(readChoice('{"option": 1}', r)?.commands).toEqual([{ op: 'press', keys: 'ctrl+s' }]);
  expect(readChoice('{"option":2}', r)?.commands[0]).toMatchObject({ op: 'click', at: { el: 4 } });
  for (const bad of ['{"option":0}', '{"option":3}', 'press ctrl+s', '']) expect(readChoice(bad, r)).toBeNull();
});
test('the choice prompt is the turn prompt without hints and without "Next commands:", plus the numbered options', () => {
  const hints = hintBlock(r), turn = `Task: save\n\nControls in the active window:\n#4 MenuItem "File"\n\n${hints}\n\nNext commands:`;
  const base = choiceBase(turn, hints); expect(base).not.toContain('Likely next commands'); expect(base).not.toContain('Next commands:'); expect(base).toContain('#4 MenuItem "File"');
  const p = choicePrompt(base, r, 'Save pannu');
  expect(p).toContain('newest instruction: "Save pannu"'); expect(p).toMatch(/Option 1: Ctrl\+S saves in this app\n {2}press ctrl\+s/); expect(p).toContain('Option 2:'); expect(p).toContain('Option 0: none');
});
