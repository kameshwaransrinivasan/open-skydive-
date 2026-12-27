import { expect, test } from 'vitest';
import { GUARD_DEFAULTS, StreamGuard } from '../../src/main/providers/guard';

// The guard between Qwen3.5-2B's stream and the command parser: thinking text never passes, loops are cut off.
const run = (chunks: string[], g = new StreamGuard()) => chunks.map((c) => g.push(c)).join('') + g.end();

test('text outside <think> passes unchanged, in any chunking', () => {
  const s = 'click #1\ntype "a < b"\ndone "ok"';
  expect(run([s])).toBe(s);
  expect(run(s.split(''))).toBe(s);
});
test('thinking is removed, including a tag split across chunks and in any letter case', () => {
  expect(run(['click #1\n<think>maybe press #2\n</think>done "ok"'])).toBe('click #1\ndone "ok"');
  expect(run(['click #1\n<th', 'ink>press', ' #2</thi', 'nk>done "ok"'])).toBe('click #1\ndone "ok"');
  expect(run('a<THINK>x</Think>b'.split(''))).toBe('ab');
  const g = new StreamGuard(); run(['<think>12345</think>'], g); expect(g.dropped).toBe(5);
});
test('an unclosed <think> drops everything after it, also at the end of the stream', () => {
  expect(run(['open "Notepad"\n<think>then click #4\n', 'and press enter'])).toBe('open "Notepad"\n');
  expect(run(['answer "x"\n<thin'])).toBe('answer "x"\n<thin'); // a tag never completed is plain text (not a command line)
  expect(run(['a <', 'b'])).toBe('a <b'); // a lone "<" that turns out not to be a tag is kept
});
test('the same line three times stops the stream', () => {
  const g = new StreamGuard(), out = run(['scroll down 5\n', 'scroll down 5\n', 'scroll down 5\n', 'scroll down 5\n', 'done "x"'], g);
  expect(g.stopped).toBe('repeat'); expect(out).toBe('scroll down 5\n'.repeat(3)); expect(g.push('more')).toBe('');
  const ok = new StreamGuard(); run(['click #1\nclick #2\nclick #1\n'], ok); expect(ok.stopped).toBeNull(); // twice is allowed
});
test('a line that never ends stops the stream', () => {
  const g = new StreamGuard(), out = run(['answer "', 'a'.repeat(GUARD_DEFAULTS.maxLine + 50)], g);
  expect(g.stopped).toBe('long_line'); expect(out.length).toBeLessThanOrEqual(GUARD_DEFAULTS.maxLine + 1);
});
test('too much text overall stops the stream', () => {
  const g = new StreamGuard({ maxChars: 100, maxLine: 1000, repeats: 3 }), lines = Array.from({ length: 40 }, (_, i) => `say "${i}"\n`);
  const out = run(lines, g); expect(g.stopped).toBe('too_long'); expect(out.length).toBe(100);
});
test('thinking text does not count towards the limits', () => {
  const g = new StreamGuard({ maxChars: 50, maxLine: 20, repeats: 3 });
  expect(run([`<think>${'x'.repeat(500)}\n${'same\n'.repeat(5)}</think>`, 'done "ok"'], g)).toBe('done "ok"'); expect(g.stopped).toBeNull();
});

test('a stray </think> with no opening tag ends the stream (measured: the model then repeated its whole answer)', () => {
  const g = new StreamGuard();
  const out = g.push('set #4 "Globex"\npress ctrl+s\n</th') + g.push('ink>\nset #4 "Globex"\npress ctrl+s\n') + g.end();
  expect(out).toBe('set #4 "Globex"\npress ctrl+s\n');
  expect(g.stopped).toBe('stray_think');
});
