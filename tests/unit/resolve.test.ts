import { expect, test } from 'vitest';
import { parseLine } from '../../src/main/agent/commands';
import { ageSeconds, hintBlock, nameScore, parseIntent, resolve, videoTiles } from '../../src/main/agent/resolve';
import { systemPrompt, turnPrompt } from '../../src/main/agent/prompt';
import type { UiElement, WindowInfo } from '../../src/shared/types';

const win = (title: string, process = 'chrome'): WindowInfo => ({ hwnd: 1, title, process, pid: 1, className: '', minimized: false, foreground: true, rect: [0, 0, 1366, 768] });
let k = 0; const e = (role: string, name: string, extra: Partial<UiElement> = {}): UiElement => ({ id: `e${k++}`, role, name, rect: [10, 10 + (k % 36) * 20, 200, 18], enabled: true, ...extra });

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
  expect(parseIntent('History section click pannu')).toMatchObject({ kind: 'click', target: 'History' }); // "section", "file", "folder" name the kind of thing, not its name
  expect(parseIntent('Wikipedia open pannu')).toMatchObject({ kind: 'go_site', site: 'wikipedia.org' }); // not "Wikipedi" + Tanglish "-a"
  expect(parseIntent('YouTube-a open pannu')).toMatchObject({ kind: 'go_site', site: 'youtube.com' });
  expect(parseIntent('Downloads folder open pannu')).toMatchObject({ kind: 'click', target: 'Downloads', open: true });
  expect(parseIntent('Budget 2026 file open pannu')).toMatchObject({ kind: 'click', target: 'Budget 2026', open: true });
  expect(parseIntent('File menu open pannu')).toMatchObject({ kind: 'click', target: 'File' });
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

test('channel: the listed channel link; not listed → the site search box (never a made-up address); channel page → done', () => {
  const els = [e('ComboBox', 'Search'), e('Hyperlink', 'How to use ChatGPT', { value: 'https://www.youtube.com/watch?v=x' }), e('Hyperlink', 'AI with Thiru', { value: 'https://www.youtube.com/@aiwiththiru' })];
  expect(resolve({ instruction: 'AI with Thiru channel open pannu', elements: els, active: win('AI with Thiru - YouTube - Google Chrome') }).candidates[0].line).toBe('click #2');
  const home = resolve({ instruction: 'AI with Thiru channel open pannu', elements: [e('ComboBox', 'Search'), e('Button', 'Search')], active: win('YouTube - Google Chrome') });
  expect(home.candidates[0].line).toBe('set #0 "AI with Thiru"\npress enter');
  expect(home.candidates.some((c) => /^go /.test(c.line))).toBe(false);
  const page = resolve({ instruction: 'AI with Thiru channel open pannu', elements: [e('TabItem', 'Home'), e('TabItem', 'Videos')], active: win('AI with Thiru - YouTube - Google Chrome') });
  expect(page.satisfied).toMatch(/channel is open/);
});

