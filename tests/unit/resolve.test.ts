import { expect, test } from 'vitest';
import { parseLine } from '../../src/main/agent/commands';
import { ageSeconds, hintBlock, nameScore, parseIntent, resolve, videoTiles } from '../../src/main/agent/resolve';
import { systemPrompt, turnPrompt } from '../../src/main/agent/prompt';
import type { UiElement, WindowInfo } from '../../src/shared/types';

const win = (title: string, process = 'chrome'): WindowInfo => ({ hwnd: 1, title, process, pid: 1, className: '', minimized: false, foreground: true, rect: [0, 0, 1366, 768] });
let k = 0; const e = (role: string, name: string, extra: Partial<UiElement> = {}): UiElement => ({ id: `e${k++}`, role, name, rect: [10, 10 + k * 20, 200, 18], enabled: true, ...extra });

test('intent from Tanglish and English words', () => {
  expect(parseIntent('Hey Spidy, Chrome open pannu')).toMatchObject({ kind: 'open_app', app: 'Chrome' });
  expect(parseIntent('YouTube open pannu.')).toMatchObject({ kind: 'go_site', site: 'youtube.com' });
  expect(parseIntent('AI with Thiru channel open pannu')).toMatchObject({ kind: 'channel', target: 'AI with Thiru' });
  expect(parseIntent('open the AI with Thiru channel')).toMatchObject({ kind: 'channel', target: 'AI with Thiru' });
  expect(parseIntent('Last video play pannu')).toMatchObject({ kind: 'latest_video' });
  expect(parseIntent('latest video podu')).toMatchObject({ kind: 'latest_video' });
  expect(parseIntent('Vera video open pannu')).toMatchObject({ kind: 'another_video' });
  expect(parseIntent('another video play pannu')).toMatchObject({ kind: 'another_video' });
  expect(parseIntent('Chennai weather search pannu')).toMatchObject({ kind: 'search', text: 'Chennai weather' });
  expect(parseIntent('Search for Tamil songs')).toMatchObject({ kind: 'search', text: 'Tamil songs' });
  expect(parseIntent('Shorts tab click pannu')).toMatchObject({ kind: 'click', target: 'Shorts' });
  expect(parseIntent('Click the Sign in button')).toMatchObject({ kind: 'click', target: 'Sign in' });
  expect(parseIntent('Hello Spidy nu type pannu')).toMatchObject({ kind: 'type', text: 'Hello Spidy' });
  expect(parseIntent('B5 la 2000 type pannu')).toMatchObject({ kind: 'cell', target: 'B5', text: '2000' });
  expect(parseIntent('Keela scroll pannu')).toMatchObject({ kind: 'scroll', dir: 'down' });
  expect(parseIntent('scroll up')).toMatchObject({ kind: 'scroll', dir: 'up' });
  expect(parseIntent('Save pannu')).toMatchObject({ kind: 'save' });
  expect(parseIntent('Indha video title enna?')).toMatchObject({ kind: 'question' });
  expect(parseIntent('Video-a pause pannu')).toMatchObject({ kind: 'click', target: 'Pause' });
  expect(parseIntent('History section click pannu')).toMatchObject({ kind: 'click', target: 'History section' });
});

test('names: exact, contained and word-overlap matches; unrelated names score 0', () => {
  expect(nameScore('AI with Thiru', 'ai with thiru')).toBe(1);
  expect(nameScore('Pause (k)', 'Pause')).toBeGreaterThanOrEqual(0.85);
  expect(nameScore('Go to channel AI with Thiru', 'AI with Thiru')).toBeGreaterThanOrEqual(0.85);
  expect(nameScore('Gemini vs ChatGPT', 'AI with Thiru')).toBe(0);
  expect(ageSeconds('2 days ago')).toBe(172800); expect(ageSeconds('Title by X 1.2K views 3 weeks ago 12 minutes')).toBe(3 * 604800); expect(ageSeconds('Streamed 5 hours ago')).toBe(18000);
});

