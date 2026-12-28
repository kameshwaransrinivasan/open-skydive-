import { expect, test } from 'vitest';
import { afterClear, describe, isAction, LineParser, parseLine, webAddress } from '../../src/main/agent/commands';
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
  expect(afterClear(d, 'pointers').map((x) => x.id)).toEqual(['b', 'n', 'a', 's']);
  expect(afterClear(d, 'notes').map((x) => x.id)).toEqual(['b', 'p', 'a', 's']);
  expect(afterClear(d, 'drawings').map((x) => x.id)).toEqual(['p', 'n']);
  expect(afterClear(d, 'all')).toEqual([]);
});