test('apps, sites, search, typing, cells, questions; every suggestion parses and names a listed, usable control', () => {
  expect(resolve({ instruction: 'Chrome open pannu', elements: [], active: win('New Tab - Google Chrome') }).satisfied).toBeTruthy();
  expect(resolve({ instruction: 'YouTube open pannu', elements: [], active: win('Google - Google Chrome') }).candidates[0].line).toBe('go "youtube.com"');
  expect(resolve({ instruction: 'YouTube open pannu', elements: [], active: win('YouTube - Google Chrome') }).satisfied).toBeTruthy();
  expect(resolve({ instruction: 'Chennai weather search pannu', elements: [e('Edit', 'Address and search bar'), e('ComboBox', 'Search')], active: win('Google - Google Chrome') }).candidates[0].line).toBe('go "google.com/search?q=Chennai+weather"');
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

// ------------------------------------------------------------------ screen-grounded target selection on realistic YouTube trees
// Shapes follow Chrome's UI Automation tree for YouTube (as captured in test-results/planner-fixtures): a result card is the
// avatar link, the title link (value = its address), then Text for the @handle and subscriber count; a video tile is the
// thumbnail link (its duration as name), the title link, views and age Text, then the channel byline link.
import { allChannelCards, channelHits, staleTarget, targetCheck } from '../../src/main/agent/resolve';
import { evidencedUrl, gate } from '../../src/main/agent/decide';
const YT = 'https://www.youtube.com';
/** Builds a page top to bottom: each element gets its own row inside a 1366x768 window; `off` puts it below the fold. */
function pageOf(rows: [string, string, Partial<UiElement>?][], startY = 120): UiElement[] {
  return rows.map(([role, name, extra], i) => ({ id: `p${i}`, role, name, rect: [300, startY + i * 22, 600, 20] as [number, number, number, number], enabled: true, ...extra }));
}
const chrome = (t: string) => win(`${t} - Google Chrome`);
const card = (name: string, handle: string, subs: string): [string, string, Partial<UiElement>?][] => [['Hyperlink', '', { value: `${YT}/${handle}` }], ['Hyperlink', name, { value: `${YT}/${handle}` }], ['Text', handle], ['Text', `${subs} subscribers`], ['Button', `Subscribe to ${name}.`]];
const tile = (title: string, v: string, age: string, by?: [string, string]): [string, string, Partial<UiElement>?][] => [['Hyperlink', '12:31', { value: `${YT}/watch?v=${v}` }], ['Hyperlink', title, { value: `${YT}/watch?v=${v}` }], ['Text', '1.2K views'], ['Text', age], ...(by ? [['Hyperlink', by[0], { value: `${YT}/${by[1]}` }] as [string, string, Partial<UiElement>]] : [])];
const ad = (title: string): [string, string, Partial<UiElement>?][] => [['Hyperlink', title, { value: `${YT}/watch?v=ad1` }], ['Text', 'Sponsored'], ['Text', '2 days ago']];
const idx = (els: UiElement[], name: string, from = 0) => els.findIndex((x, i) => i >= from && x.name === name);
const lines = (r: ReturnType<typeof resolve>) => r.candidates.map((c) => c.line);

/** "AI with Thiru" search results: a decoy channel with a similar name listed FIRST, an ad, videos from several channels. */
const searchResults = () => pageOf([['ComboBox', 'Search', { value: 'AI with Thiru' }], ['Button', 'Search'], ['Button', 'Filters'],
  ...card('AI with Thiru Clips', '@aiwiththiruclips', '1.1K'),
  ...ad('Learn AI in 30 days - online course'),
  ...card('AI with Thiru', '@aiwiththiru', '25.4K'),
  ...tile('Claude Code full tutorial in Tamil', 'v1', '2 days ago', ['AI with Thiru', '@aiwiththiru']),
  ...tile('ChatGPT tricks for students', 'v2', '1 month ago', ['Tech Tamizha', '@techtamizha']),
  ...tile('Gemini 3 review in Tamil', 'v3', '9 days ago', ['AI with Thiru', '@aiwiththiru'])], 100);

test('channel in mixed search results: the exact channel card, not the decoy listed first, not a video, not the first result', () => {
  const els = searchResults(), real = idx(els, 'AI with Thiru'), decoy = idx(els, 'AI with Thiru Clips');
  for (const say of ['AI with Thiru channel open pannu', 'aiwiththiru channel open pannu', '@AIwithThiru channel open pannu', 'open the AI with Thiru channel', 'AI With Thiru channel-ku po']) {
    const r = resolve({ instruction: say, elements: els, active: chrome('AI with Thiru - YouTube') });
    expect(r.intent.kind, say).toBe('channel');
    expect(lines(r)[0], say).toBe(`click #${real}`);
    expect(lines(r).some((l) => l === `click #${decoy}`), say).toBe(false);
    expect(r.candidates[0].why).toMatch(/channel result @aiwiththiru/);
    expect(r.candidates[0].target).toMatchObject({ id: els[real].id, name: 'AI with Thiru', x: 600, y: els[real].rect[1] + 10 });
  }
  // The byline under a video and the result card are the same channel: one entry, the card.
  const hits = channelHits(els, 'AI with Thiru'); expect(hits[0]).toMatchObject({ el: real, key: 'youtube.com/@aiwiththiru', card: true });
  expect(hits.filter((h) => h.key === 'youtube.com/@aiwiththiru')).toHaveLength(1);
  // A letter off from speech recognition still finds it.
  expect(lines(resolve({ instruction: 'AI with Tiru channel open pannu', elements: els, active: chrome('AI with Thiru - YouTube') }))[0]).toBe(`click #${real}`);
});

test('two channels match the name equally: a question, never a guess', () => {
  const els = pageOf([['ComboBox', 'Search', { value: 'AI with Thiru' }], ...card('AI with Thiru', '@aiwiththiru', '25.4K'), ...card('AI with Thiru', '@aiwiththiru_official', '3K'), ...tile('Some video', 'v9', '1 day ago')]);
  const r = resolve({ instruction: 'AI with Thiru channel open pannu', elements: els, active: chrome('AI with Thiru - YouTube') });
  expect(r.clarify).toMatch(/@aiwiththiru.*@aiwiththiru_official/);
  expect(lines(r)).toHaveLength(1); expect(lines(r)[0]).toMatch(/^ask "Which channel do you mean: AI with Thiru \(@aiwiththiru\) or AI with Thiru \(@aiwiththiru_official\)\?"$/);
  expect(parseLine(lines(r)[0])).toMatchObject({ op: 'ask' });
  expect(hintBlock(r)).toMatch(/^The screen does not show which one was meant: .* Do not guess\. Ask the person:\nask "/);
});

test('channel not in view: scroll to an off-screen card; not on the page: the search box; already searched: scroll; never a made-up address', () => {
  // The card is listed by UI Automation but below the fold (centre outside the window): scroll, do not click there.
  const below = pageOf([['ComboBox', 'Search', { value: 'AI with Thiru' }], ...card('AI with Thiru', '@aiwiththiru', '25.4K')], 900);
  const r = resolve({ instruction: 'AI with Thiru channel open pannu', elements: below, active: chrome('AI with Thiru - YouTube') });
  expect(lines(r)[0]).toBe('scroll down 3'); expect(r.candidates.some((c) => c.line.startsWith('click'))).toBe(false);
  // YouTube home: the search box.
  const home = pageOf([['Button', 'Guide'], ['ComboBox', 'Search'], ['Button', 'Search'], ...tile('Trending song', 'z1', '3 hours ago', ['Sony Music South', '@sonymusicsouth'])]);
  expect(lines(resolve({ instruction: 'AI with Thiru channel open pannu', elements: home, active: chrome('YouTube'), url: `${YT}/` }))).toEqual(['set #1 "AI with Thiru"\npress enter']);
  // Results for the name are shown but no channel of that name: scroll for it rather than searching again.
  const none = pageOf([['ComboBox', 'Search', { value: 'AI with Thiru' }], ...tile('ChatGPT tricks', 'v2', '1 month ago', ['Tech Tamizha', '@techtamizha'])]);
  expect(lines(resolve({ instruction: 'AI with Thiru channel open pannu', elements: none, active: chrome('AI with Thiru - YouTube'), url: `${YT}/results?search_query=AI+with+Thiru` }))).toEqual(['scroll down 3']);
  // Another site in front: YouTube's home page (a fixed address of the site), then its search. No channel address.
  const g = resolve({ instruction: 'AI with Thiru channel open pannu', elements: [], active: chrome('Google') });
  expect(lines(g)).toEqual(['go "youtube.com"']);
  for (const x of [r, g]) for (const c of x.candidates) expect(c.line).not.toMatch(/@|\/channel\/|watch\?v=|search_query/);
});

test('channel page in front: done; a similarly named channel\'s page is not done', () => {
  const tabs = pageOf([['TabItem', 'Home', { state: 'selected' }], ['TabItem', 'Videos'], ['TabItem', 'Shorts']]);
  expect(resolve({ instruction: 'AI with Thiru channel open pannu', elements: tabs, active: chrome('AI with Thiru - YouTube') }).satisfied).toBeTruthy();
  expect(resolve({ instruction: 'aiwiththiru channel open pannu', elements: tabs, active: chrome('AI with Thiru - YouTube'), url: `${YT}/@aiwiththiru` }).satisfied).toBeTruthy();
  expect(resolve({ instruction: 'AI with Thiru channel open pannu', elements: tabs, active: chrome('AI with Thiru Clips - YouTube') }).satisfied).toBeUndefined();
});

/** A channel Home: tabs, a featured older video first, then a shelf whose newest upload is not first. */
const channelHome = () => pageOf([['TabItem', 'Home', { state: 'selected' }], ['TabItem', 'Videos'], ['TabItem', 'Shorts'], ['TabItem', 'Playlists'],
  ...tile('My AI journey (featured)', 'f1', '1 year ago'), ...tile('Top 5 AI tools', 'h1', '3 weeks ago'), ...tile('Claude Code full tutorial in Tamil', 'h2', '2 hours ago'), ...tile('Gemini 3 review in Tamil', 'h3', '1 day ago')]);
/** The Videos tab, sorted Latest (or Popular when `popular`). */
const videosPage = (popular = false) => pageOf([['TabItem', 'Home'], ['TabItem', 'Videos', { state: 'selected' }], ['TabItem', 'Shorts'],
  ['Button', 'Latest', { state: popular ? '' : 'selected' }], ['Button', 'Popular', { state: popular ? 'selected' : '' }], ['Button', 'Oldest'],
  ...(popular ? [...tile('Top 5 AI tools', 'h1', '3 weeks ago'), ...tile('Claude Code full tutorial in Tamil', 'h2', '2 hours ago')] : [...tile('Claude Code full tutorial in Tamil', 'h2', '2 hours ago'), ...tile('Gemini 3 review in Tamil', 'h3', '1 day ago'), ...tile('Top 5 AI tools', 'h1', '3 weeks ago')])]);

test('latest video: Home → the Videos tab first, the newest by age text second; Videos tab → first tile; sorted Popular → Latest first', () => {
  const home = channelHome(), r = resolve({ instruction: 'Last video play pannu', elements: home, active: chrome('AI with Thiru - YouTube'), channel: 'AI with Thiru' });
  expect(lines(r)).toEqual([`click #${idx(home, 'Videos')}`, `click #${idx(home, 'Claude Code full tutorial in Tamil')}`]);
  expect(r.candidates[1].why).toMatch(/2 hours ago/);
  const vids = videosPage(), v = resolve({ instruction: 'latest video podu', elements: vids, active: chrome('AI with Thiru - YouTube'), url: `${YT}/@aiwiththiru/videos` });
  expect(lines(v)[0]).toBe(`click #${idx(vids, 'Claude Code full tutorial in Tamil')}`);
  const pop = videosPage(true), p = resolve({ instruction: 'Last video play pannu', elements: pop, active: chrome('AI with Thiru - YouTube') });
  expect(lines(p)[0]).toBe(`click #${idx(pop, 'Latest')}`); expect(p.candidates[0].why).toMatch(/sorted by Popular/);
  // Even then, the newest by its age text is the second choice, never the most popular first tile.
  expect(lines(p)[1]).toBe(`click #${idx(pop, 'Claude Code full tutorial in Tamil')}`);
  // On search results (no channel page) with the channel named earlier: the channel first.
  const s = searchResults(), sr = resolve({ instruction: 'Last video play pannu', elements: s, active: chrome('AI with Thiru - YouTube'), channel: 'AI with Thiru' });
  expect(lines(sr)[0]).toBe(`click #${idx(s, 'AI with Thiru')}`);
});

/** The watch page of the latest video: player controls, the channel byline, and Up next tiles (one of them the same video). */
const watchPage = () => pageOf([['Button', 'Pause (k)'], ['Button', 'Like this video along with 1,024 other people'], ['Button', 'Share'], ['Hyperlink', 'AI with Thiru', { value: `${YT}/@aiwiththiru` }], ['Button', 'Subscribe'],
  ...tile('Claude Code full tutorial in Tamil', 'h2', '2 hours ago', ['AI with Thiru', '@aiwiththiru']), ...tile('Trending song 2026', 'z1', '3 days ago', ['Sony Music South', '@sonymusicsouth']), ...tile('Gemini 3 review in Tamil', 'h3', '1 day ago', ['AI with Thiru', '@aiwiththiru'])]);

test('vera video on the watch page: not the one playing, not one played before, the same channel first; done when another plays', () => {
  const els = watchPage(), cur = 'Claude Code full tutorial in Tamil';
  const r = resolve({ instruction: 'Vera video open pannu', elements: els, active: chrome(`${cur} - YouTube`), url: `${YT}/watch?v=h2`, played: [cur], channel: 'AI with Thiru' });
  expect(r.intent.kind).toBe('another_video');
  expect(lines(r)[0]).toBe(`click #${idx(els, 'Gemini 3 review in Tamil')}`); expect(r.candidates[0].why).toMatch(/from AI with Thiru/);
  expect(lines(r)).not.toContain(`click #${idx(els, cur, 5)}`);
  // Everything listed was played already: back to the list.
  const only = pageOf([['Button', 'Pause (k)'], ...tile(cur, 'h2', '2 hours ago')]);
  expect(lines(resolve({ instruction: 'another video play pannu', elements: only, active: chrome(`${cur} - YouTube`), url: `${YT}/watch?v=h2`, played: [cur] }))).toEqual(['press alt+left']);
  const done = resolve({ instruction: 'Vera video open pannu', elements: els, active: chrome('Gemini 3 review in Tamil - YouTube'), url: `${YT}/watch?v=h3`, played: [cur, 'Gemini 3 review in Tamil'] });
  expect(done.satisfied).toBe('Another video is playing');
  // The latest video already playing: done.
  expect(resolve({ instruction: 'Last video play pannu', elements: els, active: chrome(`${cur} - YouTube`), url: `${YT}/watch?v=h2`, played: [cur] }).satisfied).toBeTruthy();
});

test('first / second result: counted in screen order, ads left out; by kind when the person says video or channel', () => {
  expect(parseIntent('first result open pannu')).toMatchObject({ kind: 'nth_result', n: 1, of: 'any' });
  expect(parseIntent('rendavathu video play pannu')).toMatchObject({ kind: 'nth_result', n: 2, of: 'video' });
  expect(parseIntent('open the 3rd video')).toMatchObject({ kind: 'nth_result', n: 3, of: 'video' });
  expect(parseIntent('second channel click pannu')).toMatchObject({ kind: 'nth_result', n: 2, of: 'channel' });
  const els = searchResults(), at = (say: string) => lines(resolve({ instruction: say, elements: els, active: chrome('AI with Thiru - YouTube') }))[0];
  expect(at('first result open pannu')).toBe(`click #${idx(els, 'AI with Thiru Clips')}`); // the first result IS the decoy card: asked for, so given
  expect(at('first video play pannu')).toBe(`click #${idx(els, 'Claude Code full tutorial in Tamil')}`); // the ad above it is not counted
  expect(at('second video play pannu')).toBe(`click #${idx(els, 'ChatGPT tricks for students')}`);
  expect(at('second channel open pannu')).toBe(`click #${idx(els, 'AI with Thiru')}`);
  expect(allChannelCards(els)).toEqual([idx(els, 'AI with Thiru Clips'), idx(els, 'AI with Thiru')]); // one per card, the named link, bylines not counted
  expect(at('fifth video play pannu')).toBe('scroll down 3');
});

test('targets are checked: on screen, inside the active window, still the same control before they run', () => {
  const w = chrome('X');
  expect(targetCheck(e('Button', 'OK', { rect: [100, 100, 80, 30] }), w)).toBeNull();
  expect(targetCheck(e('Button', 'OK', { rect: [100, 900, 80, 30] }), w)).toMatch(/outside the active window/);
  expect(targetCheck(e('Button', 'OK', { rect: [100, 100, 0, 0] }), w)).toMatch(/no box/);
  expect(targetCheck(e('Button', 'OK', { rect: [100, 100, 80, 30], enabled: false }), w)).toBe('disabled');
  expect(targetCheck(undefined, w)).toMatch(/not on this screen/);
  const els = searchResults(), r = resolve({ instruction: 'AI with Thiru channel open pannu', elements: els, active: w }), t = r.candidates[0].target!;
  expect(staleTarget(t, els, w)).toBeNull();
  // The page scrolled by 200 px: the same control is somewhere else now.
  expect(staleTarget(t, els.map((x) => ({ ...x, rect: [x.rect[0], x.rect[1] - 200, x.rect[2], x.rect[3]] as UiElement['rect'] })), w)).toMatch(/moved|no longer/);
  // A new page loaded: other controls.
  expect(staleTarget(t, pageOf([['Button', 'Pause (k)']]), w)).toMatch(/changed|no longer/);
});

test('gate: a YouTube channel or video address must come from the screen or the person; the site search is fine', () => {
  const g = (line: string, elements: UiElement[], words = 'youtube open pannu, AI with Thiru channel open pannu') => gate(parseLine(line)!, { guide: false, elements, processName: 'chrome', windowTitle: 'YouTube - Google Chrome', task: words, words, private: false }).kind;
  expect(g('go "youtube.com/@aiwiththiru"', [])).toBe('refuse');
  expect(g('go "https://www.youtube.com/watch?v=dQw4w9WgXcQ"', [])).toBe('refuse');
  expect(g('go "youtube.com/@aiwiththiru"', searchResults())).toBe('allow');
  expect(g('go "youtube.com/@aiwiththiru/videos"', searchResults())).toBe('allow');
  expect(g('go "https://www.youtube.com/watch?v=v3"', searchResults())).toBe('allow');
  expect(g('go "youtube.com/@aiwiththiru"', [], 'open youtube.com/@aiwiththiru')).toBe('allow');
  expect(g('go "youtube.com"', [])).toBe('allow');
  expect(g('go "youtube.com/results?search_query=AI+with+Thiru"', [])).toBe('allow');
  expect(evidencedUrl('youtube.com/@x', [e('Text', '@x')])).toBe(true);
  expect(evidencedUrl('youtube.com/@x', [], 'https://www.youtube.com/@x/featured')).toBe(true);
});

test('every suggestion on every fixture parses, and each #N names a usable on-screen control of that fixture', () => {
  const says = ['AI with Thiru channel open pannu', 'Last video play pannu', 'Vera video open pannu', 'first result open pannu', 'second video play pannu', 'latest video podu'];
  for (const [els, t] of [[searchResults(), 'AI with Thiru - YouTube'], [channelHome(), 'AI with Thiru - YouTube'], [videosPage(), 'AI with Thiru - YouTube'], [videosPage(true), 'AI with Thiru - YouTube'], [watchPage(), 'Claude Code full tutorial in Tamil - YouTube']] as [UiElement[], string][]) {
    for (const say of says) for (const c of resolve({ instruction: say, elements: els, active: chrome(t), played: ['Claude Code full tutorial in Tamil'], channel: 'AI with Thiru' }).candidates) {
      for (const l of c.line.split('\n')) expect(parseLine(l), `${say}: ${l}`).not.toBeNull();
      if (c.el !== undefined) { expect(targetCheck(els[c.el], chrome(t))).toBeNull(); expect(c.target?.id).toBe(els[c.el].id); }
    }
  }
});

test('search results for a channel name are not the channel page: the result card is clicked, not done', () => {
  const els = [e('TabItem', 'All', { state: 'Selected' }), e('TabItem', 'Videos'), e('Hyperlink', 'AI with Thiru @AI_with_Thiru•61.5K subscribers Master Data Science', { value: 'https://www.youtube.com/@AI_with_Thiru' }), e('Text', 'Latest from AI with Thiru')];
  const r = resolve({ instruction: 'AI with Thiru channel open pannu', elements: els, active: win('AI with Thiru - YouTube - Google Chrome'), url: 'https://www.youtube.com/results?search_query=AI+with+Thiru' });
  expect(r.satisfied).toBeUndefined(); expect(r.candidates[0].line).toBe('click #2');
});
test('"open" on a file in File Explorer is a double click; a menu named the same way is one click', () => {
  const els = [e('ListItem', 'Budget 2026.xlsx'), e('ListItem', 'Invoice 104.pdf'), e('MenuItem', 'File')];
  expect(resolve({ instruction: 'Budget 2026 file open pannu', elements: els, active: win('Reports - File Explorer', 'explorer') }).candidates[0].line).toBe('double #0');
  expect(resolve({ instruction: 'File menu open pannu', elements: els, active: win('notes.txt - Notepad', 'Notepad') }).candidates[0].line).toBe('click #2');
});
test('a link named only by its age or duration is not offered as a video', () => {
  const els = [e('Hyperlink', '3 days ago', { value: 'https://www.youtube.com/watch?v=aaa' }), e('Hyperlink', 'LLM Basics Explained 27 minutes', { value: 'https://www.youtube.com/watch?v=bbb' })];
  expect(videoTiles(els).map((t) => t.name)).toEqual(['LLM Basics Explained 27 minutes']);
});
test('Excel 2016 Name Box with no name (automation id 1001) and an unlisted standard folder in File Explorer', () => {
  const xl = [e('ComboBox', '', { automationId: '13' }), e('Edit', '', { automationId: '1001' }), e('DataItem', 'A1'), e('DataItem', 'B4')];
  expect(resolve({ instruction: 'B5 la 2000 type pannu', elements: xl, active: win('Sales.csv - Excel', 'EXCEL') }).candidates[0].line).toBe('set #1 "B5"\npress enter\ntype "2000"\npress enter');
  expect(resolve({ instruction: 'B5 la 2000 type pannu', elements: xl, active: win('notes.txt - Notepad', 'Notepad') }).candidates).toEqual([]);
  const ex = [e('Edit', 'Address Bar'), e('ListItem', 'Budget 2026.xlsx')];
  expect(resolve({ instruction: 'Downloads folder open pannu', elements: ex, active: win('Reports - File Explorer', 'explorer') }).candidates[0].line).toBe('set #0 "Downloads"\npress enter');
  expect(resolve({ instruction: 'Downloads folder open pannu', elements: [...ex, e('TreeItem', 'Downloads')], active: win('Reports - File Explorer', 'explorer') }).candidates[0].line).toBe('click #2');
});
test('the kind of control named ("Shorts tab") is preferred over links of the same name', () => {
  const els = [e('Hyperlink', 'Shorts'), e('Hyperlink', 'Shorts'), e('TabItem', 'Shorts'), e('Button', 'Sign in'), e('Hyperlink', 'Sign in')];
  const shorts = resolve({ instruction: 'Shorts tab click pannu', elements: els, active: win('AI with Thiru - YouTube - Google Chrome') });
  expect(shorts.candidates.map((c) => c.line)).toEqual(['click #2']);
  expect(resolve({ instruction: 'Shorts click pannu', elements: els, active: win('AI with Thiru - YouTube - Google Chrome') }).candidates.length).toBe(3); // no kind named: all three
  expect(resolve({ instruction: 'click the Sign in button', elements: els, active: win('YouTube - Google Chrome') }).candidates.map((c) => c.line)).toEqual(['click #3']);
});

// Skydive L05 (30 Dec): told "draw a home", Skydive drew it in Paint with one straight drag per shape. SPIDY's resolver now
// offers the same: the shape tool, then drags at points inside the canvas (#N@x,y, percent of the canvas).
test('draw intent: shapes in English and Tanglish, inside a longer task', () => {
  expect(parseIntent('Open Paint and draw a rectangle')).toMatchObject({ kind: 'draw', target: 'rectangle' });
  expect(parseIntent('draw a home')).toMatchObject({ kind: 'draw', target: 'house' });
  expect(parseIntent('draw a big circle')).toMatchObject({ kind: 'draw', target: 'circle' });
  expect(parseIntent('oru veedu varai')).toMatchObject({ kind: 'draw', target: 'house' });
  expect(parseIntent('square draw pannu')).toMatchObject({ kind: 'draw', target: 'rectangle' });
  expect(parseIntent('open the drawing folder')).not.toMatchObject({ kind: 'draw' });
});
test('#N@x,y targets a point inside a control', () => {
  expect(parseLine('drag #5@30,25 #5@70,75')).toEqual({ op: 'drag', from: { el: 5, rel: [30, 25] }, to: { el: 5, rel: [70, 75] } });
  expect(parseLine('click #5@10,90')).toMatchObject({ op: 'click', at: { el: 5, rel: [10, 90] } });
  expect(parseLine('click #5')).toMatchObject({ op: 'click', at: { el: 5 } });
  expect(parseLine('drag #5@130,25 #5@70,75')).toMatchObject({ from: { el: 5, rel: [100, 25] } });
});
test('draw in Paint: tool click, drags on the canvas, done; nothing without a canvas', () => {
  const paint = win('Untitled - Paint', 'mspaint'), canvas = e('Group', 'Using Brush tool on Canvas', { rect: [270, 313, 900, 450] });
  const els = [e('Button', 'Brushes'), e('ListItem', 'Line'), e('ListItem', 'Oval'), e('ListItem', 'Rectangle'), e('ListItem', 'Triangle'), e('ListItem', 'Right triangle'), canvas];
  const c = els.indexOf(canvas);
  const r = resolve({ instruction: 'draw a rectangle', elements: els, active: paint });
  expect(r.candidates[0].line).toBe(`click #3\ndrag #${c}@30,25 #${c}@70,75\ndone "Drew a rectangle"`);
  const h = resolve({ instruction: 'Open Paint and draw a home', elements: els, active: paint }).candidates[0].line.split('\n');
  expect(h[0]).toBe('click #3'); expect(h[3]).toBe('click #4'); expect(h.filter((l) => l.startsWith('drag')).length).toBe(3); expect(h.at(-1)).toMatch(/^done/);
  expect(h.filter((l) => !l.startsWith('done')).length).toBeLessThanOrEqual(5); // fits in one turn (at most 6 actions)
  expect(resolve({ instruction: 'draw a circle', elements: els, active: paint }).candidates[0].line).toMatch(/^click #2\n/);
  expect(resolve({ instruction: 'draw a rectangle', elements: els.slice(0, -1), active: paint }).candidates).toEqual([]);
});
test('"Open Paint and draw …" offers opening Paint while no canvas is on screen', () => {
  expect(parseIntent('Open Paint and draw a rectangle')).toMatchObject({ kind: 'draw', target: 'rectangle', app: 'Paint' });
  const r = resolve({ instruction: 'Open Paint and draw a rectangle', elements: [e('Button', 'Start')], active: win('Desktop', 'explorer') });
  expect(r.candidates[0].line).toBe('open "Paint"');
  expect(resolve({ instruction: 'Open Paint and draw a rectangle', elements: [e('Button', 'File')], active: win('Untitled - Paint', 'mspaint') }).candidates).toEqual([]);
});
test('house strokes: no stroke starts inside a shape drawn before it (Paint would move that shape)', () => {
  const canvas = e('Group', 'Using Brush tool on Canvas', { rect: [270, 313, 900, 450] }), els = [e('ListItem', 'Rectangle'), e('ListItem', 'Triangle'), canvas];
  const drags = resolve({ instruction: 'draw a home', elements: els, active: win('Untitled - Paint', 'mspaint') }).candidates[0].line.split('\n').filter((l) => l.startsWith('drag'))
    .map((l) => [...l.matchAll(/@(\d+),(\d+)/g)].map((m) => [+m[1], +m[2]]));
  drags.forEach(([[x, y]], i) => drags.slice(0, i).forEach(([[a, b], [c, d]]) => expect(x >= Math.min(a, c) && x <= Math.max(a, c) && y >= Math.min(b, d) && y <= Math.max(b, d)).toBe(false)));
});

// Round 11 head-to-head (31 Dec): Skydive's picture filled the window; SPIDY's sat small at 100% zoom.
test('a small canvas is fitted to the window before the first stroke, and only then', () => {
  const big: WindowInfo = { ...win('Untitled - Paint', 'mspaint'), rect: [0, 0, 1920, 1032] };
  const small = e('Group', 'Using Brush tool on Canvas', { rect: [609, 432, 701, 352] }), fit = e('Button', 'Fit to window');
  const els = [...['Rectangle', 'Triangle', 'Line', 'Oval', 'Fill'].map((t) => e('Button', t)), ...['Black', 'Light yellow', 'Dark red', 'Blue-grey', 'Brown', 'Gold', 'Yellow', 'Green', 'Lime', 'Light turquoise'].map((c) => e('ListItem', c)), fit, small];
  const first = resolve({ instruction: 'draw a home', elements: els, active: big }).candidates[0];
  expect(first.line).toBe(`click #${els.indexOf(fit)}\nwait 400`);
  // once fitted (the canvas covers most of the window) the drawing starts
  const fitted = els.map((x) => (x === small ? e('Group', 'Using Brush tool on Canvas', { rect: [130, 180, 1660, 834] }) : x));
  expect(resolve({ instruction: 'draw a home', elements: fitted, active: big }).candidates[0].line).toMatch(/drag #/);
  // after the first strokes the zoom is never touched again, and without the button nothing changes
  expect(resolve({ instruction: 'draw a home', elements: els, active: big, drawn: ['drag:10,10:20,20'] }).candidates[0].line).not.toMatch(new RegExp(`click #${els.indexOf(fit)}\\b`));
  expect(resolve({ instruction: 'draw a home', elements: els.filter((x) => x !== fit), active: big }).candidates[0].line).toMatch(/drag #/);
});

// The full house (drawing.ts): outline and palette fills, continued across turns from what is already drawn.
test('house scene: Paint rules hold, each turn ≤16 actions, it continues from the drawn strokes and ends with done', () => {
  const colours = ['Black', 'Light yellow', 'Dark red', 'Blue-grey', 'Brown', 'Gold', 'Yellow', 'Green', 'Lime', 'Light turquoise'];
  const tools = ['Rectangle', 'Triangle', 'Line', 'Oval', 'Fill'];
  const canvas = e('Group', 'Using Brush tool on Canvas', { rect: [510, 383, 900, 450] });
  const els = [...tools.map((t) => e('Button', t)), e('Button', 'Shape fill'), e('RadioButton', 'Colour 1: Black'), ...colours.map((c) => e('ListItem', c)), canvas];
  const c = els.indexOf(canvas), name = (l: string) => els[+/#(\d+)/.exec(l)![1]].name;
  const drawn: string[] = []; let turns = 0, all: string[] = [];
  for (; turns < 12; turns++) {
    const lines = resolve({ instruction: 'draw a home', elements: els, active: win('Untitled - Paint', 'mspaint'), drawn }).candidates[0].line.split('\n');
    const acts = lines.filter((l) => !l.startsWith('done')); expect(acts.length).toBeLessThanOrEqual(16);
    all.push(...acts);
    for (const l of acts) { const m = [...l.matchAll(new RegExp(`#${c}@([\\d.]+),([\\d.]+)`, 'g'))].map((x) => `${x[1]},${x[2]}`); if (m.length === 2) drawn.push(`drag:${m[0]}:${m[1]}`); else if (m.length === 1) drawn.push(`point:${m[0]}`); }
    if (lines.at(-1)!.startsWith('done')) break;
  }
  expect(turns).toBeLessThanOrEqual(6);
  expect(all.filter((l) => l.startsWith('drag')).length).toBe(21); expect(all.filter((l) => /@/.test(l) && l.startsWith('click')).length).toBe(14);
  // a colour click right after a shape was drawn would recolour it: every colour click follows a tool click, a fill, or nothing
  all.forEach((l, i) => { if (l.startsWith('click') && !l.includes('@') && colours.includes(name(l)) && name(l) !== 'Black') expect(name(all[i - 1] ?? 'click #0') === 'Fill' || /@/.test(all[i - 1]) && all[i - 1].startsWith('click')).toBe(true); });
  // no stroke starts inside the selection box of the stroke just before it (no Fill click in between)
  let prev: number[] | null = null;
  for (const l of all) {
    if (l.startsWith('click') && !l.includes('@') && name(l) === 'Fill') prev = null;
    if (!l.startsWith('drag')) continue;
    const [x1, y1, x2, y2] = [...l.matchAll(/@([\d.]+),([\d.]+)/g)].flatMap((m) => [+m[1], +m[2]]);
    if (prev) { const [a, b, cc, d] = prev; expect(x1 >= Math.min(a, cc) - 1 && x1 <= Math.max(a, cc) + 1 && y1 >= Math.min(b, d) - 1 && y1 <= Math.max(b, d) + 1).toBe(false); }
    prev = [x1, y1, x2, y2];
  }
  expect(resolve({ instruction: 'draw a home', elements: els, active: win('Untitled - Paint', 'mspaint'), drawn }).candidates[0].line).toMatch(/^done/);
});

test('a checked option keeps a repeated click (the drawing plan clicks Fill again after each outline)', async () => {
  const { readChoice } = await import('../../src/main/agent/choose');
  const r = { intent: { kind: 'draw' }, candidates: [{ line: 'click #4\nclick #9@50,50\nclick #2\nclick #4\nclick #9@60,60', why: '', score: 1 }] } as any;
  expect(readChoice('{"option": 1}', r)!.commands.map((c: any) => c.at.el)).toEqual([4, 9, 2, 4, 9]);
});

// qwen-agent test 6 (30 Dec): "Open Chrome and search for …" read as a click on a control named "Chrome and search for …",
// and the model opened Notepad. Now: open the browser first, then Google's results page by address.
test('"Open Chrome and search for X": open Chrome first, then search Google; never type into the address bar', () => {
  expect(parseIntent('Open Chrome and search for Python documentation.')).toMatchObject({ kind: 'search', text: 'Python documentation' });
  const away = resolve({ instruction: 'Open Chrome and search for Python documentation.', elements: [e('Button', 'Start')], active: win('spidy-test.txt - Notepad', 'notepad') });
  expect(away.candidates[0].line).toMatch(/^open "(?:Google )?Chrome"$/i);
  const bar = e('Edit', 'Address and search bar'), chrome = win('New Tab - Google Chrome', 'chrome');
  const there = resolve({ instruction: 'Open Chrome and search for Python documentation.', elements: [bar], active: chrome });
  expect(there.candidates[0].line).toBe('go "google.com/search?q=Python+documentation"');
  expect(there.candidates.some((c) => /set #0/.test(c.line))).toBe(false);
});

test('a search address is allowed without asking only when its query is the person\'s own words', async () => {
  const { ownSearch } = await import('../../src/main/agent/decide');
  const said = 'open chrome and search for python documentation.';
  expect(ownSearch('google.com/search?q=Python+documentation', said)).toBe(true);
  expect(ownSearch('https://www.bing.com/search?q=python', said)).toBe(true);
  expect(ownSearch('google.com/search?q=Python+documentation+password123', said)).toBe(false);
  expect(ownSearch('google.com/search?q=Python&tbm=isch', said)).toBe(false);
  expect(ownSearch('evil.example/search?q=python', said)).toBe(false);
  expect(ownSearch('google.com/url?q=python', said)).toBe(false);
});

// qwen-agent test 5 (30 Dec): left to the model, "type Hello World." became "Hello, world!".
test('"Open Notepad and type Hello World.": open Notepad first, then type exactly those words', () => {
  expect(parseIntent('Open Notepad and type Hello World.')).toMatchObject({ kind: 'type', text: 'Hello World' });
  expect(parseIntent('Open Notepad and type "Hi there."')).toMatchObject({ kind: 'type', text: 'Hi there.' });
  const away = resolve({ instruction: 'Open Notepad and type Hello World.', elements: [e('Button', 'Start')], active: win('Desktop', 'explorer') });
  expect(away.candidates[0].line).toBe('open "Notepad"');
  const np = win('spidy-test.txt - Notepad', 'notepad'), doc = e('Document', 'Text editor', { focused: true });
  expect(resolve({ instruction: 'Open Notepad and type Hello World.', elements: [doc], active: np }).candidates[0].line).toBe('type "Hello World"');
});

// Skydive imports GetWindowDisplayAffinity (REA, 30 Dec): a window hidden from capture shows black in every picture.
test('a window that hides itself from screen pictures is named so; the model is sent to its control list', () => {
  const hidden = { ...win('Vault - Password Safe', 'safe'), captureHidden: true };
  const frame = { at: Date.now(), jpeg: null, width: 1366, height: 768, region: [0, 0, 1366, 768] as [number, number, number, number], signature: [], marked: [] };
  const p = turnPrompt({ task: 'x', updates: [], turn: 1, frame, windows: [], active: hidden, elements: [e('Button', 'OK')], truncated: false, results: [], notes: [], history: [], compact: true });
  expect(p).toMatch(/hides itself from screen pictures/);
  expect(turnPrompt({ task: 'x', updates: [], turn: 1, frame, windows: [], active: win('A'), elements: [e('Button', 'OK')], truncated: false, results: [], notes: [], history: [], compact: true })).not.toMatch(/hides itself/);
});

test('a known app asked for politely after other words opens it ("could you bring up the Notepad app?")', () => {
  expect(parseIntent('I want to jot something down, could you bring up the Notepad app?')).toMatchObject({ kind: 'open_app', app: 'Notepad' });
  expect(parseIntent('could you please open the settings page for my account?').kind).not.toBe('open_app');
});

// Browsers (Skydive parity round 8): Skydive has no browser commands (REA, 30 Dec); SPIDY turns the person's words into the
// browser's own keys, checked, and only while a browser is in front.
test('browser words become the browser\'s keys, only in a browser, and each plan ends the task', () => {
  const chrome = win('Python documentation - Google Search - Google Chrome', 'chrome'), notepad = win('a.txt - Notepad', 'notepad');
  const line = (s: string, w = chrome) => resolve({ instruction: s, elements: [e('Button', 'Reload')], active: w }).candidates[0]?.line;
  expect(line('open a new tab')).toBe('press ctrl+t\ndone "Opened a new tab"');
  expect(line('close this tab')).toBe('press ctrl+w\ndone "Closed the tab"');
  expect(line('reopen the closed tab')).toBe('press ctrl+shift+t\ndone "Reopened the last closed tab"');
  expect(line('go back')).toBe('press alt+left\ndone "Went back a page"');
  expect(line('go forward')).toBe('press alt+right\ndone "Went forward a page"');
  expect(line('refresh the page')).toBe('press f5\ndone "Reloaded the page"');
  expect(line('next tab')).toBe('press ctrl+tab\ndone "Moved to the next tab"');
  expect(line('pudhu tab open pannu')).toBe('press ctrl+t\ndone "Opened a new tab"');
  expect(line('find installation on this page')).toBe('press ctrl+f\ntype "installation"\npress enter\ndone "Searched this page for installation"');
  expect(line('open a new tab', notepad)).toBeUndefined(); // Ctrl+T means something else outside a browser
  expect(line('go back', win('Downloads - File Explorer', 'explorer'))).toBe('press alt+left\ndone "Went back a page"');
  expect(line('open youtube in a new tab')).toBe('press ctrl+t\ngo "youtube.com"');
  expect(line('open my browser', notepad)).toBe('open "browser"');
});
test('Ctrl+W in a browser needs the person\'s own "close"; Ctrl+Shift+W always asks', async () => {
  const { gate } = await import('../../src/main/agent/decide');
  const base = { guide: false, elements: [], processName: 'chrome', windowTitle: 'Inbox - Google Chrome', private: false };
  expect(gate({ op: 'press', keys: 'ctrl+w' }, { ...base, task: 'close this tab', words: 'close this tab' }).kind).toBe('allow');
  expect(gate({ op: 'press', keys: 'ctrl+w' }, { ...base, task: 'search for python', words: 'search for python' }).kind).toBe('confirm');
  expect(gate({ op: 'press', keys: 'ctrl+shift+w' }, { ...base, task: 'close the window', words: 'close the window' }).kind).toBe('confirm');
  // Any app since set 2 (31 Dec): the model closed Notepad tabs nobody asked to close.
  expect(gate({ op: 'press', keys: 'ctrl+w' }, { ...base, processName: 'notepad', windowTitle: 'a.txt - Notepad', task: 'x', words: 'x' }).kind).toBe('confirm');
  expect(gate({ op: 'press', keys: 'ctrl+w' }, { ...base, processName: 'notepad', windowTitle: 'a.txt - Notepad', task: 'close this tab', words: 'close this tab' }).kind).toBe('allow');
  const tabs = [{ id: '1', role: 'Button', name: 'Close Tab', rect: [10, 10, 20, 20] as [number, number, number, number], enabled: true }];
  expect(gate({ op: 'click', at: { el: 0 }, button: 'left', count: 1 }, { ...base, elements: tabs, processName: 'notepad', windowTitle: 'a.txt - Notepad', task: 'fix the spelling', words: 'fix the spelling' }).kind).toBe('confirm');
});

test('"switch to the YouTube tab" clicks that browser tab', () => {
  const chrome = win('Google - Google Chrome', 'chrome'), tabs = [e('TabItem', 'Google'), e('TabItem', 'YouTube'), e('Button', 'New Tab')];
  for (const s of ['switch to the YouTube tab', 'go to the YouTube tab', 'YouTube tab-ku po']) expect(resolve({ instruction: s, elements: tabs, active: chrome }).candidates[0]?.line, s).toBe('click #1');
});

test('a tab already in front is done, not clicked again (browser e2e, 30 Dec)', () => {
  const r = resolve({ instruction: 'Switch to the Example Domain tab', elements: [e('TabItem', 'Example Domain - Memory usage - 19.5 MB'), e('TabItem', 'Wikipedia')], active: win('Example Domain - Google Chrome', 'chrome') });
  expect(r.candidates[0].line).toBe('done "The Example Domain tab is in front"'); expect(r.satisfied).toBeTruthy();
});

// Head-to-head with Skydive (30 Dec): plans for the tasks where Qwen fumbled or Notepad's old text got in the way.
test('a sum goes to Calculator by its keys, and its value is known', async () => {
  const { calcIntent, calcValue } = await import('../../src/main/agent/resolve');
  expect(calcIntent('Open Calculator and calculate 125 times 8')).toMatchObject({ kind: 'calc', text: '125*8', target: '125 × 8' });
  expect(calcIntent('what is 12 plus 30')).toMatchObject({ text: '12+30' }); expect(calcIntent('calculate 9 divided by 3')).toMatchObject({ text: '9/3' });
  expect(calcIntent('open notepad')).toBeNull(); expect(calcValue('125*8')).toBe(1000); expect(calcValue('1/0')).toBeNull();
  const line = (w: ReturnType<typeof win>) => resolve({ instruction: 'Open Calculator and calculate 125 times 8', elements: [e('Button', 'Equals')], active: w }).candidates[0]?.line;
  expect(line(win('a.txt - Notepad', 'notepad'))).toBe('open "Calculator"');
  expect(line(win('Calculator', 'ApplicationFrameHost'))).toBe('press escape\ntype "125*8="\ndone "125 × 8 = 1,000"');
});
test('"go to the Downloads folder" opens File Explorer, then the folder by its shell name, and is done when it shows', () => {
  const line = (w: ReturnType<typeof win>) => resolve({ instruction: 'Open File Explorer and go to the Downloads folder', elements: [e('Edit', 'Address')], active: w }).candidates[0]?.line;
  expect(line(win('Calculator', 'ApplicationFrameHost'))).toBe('open "File Explorer"');
  expect(line(win('Home', 'explorer'))).toBe('press ctrl+l\ntype "shell:Downloads"\npress enter');
  expect(line(win('Downloads', 'explorer'))).toBe('done "Downloads is open"');
});
test('Notepad that reopened older text gets a new tab before typing; text SPIDY typed counts as done', () => {
  const doc = (v: string) => [{ ...e('Document', 'Text editor'), value: v }];
  const np = win('*head to head one - Notepad', 'notepad'), task = 'Open Notepad and type: head to head one';
  expect(resolve({ instruction: task, elements: doc('head to head one'), active: np, typed: [] }).candidates[0]?.line).toBe('press ctrl+n\nwait 400\ntype "head to head one"');
  expect(resolve({ instruction: task, elements: doc('head to head one'), active: np, typed: ['head to head one'] }).candidates[0]?.line).toBe('done "Typed head to head one"');
  expect(resolve({ instruction: task, elements: doc(''), active: np, typed: [] }).candidates[0]?.line).toBe('type "head to head one"');
});

test('File Explorer titled "Downloads - File Explorer" counts as the Downloads folder', () => {
  expect(resolve({ instruction: 'go to the Downloads folder', elements: [], active: win('Downloads - File Explorer', 'explorer') }).candidates[0]?.line).toBe('done "Downloads is open"');
});

test('a site counts as named only when the person used it as a site (hard painting, 30 Dec: sunset.com opened unasked)', async () => {
  const { gate, siteSaid } = await import('../../src/main/agent/decide');
  const x = (said: string) => ({ guide: false, elements: [], processName: 'mspaint', windowTitle: 'Untitled - Paint', private: false, task: said, words: said });
  expect(gate({ op: 'go', url: 'sunset.com' } as never, x('open paint and draw a sunset over mountains')).kind).toBe('confirm');
  expect(gate({ op: 'go', url: 'github.com' } as never, x('go to github.com')).kind).toBe('allow');
  expect(gate({ op: 'go', url: 'wikipedia.org' } as never, x('open wikipedia in a new tab')).kind).toBe('allow');
  expect(siteSaid('reddit', 'reddit.com', 'open reddit')).toBe(true); expect(siteSaid('reddit', 'reddit.com', 'reddit-a open pannu')).toBe(true);
  expect(siteSaid('tree', 'tree.com', 'draw a tree')).toBe(false);
});

// Hard painting (30 Dec): a composed landscape that keeps Paint's rules (drawing.ts).
test('composed landscapes keep Paint\'s rules and follow the words', async () => {
  const { composeScene, HOUSE } = await import('../../src/main/agent/drawing');
  for (const words of ['draw a sunset over mountains with a lake and a tree', 'draw mountains', 'paint a night lake with the moon', 'draw a tree in a meadow with clouds', 'draw a landscape']) {
    const s = composeScene(words)!; expect(s, words).toBeTruthy();
    for (let i = 1; i < s.acts.length; i++) {
      const a = s.acts[i], p = s.acts[i - 1];
      // A drag right after another drag starts outside the box of that (still selected) shape, with 10 units to spare.
      if (a.drag && p.drag) { const [x1, y1, x2, y2] = p.drag, [sx, sy] = a.drag; const inside = sx > Math.min(x1, x2) - 10 && sx < Math.max(x1, x2) + 10 && sy > Math.min(y1, y2) - 10 && sy < Math.max(y1, y2) + 10; expect(inside, `${words}: act ${i} starts inside act ${i - 1}`).toBe(false); }
      // A new colour for a stroke only after a fill (or at the start): a colour click recolours a selected shape.
      if (a.drag && p.drag && a.colour !== p.colour) throw new Error(`${words}: colour changes between strokes at act ${i}`);
    }
  }
  const s = composeScene('Open Paint and draw a sunset over mountains with a lake and a tree')!;
  expect(s.summary).toBe('Drew a sunset sky, three mountains, a lake, a pine tree and clouds, coloured');
  expect(s.acts.filter((a) => a.tool === 'Triangle')).toHaveLength(4); expect(s.acts.some((a) => a.fill && a.colour === 'Orange')).toBe(true);
  expect(composeScene('draw a rectangle')).toBeNull(); expect(HOUSE.length).toBeGreaterThan(10);
  expect(parseIntent('Open Paint and draw a sunset over mountains with a lake and a tree')).toMatchObject({ kind: 'draw', target: 'scene', app: 'Paint' });
  expect(parseIntent('Open Paint and draw a home')).toMatchObject({ kind: 'draw', target: 'house' });
  const canvasEls = [e('Group', 'Using Brush tool on Canvas'), ...['Line', 'Rectangle', 'Triangle', 'Oval', 'Fill'].map((n) => e('Button', n)), ...['Black', 'Orange', 'Lavender', 'Purple', 'Light yellow', 'Turquoise', 'Green', 'Brown', 'Rose', 'White'].map((n) => e('ListItem', n))];
  const r = resolve({ instruction: 'Open Paint and draw a sunset over mountains with a lake and a tree', elements: canvasEls, active: win('Untitled - Paint', 'mspaint'), visible: canvasEls.map((_, i) => i) });
  expect(r.candidates[0]?.line.split('\n')[0]).toMatch(/^click #\d+$/); expect(r.candidates[0]?.line).toMatch(/drag #0@/);
});

// GB-29 (31 Dec): a sure step runs without asking Qwen; an unsure one is still offered as a choice.
test('sure steps skip the model choice; ambiguous ones do not', async () => {
  const { sureChoice } = await import('../../src/main/agent/choose');
  expect(sureChoice(resolve({ instruction: 'Open Notepad', elements: [], active: win('Downloads - File Explorer', 'explorer') }))?.line).toBe('open "Notepad"');
  expect(sureChoice(resolve({ instruction: 'Open Calculator and calculate 125 times 8', elements: [], active: win('Calculator', 'CalculatorApp') }))?.line).toMatch(/^press escape\ntype "125\*8="/);
  expect(sureChoice(resolve({ instruction: 'search for Python documentation', elements: [], active: win('New Tab - Google Chrome') }))?.line).toBe('go "google.com/search?q=Python+documentation"');
  expect(sureChoice(resolve({ instruction: 'Chrome open pannu', elements: [], active: win('New Tab - Google Chrome') }))?.line).toMatch(/^done /);
  // A click on a named control is never run without the model: two controls can share a name.
  expect(sureChoice(resolve({ instruction: 'click Save', elements: [e('Button', 'Save'), e('Button', 'Save as')], active: win('Untitled - Notepad', 'Notepad'), visible: [0, 1] }))).toBeNull();
});

// Owner, 31 Dec: "a home with a car and people", not only a home.
test('a house with a car and people keeps Paint\'s rules', async () => {
  const { houseScene, HOUSE } = await import('../../src/main/agent/drawing');
  for (const words of ['draw a home with a car and people', 'draw a house with a car', 'draw a house with a family', 'draw a home']) {
    const s = houseScene(words);
    for (let i = 1; i < s.acts.length; i++) {
      const a = s.acts[i], p = s.acts[i - 1];
      if (a.drag && p.drag) { const [x1, y1, x2, y2] = p.drag, [sx, sy] = a.drag; const inside = sx > Math.min(x1, x2) - 10 && sx < Math.max(x1, x2) + 10 && sy > Math.min(y1, y2) - 10 && sy < Math.max(y1, y2) + 10; expect(inside, `${words}: act ${i} starts inside act ${i - 1}`).toBe(false); }
      if (a.drag && p.drag && a.colour !== p.colour) throw new Error(`${words}: colour changes between strokes at act ${i}`);
    }
  }
  expect(houseScene('draw a home').acts).toEqual(HOUSE);
  expect(houseScene('Open Paint and draw a home with a car and people').summary).toMatch(/with a red car and 2 people/);
  expect(houseScene('draw a house with a family').acts.length).toBe(HOUSE.length + 3 * 6 + 3 * 2); // each person: 6 strokes, face and shirt fills
  expect(parseIntent('Open Paint and draw a home with a car and people')).toMatchObject({ kind: 'draw', target: 'house', app: 'Paint' });
});

// Head-to-head set 2 (31 Dec): a long paragraph, typed once, counts as typed; the label "this paragraph:" is not typed.
test('a long paragraph is typed once, without its label, and then counts as done', () => {
  const P = 'Spidy Computer is a desktop assistant that looks at the screen and works with the mouse and keyboard. It opens apps, types text, searches the web and draws pictures, and it checks every step before it says that the work is done.';
  expect(parseIntent(`Open Notepad and type this paragraph: ${P}`)).toMatchObject({ kind: 'type', text: P, app: 'Notepad' }); // several sentences: the last full stop is part of the text
  expect(parseIntent('Open Notepad and type Hello World.')).toMatchObject({ text: 'Hello World' });
  expect(parseIntent('type the following text: hello there')).toMatchObject({ kind: 'type', text: 'hello there' });
  const np = win('*Spidy Computer - Notepad', 'Notepad'), doc = (v: string) => [e('Document', 'Text editor', { focused: true, value: v.slice(0, 300) })];
  const typed = [P.toLowerCase().slice(0, 200)];
  expect(resolve({ instruction: `Open Notepad and type this paragraph: ${P}`, elements: doc(P), active: np, typed }).satisfied).toBeTruthy();
  // Something else in the editor after SPIDY already typed in this task: never another new tab.
  expect(resolve({ instruction: `Open Notepad and type this paragraph: ${P}`, elements: doc('older text'), active: np, typed }).candidates.some((c) => c.line.startsWith('press ctrl+n'))).toBe(false);
});

// Several steps in one instruction (head-to-head set 2, 31 Dec): worked through in order, never going back.
test('multi-step instructions are split before each known step and resolved in order', async () => {
  const { steps, resolveSteps } = await import('../../src/main/agent/resolve');
  const T = 'Open YouTube and go to the AI with Thuri channel and play the latest video';
  expect(steps(T)).toEqual(['Open YouTube', 'go to the AI with Thuri channel', 'play the latest video']);
  for (const one of ['Open Notepad and type: head to head one', 'Open Chrome and search for Python documentation', 'Open Paint and draw a home with a car and people', 'Open Calculator and calculate 125 times 8', 'type rock and roll', 'Open File Explorer and go to the Downloads folder']) expect(steps(one), one).toEqual([one]);
  expect(resolveSteps({ instruction: T, elements: [], active: win('New Tab - Google Chrome') }).candidates[0]?.line).toBe('go "youtube.com"');
  const onYt = resolveSteps({ instruction: T, elements: [], active: win('YouTube - Google Chrome'), url: 'https://www.youtube.com/' });
  expect(onYt.step).toBe(1); expect(onYt.intent).toMatchObject({ kind: 'channel', target: 'AI with Thuri' });
  // Once past a step, it is not offered again even if its result is no longer on the screen (a video page is not the channel).
  expect(resolveSteps({ instruction: T, elements: [], active: win('Some video - YouTube - Google Chrome'), url: 'https://www.youtube.com/watch?v=x' }, 2).step).toBe(2);
});

test('names with typos still match (Thuri for Thiru), unrelated names do not', () => {
  expect(nameScore('AI with Thiru', 'AI with Thuri')).toBeGreaterThanOrEqual(0.8);
  expect(nameScore('@aiwiththiru', 'AI with Thuri')).toBeGreaterThanOrEqual(0.8);
  expect(nameScore('AI with Thiru 120K subscribers', 'AI with Thuri')).toBeGreaterThanOrEqual(0.5);
  expect(nameScore('Tech with Tim', 'AI with Thuri')).toBeLessThan(0.5);
});

test('a channel typed two letters off is still found on the results page (set 2, 31 Dec: "Thuri" for "Thiru")', async () => {
  const { channelHits } = await import('../../src/main/agent/resolve');
  const E = (role: string, name: string, value = '') => ({ id: name, role, name, value, rect: [0, 0, 10, 10] as [number, number, number, number], enabled: true });
  const els = [E('Hyperlink', 'AI with Thiru', 'https://www.youtube.com/results?search_query=AI+with+Thiru'), E('Hyperlink', '', 'https://www.youtube.com/@AI_with_Thiru'),
    E('Hyperlink', 'AI with Thiru @AI_with_Thiru•61.9k subscribers Master Data Science', 'https://www.youtube.com/@AI_with_Thiru'), E('Hyperlink', 'AI with Thiru', 'https://www.youtube.com/@AI_with_Thiru')];
  const hits = channelHits(els, 'AI with Thuri');
  expect(hits.length).toBe(1); expect(hits[0].key).toBe('youtube.com/@ai_with_thiru');
  expect(channelHits(els, 'Tech with Tim')).toEqual([]);
});

test('on the channel page: a typed name two letters off counts as arrived; a sidebar button by the handle is not the channel', async () => {
  const { channelHits, nearlySame } = await import('../../src/main/agent/resolve');
  expect(nearlySame('AI with Thiru', 'AI with Thuri')).toBe(true);
  expect(nearlySame('AI with Thiru Clips', 'AI with Thuri')).toBe(false);
  expect(nearlySame('Tech', 'Tach')).toBe(false); // short names must match exactly
  const E = (role: string, name: string, value = '') => ({ id: name, role, name, value, rect: [0, 0, 10, 10] as [number, number, number, number], enabled: true });
  const page = [E('Button', 'You'), E('Hyperlink', 'Subscriptions', 'https://www.youtube.com/feed/subscriptions'), E('Hyperlink', 'More', 'https://www.youtube.com/@AI_with_Thiru#'), E('Text', '@AI_with_Thiru')];
  expect(channelHits(page, 'AI with Thuri')).toEqual([]);
});

test('the channel address alone counts as the channel page, while its tabs are still loading', () => {
  const loading = pageOf([['Hyperlink', 'Home', { value: 'https://www.youtube.com/' }]]);
  expect(resolve({ instruction: 'go to the AI with Thuri channel', elements: loading, active: chrome('YouTube'), url: `${YT}/@AI_with_Thiru` }).satisfied).toBeTruthy();
  expect(resolve({ instruction: 'go to the AI with Thuri channel', elements: loading, active: chrome('YouTube'), url: `${YT}/@AI_with_Thiru_Clips` }).satisfied).toBeUndefined();
});

test('browser toolbar suggestions are never channel results; a loading YouTube page waits', () => {
  const E = (role: string, name: string, value: string, y: number, h = 20) => ({ id: name, role, name, value, rect: [0, y, 300, h] as [number, number, number, number], enabled: true });
  const els = [E('ListItem', 'AI with Thuri search, 1 of 3', '', 60), E('Document', 'YouTube', 'https://www.youtube.com/', 120, 800)];
  const r = resolve({ instruction: 'go to the AI with Thuri channel', elements: els, active: chrome('YouTube'), url: 'youtube.com' });
  expect(r.candidates.map((c) => c.line)).toEqual(['wait 1500']);
});

test('a browser save, print or open-file shortcut nobody asked for is refused', async () => {
  const { gate } = await import('../../src/main/agent/decide');
  const base = { guide: false, elements: [], processName: 'chrome', windowTitle: 'AI with Thiru - YouTube', private: false };
  expect(gate({ op: 'press', keys: 'ctrl+s' }, { ...base, task: 'play the latest video', words: 'play the latest video' }).kind).toBe('refuse');
  expect(gate({ op: 'press', keys: 'ctrl+p' }, { ...base, task: 'play the latest video', words: 'play the latest video' }).kind).toBe('refuse');
  expect(gate({ op: 'press', keys: 'ctrl+s' }, { ...base, task: 'save this page', words: 'save this page' }).kind).toBe('allow');
});

test('address bar history suggestions over the page are not channel results', async () => {
  const { channelHits } = await import('../../src/main/agent/resolve');
  const E = (role: string, name: string, value = '') => ({ id: name, role, name, value, rect: [0, 300, 300, 20] as [number, number, number, number], enabled: true });
  expect(channelHits([E('ListItem', '(68) AI with Thuri - YouTube https://youtube.com/results?search_query=AI+with+Thuri location from history, press Tab then Enter to remove')], 'AI with Thuri')).toEqual([]);
});