const videosTab = () => [e('TabItem', 'Home'), e('TabItem', 'Videos', { state: 'selected' }),
  e('Hyperlink', 'Claude Code full tutorial in Tamil', { value: 'https://www.youtube.com/watch?v=aaa' }), e('Text', '2 days ago'),
  e('Hyperlink', 'Gemini 3 review', { value: 'https://www.youtube.com/watch?v=bbb' }), e('Text', '9 days ago'),
  e('Hyperlink', 'Top 5 AI tools', { value: 'https://www.youtube.com/watch?v=ccc' }), e('Text', '3 weeks ago')];

test('latest video: the first tile of the Videos tab, checked against the age text; from Home the Videos tab first', () => {
  const els = videosTab(), r = resolve({ instruction: 'Last video play pannu', elements: els, active: win('AI with Thiru - YouTube - Google Chrome') });
  expect(r.candidates[0]).toMatchObject({ line: 'click #2', el: 2 }); expect(r.candidates[0].why).toMatch(/newest.*2 days ago/);
  // Out of order on the page (a pinned older video first): the age text decides.
  const odd = [e('TabItem', 'Videos', { state: 'selected' }), e('Hyperlink', 'Old pinned video', { value: 'https://www.youtube.com/watch?v=old' }), e('Text', '1 year ago'), e('Hyperlink', 'Fresh one', { value: 'https://www.youtube.com/watch?v=new' }), e('Text', '3 hours ago')];
  expect(resolve({ instruction: 'latest video podu', elements: odd, active: win('X - YouTube - Google Chrome') }).candidates[0].line).toBe('click #3');
  const home = [e('TabItem', 'Home', { state: 'selected' }), e('TabItem', 'Videos'), e('TabItem', 'Shorts')];
  expect(resolve({ instruction: 'Last video play pannu', elements: home, active: win('AI with Thiru - YouTube - Google Chrome') }).candidates[0].line).toBe('click #1');
});

test('vera video: a tile not played yet; done only when a different video plays', () => {
  const els = videosTab();
  const r = resolve({ instruction: 'Vera video open pannu', elements: els, active: win('AI with Thiru - YouTube - Google Chrome'), played: ['Claude Code full tutorial in Tamil'] });
  expect(r.candidates.map((c) => c.line)).toEqual(['click #4', 'click #6']);
  const done = resolve({ instruction: 'Vera video open pannu', elements: [e('Button', 'Pause (k)')], active: win('Gemini 3 review - YouTube - Google Chrome'), url: 'https://www.youtube.com/watch?v=bbb', played: ['Claude Code full tutorial in Tamil', 'Gemini 3 review'] });
  expect(done.satisfied).toBeTruthy(); expect(done.candidates[0].line).toMatch(/^done /);
});

test('channel: the listed channel link; not listed → the YouTube results page for that name; channel page → done', () => {
  const els = [e('ComboBox', 'Search'), e('Hyperlink', 'How to use ChatGPT', { value: 'https://www.youtube.com/watch?v=x' }), e('Hyperlink', 'AI with Thiru', { value: 'https://www.youtube.com/@aiwiththiru' })];
  expect(resolve({ instruction: 'AI with Thiru channel open pannu', elements: els, active: win('AI with Thiru - YouTube - Google Chrome') }).candidates[0].line).toBe('click #2');
  const home = resolve({ instruction: 'AI with Thiru channel open pannu', elements: [e('ComboBox', 'Search'), e('Button', 'Search')], active: win('YouTube - Google Chrome') });
  expect(home.candidates[0].line).toBe('go "youtube.com/results?search_query=AI+with+Thiru"');
  expect(home.candidates[1].line).toBe('set #0 "AI with Thiru"\npress enter');
  const page = resolve({ instruction: 'AI with Thiru channel open pannu', elements: [e('TabItem', 'Home'), e('TabItem', 'Videos')], active: win('AI with Thiru - YouTube - Google Chrome') });
  expect(page.satisfied).toMatch(/channel is open/);
});

