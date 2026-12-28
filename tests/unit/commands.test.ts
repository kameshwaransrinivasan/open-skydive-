import { expect, test } from 'vitest';
import { afterClear, describe, isAction, LineParser, parseLine, PlanHistory, replyFeedback, webAddress } from '../../src/main/agent/commands';
import { systemPrompt } from '../../src/main/agent/prompt';
import type { Drawing } from '../../src/shared/types';

test('reads every action form the prompt teaches', () => {
  expect(parseLine('open "Notepad"')).toEqual({ op: 'open', name: 'Notepad' });
  expect(parseLine('click #12')).toEqual({ op: 'click', at: { el: 12 }, button: 'left', count: 1 });
  expect(parseLine('click 340 220')).toEqual({ op: 'click', at: { x: 340, y: 220 }, button: 'left', count: 1 });
  expect(parseLine('double #3')).toMatchObject({ count: 2 });
  expect(parseLine('right 5, 6')).toMatchObject({ button: 'right', at: { x: 5, y: 6 } });
  expect(parseLine('set #4 "a \\"b\\" c"')).toEqual({ op: 'set', el: 4, text: 'a "b" c' });
  expect(parseLine('type "hi\\nthere"')).toEqual({ op: 'type', text: 'hi\nthere' });
  expect(parseLine('press ctrl+shift+s')).toEqual({ op: 'press', keys: 'ctrl+shift+s' });
  expect(parseLine('press "Ctrl + L"')).toEqual({ op: 'press', keys: 'ctrl+l' });
  expect(parseLine('scroll down 5')).toEqual({ op: 'scroll', at: null, dx: 0, dy: 600 });
  expect(parseLine('scroll 10 20 0 -300')).toEqual({ op: 'scroll', at: { x: 10, y: 20 }, dx: 0, dy: -300 });
  expect(parseLine('drag 1 2 3 4')).toEqual({ op: 'drag', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } });
  expect(parseLine('box #2 "Here"')).toEqual({ op: 'box', at: { el: 2 }, label: 'Here' });
  expect(parseLine('step 2 #7 "Then this"')).toEqual({ op: 'step', n: 2, at: { el: 7 }, label: 'Then this' });
});

test('forgives list markers and code fences, rejects prose', () => {
  expect(parseLine('1. click #2')).toMatchObject({ op: 'click' });
  expect(parseLine('- `press enter`')).toEqual({ op: 'press', keys: 'enter' });
  for (const s of ['I will click the button', 'click', 'click the button', 'set "x"', 'explode #1', '']) expect(parseLine(s)).toBeNull();
});

test('yields a command as soon as its line ends, whatever the chunking', () => {
  const src = 'open "Notepad"\ntype "héllo"\npress ctrl+s';
  const whole = new LineParser(), a = [...whole.push(src), ...whole.end()];
  for (const n of [1, 3, 7]) {
    const p = new LineParser(), out = [];
    for (let i = 0; i < src.length; i += n) out.push(...p.push(src.slice(i, i + n)));
    out.push(...p.end());
    expect(out).toEqual(a);
  }
  const p = new LineParser();
  expect(p.push('click #1')).toEqual([]);
  expect(p.push('\ncl')).toHaveLength(1);
});
test('drawings take colour words: a colour, "text <colour>" and "bg <colour>", or six-digit hex', () => {
  expect(parseLine('circle #3 "File" red')).toEqual({ op: 'circle', at: { el: 3 }, label: 'File', color: '#ff3b30' });
  expect(parseLine('label #3 "Here" text white bg black')).toEqual({ op: 'label', at: { el: 3 }, text: 'Here', textColor: '#ffffff', background: '#000000' });
  expect(parseLine('box #2 "x" green background yellow')).toEqual({ op: 'box', at: { el: 2 }, label: 'x', color: '#34c759', background: '#ffd60a' });
  expect(parseLine('arrow #1 "Click" ff8800')).toEqual({ op: 'arrow', from: null, at: { el: 1 }, label: 'Click', color: '#ff8800' });
  expect(parseLine('step 2 #4 "Then" Blue')).toEqual({ op: 'step', n: 2, at: { el: 4 }, label: 'Then', color: '#0a84ff' });
  expect(parseLine('circle #3 "File"')).toEqual({ op: 'circle', at: { el: 3 }, label: 'File' }); // no colour asked: the person's own overlay colours
  expect(parseLine('circle #3 "File" sparkly')).toEqual({ op: 'circle', at: { el: 3 }, label: 'File' }); // an unknown word is ignored, never guessed
  expect(parseLine('circle #3 "File" text red')).toEqual({ op: 'circle', at: { el: 3 }, label: 'File', textColor: '#ff3b30' });
});

