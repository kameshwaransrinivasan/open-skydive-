import { expect, test } from 'vitest';
import { LineParser, parseLine } from '../../src/main/agent/commands';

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