test('apps, sites, search, typing, cells, questions; every suggestion parses and names a listed, usable control', () => {
  expect(resolve({ instruction: 'Chrome open pannu', elements: [], active: win('New Tab - Google Chrome') }).satisfied).toBeTruthy();
  expect(resolve({ instruction: 'YouTube open pannu', elements: [], active: win('Google - Google Chrome') }).candidates[0].line).toBe('go "youtube.com"');
  expect(resolve({ instruction: 'YouTube open pannu', elements: [], active: win('YouTube - Google Chrome') }).satisfied).toBeTruthy();
  expect(resolve({ instruction: 'Chennai weather search pannu', elements: [e('Edit', 'Address and search bar'), e('ComboBox', 'Search')], active: win('Google - Google Chrome') }).candidates[0].line).toBe('set #1 "Chennai weather"\npress enter');
  expect(resolve({ instruction: 'Hello nu type pannu', elements: [e('Document', 'Text editor', { focused: true })], active: win('Untitled - Notepad', 'Notepad') }).candidates[0].line).toBe('type "Hello"');
  expect(resolve({ instruction: 'B5 la 2000 type pannu', elements: [e('Edit', 'Name Box'), e('DataItem', 'B5')], active: win('Sales - Excel', 'EXCEL') }).candidates[0].line).toBe('click #1\ntype "2000"\npress enter');
  expect(resolve({ instruction: 'Indha page title enna?', elements: [], active: win('Chennai - Wikipedia - Google Chrome') }).candidates[0].line).toBe('answer "The title is Chennai - Wikipedia"\ndone "Answered"');
  // Never a password field, a disabled control, a control not listed, or a risky name.
  const els = [e('Edit', 'Password', { password: true }), e('Button', 'Delete account'), e('Button', 'Save', { enabled: false }), e('Button', 'Save draft')];
  expect(resolve({ instruction: 'Password click pannu', elements: els, active: win('X') }).candidates).toEqual([]);
  expect(resolve({ instruction: 'Delete account click pannu', elements: els, active: win('X') }).candidates).toEqual([]);
  expect(resolve({ instruction: 'Save draft click pannu', elements: els, active: win('X'), visible: [0, 1, 2] }).candidates).toEqual([]);
  for (const s of ['Last video play pannu', 'Vera video open pannu', 'AI with Thiru channel open pannu']) for (const c of resolve({ instruction: s, elements: videosTab(), active: win('AI with Thiru - YouTube - Google Chrome') }).candidates) for (const l of c.line.split('\n')) expect(parseLine(l)).not.toBeNull();
});

test('hint block goes into the turn prompt just before "Next commands:"; the system prompt has the new rules', () => {
  const r = resolve({ instruction: 'Last video play pannu', elements: videosTab(), active: win('AI with Thiru - YouTube - Google Chrome') }), h = hintBlock(r);
  expect(h).toMatch(/^Likely next commands/); expect(h).toContain('Option 1 (');
  const frame = { at: Date.now(), jpeg: null, width: 1366, height: 768, region: [0, 0, 1366, 768] as [number, number, number, number], signature: [], marked: [] };
  const p = turnPrompt({ task: 'x', updates: [], turn: 1, frame, windows: [], active: win('A'), elements: videosTab(), truncated: false, results: [], notes: [], history: [], compact: true, hints: h });
  expect(p.endsWith(`${h}\n\nNext commands:`)).toBe(true);
  expect(hintBlock({ intent: { kind: 'unknown' }, candidates: [] })).toBe('');
  const s = systemPrompt({ guide: false, space: 'norm1000', image: true, custom: '' });
  expect(s).toMatch(/opened with click #N/); expect(s).toMatch(/A question gets an answer line/); expect(s.length).toBeLessThan(2600);
});

test('video tiles: one per video (thumbnail and title links merged), Shorts and non-video links left out', () => {
  const els = [e('Hyperlink', '', { value: 'https://www.youtube.com/watch?v=aaa' }), e('Hyperlink', 'A long video title here', { value: 'https://www.youtube.com/watch?v=aaa' }), e('Hyperlink', 'Short clip', { value: 'https://www.youtube.com/shorts/zz' }), e('Hyperlink', 'About', { value: 'https://www.youtube.com/about' })];
  expect(videoTiles(els).map((t) => t.el)).toEqual([1]);
});