test('six digits on a drawing are a hex colour, not a coordinate', () => {
  expect(parseLine('circle #3 "File" 123456')).toEqual({ op: 'circle', at: { el: 3 }, label: 'File', color: '#123456' });
  expect(parseLine('label #3 "Here" text 000000 bg 999999')).toEqual({ op: 'label', at: { el: 3 }, text: 'Here', textColor: '#000000', background: '#999999' });
  expect(parseLine('box 10 20 300 40 "x" 112233')).toEqual({ op: 'box', at: { x: 10, y: 20, w: 300, h: 40 }, label: 'x', color: '#112233' });
  expect(parseLine('click 123456 20')).toEqual({ op: 'click', at: { x: 123456, y: 20 }, button: 'left', count: 1 }); // not a drawing: still a number
});

test('point is a pointer, distinct from arrow, and takes colours', () => {
  expect(parseLine('point #4 "Here"')).toEqual({ op: 'pointer', at: { el: 4 }, label: 'Here' });
  expect(parseLine('pointer #4 red')).toEqual({ op: 'pointer', at: { el: 4 }, color: '#ff3b30' });
  expect(parseLine('point 500 300 "Here" 00ff00')).toEqual({ op: 'pointer', at: { x: 500, y: 300 }, label: 'Here', color: '#00ff00' });
  expect(parseLine('arrow #4 "Here"')).toEqual({ op: 'arrow', from: null, at: { el: 4 }, label: 'Here' });
  expect(parseLine('point')).toBeNull();
  expect(describe({ op: 'pointer', at: { el: 4 } }, () => 'File')).toBe('Point at “File”');
  expect(isAction({ op: 'pointer', at: { el: 4 } })).toBe(false);
});

test('go takes web addresses only and is an action', () => {
  expect(parseLine('go "youtube.com"')).toEqual({ op: 'go', url: 'https://youtube.com/' });
  expect(parseLine('go youtube.com/@x/videos')).toEqual({ op: 'go', url: 'https://youtube.com/@x/videos' });
  expect(parseLine('go "https://www.youtube.com/results?search_query=AI+with+Thiru"')).toEqual({ op: 'go', url: 'https://www.youtube.com/results?search_query=AI+with+Thiru' });
  expect(parseLine('go "http://example.org/a"')).toEqual({ op: 'go', url: 'http://example.org/a' });
  for (const bad of ['go "javascript:alert(1)"', 'go "file:///C:/x.txt"', 'go "chrome"', 'go "AI with Thiru"', 'go "mailto:a@b.com"', 'go "data:text/html,x"', 'go']) expect(parseLine(bad)).toBeNull();
  expect(isAction({ op: 'go', url: 'https://youtube.com/' })).toBe(true);
  expect(describe({ op: 'go', url: 'https://youtube.com/' })).toBe('Go to youtube.com');
  expect(webAddress('YouTube.com')).toBe('https://youtube.com/');
  expect(webAddress('notepad')).toBeNull();
});

test('clear can target pointers, notes, drawings or all', () => {
  expect(parseLine('clear')).toEqual({ op: 'clear', what: 'all' });
  expect(parseLine('clear pointers')).toEqual({ op: 'clear', what: 'pointers' });
  expect(parseLine('clear notes')).toEqual({ op: 'clear', what: 'notes' });
  expect(parseLine('clear drawings')).toEqual({ op: 'clear', what: 'drawings' });
  expect(parseLine('clear all')).toEqual({ op: 'clear', what: 'all' });
  expect(parseLine('clear the kitchen')).toBeNull();
  const d: Drawing[] = [
    { id: 'b', kind: 'box', rect: [0, 0, 5, 5] }, { id: 'p', kind: 'pointer', at: [1, 1] }, { id: 'n', kind: 'label', at: [2, 2], label: 'x' },
    { id: 'a', kind: 'arrow', from: [0, 0], to: [1, 1] }, { id: 's', kind: 'step', at: [3, 3], n: 1 },
  ];
  // Groups as defined in the 82-feature matrix (VIS-10 boxes, circles, lines; VIS-11 arrows and the pointer; VIS-12 labels
  // and steps), the same as the panel's buttons. The agent's old grouping (arrows and steps under "drawings") disagreed.
  expect(afterClear(d, 'pointers').map((x) => x.id)).toEqual(['b', 'n', 's']);
  expect(afterClear(d, 'notes').map((x) => x.id)).toEqual(['b', 'p', 'a']);
  expect(afterClear(d, 'drawings').map((x) => x.id)).toEqual(['p', 'n', 'a', 's']);
  expect(afterClear(d, 'all')).toEqual([]);
});

test('REA and Craft Anything commands are gone: investigate and rebuild are not commands', () => {
  expect(parseLine('investigate "C:/app.exe" "how does it save"')).toBeNull();
  expect(parseLine('rebuild "example.com" "a copy"')).toBeNull();
  for (const guide of [true, false]) for (const remember of [true, false]) {
    const p = systemPrompt({ guide, space: 'norm1000', image: true, custom: '', remember });
    expect(p).not.toMatch(/investigate|rebuild|REA\b|Craft/);
  }
});

test('malformed model output is rejected, never guessed: JSON, prose, think text, placeholders, garbage', () => {
  const p = new LineParser();
  const got = [...p.push('{"op":"click","el":12}\n[{"op":"open","name":"Chrome"}]\nI will now click the button.\n<think>click #4</think>\nfocus "Window title"\nset #3 "new text"\n@@@###\n\u0000\u0001\nclick #'), ...p.end()];
  expect(got).toEqual([]);
  expect(p.rejected).toHaveLength(9);
  expect(parseLine('click #12 "Search"')).toEqual({ op: 'click', at: { el: 12 }, button: 'left', count: 1 }); // a label after a valid target is fine
});

test('the same screen-changing action twice in one reply runs once; repeatable keys and scrolls stay', () => {
  const p = new LineParser();
  const got = [...p.push('open "Chrome"\nopen "Chrome"\nset #3 "hello"\nset #3 "hello"\ntype "a"\ntype "a"\nclick #5\nclick #5\ngo "youtube.com"\ngo youtube.com\n'), ...p.push('press down\npress down\nscroll down 3\nscroll down 3\nset #3 "other"\n'), ...p.end()];
  expect(got.map((c) => c.op)).toEqual(['open', 'set', 'type', 'click', 'go', 'press', 'press', 'scroll', 'scroll', 'set']);
  expect(p.duplicates).toEqual(['open "Chrome"', 'set #3 "hello"', 'type "a"', 'click #5', 'go youtube.com']);
  expect(new LineParser().push('click #5\n').length + new LineParser().push('click #5\n').length).toBe(2); // per reply, not forever
});

test('cut() throws away an unfinished last line so a cut-off "click #12" never runs as "click #1"', () => {
  const p = new LineParser();
  expect(p.push('open "Chrome"\nclick #1')).toHaveLength(1);
  expect(p.cut()).toBe('click #1'); expect(p.end()).toEqual([]);
});

test('reply feedback names what was wrong: empty, JSON, prose, cut off, looping, duplicates', () => {
  expect(replyFeedback({ commands: 0, rejected: [], empty: true })[0]).toMatch(/empty/);
  expect(replyFeedback({ commands: 0, rejected: [] })[0]).toMatch(/empty/);
  expect(replyFeedback({ commands: 0, rejected: ['{"op":"click"}'] })[0]).toMatch(/JSON is not accepted/);
  expect(replyFeedback({ commands: 0, rejected: ['I think I should click'] })[0]).toMatch(/not valid commands: "I think I should click"/);
  expect(replyFeedback({ commands: 2, rejected: ['x'], guard: 'repeat' })).toEqual([expect.stringMatching(/repeated the same line/)]);
  expect(replyFeedback({ commands: 1, rejected: [], guard: 'truncated' })[0]).toMatch(/ran too long; its unfinished last line was ignored/);
  expect(replyFeedback({ commands: 1, rejected: [], guard: 'stray_think' })[0]).toMatch(/lost its format/);
  expect(replyFeedback({ commands: 1, rejected: [], duplicates: ['click #5'] })).toEqual(['You wrote "click #5" twice in one reply; it was done once only.']);
  expect(replyFeedback({ commands: 3, rejected: [] })).toEqual([]);
});

test('repeated identical plans on an unchanged screen are counted across turns', () => {
  const h = new PlanHistory(), plan = [parseLine('click #8')!, parseLine('say "Opening"')!];
  expect(h.note(plan, 'YouTube|a,b')).toBe(1); expect(h.note([parseLine('click #8')!], 'YouTube|a,b')).toBe(2); // say/note/wait do not count
  expect(h.note(plan, 'YouTube|a,b')).toBe(3);
  expect(h.note(plan, 'Channel|c,d')).toBe(1); // the screen changed: not a loop
  expect(h.note([parseLine('click #9')!], 'Channel|c,d')).toBe(1);
  expect(h.note([parseLine('say "hm"')!], 'Channel|c,d')).toBe(0); // talk only: nothing to repeat
  h.note(plan, 's'); h.reset(); expect(h.note(plan, 's')).toBe(1);
});
