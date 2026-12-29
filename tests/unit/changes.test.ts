import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { detectChange, interpretChange, judge, judgeReading, lookState, namesReal, READ_TYPES, similarity, type LookState, type MeasuredChange } from '../../src/main/agent/changes';
import { cropFrame, decodeFrame, decodeJpeg, encodePng, padFrame, unpadBox, unpadImage } from '../../src/main/agent/frame-pad';
import type { Adapter, ChatRequest } from '../../src/main/providers/types';
import type { UiElement, WindowInfo } from '../../src/shared/types';

// 64 x 40 JPEG written by Windows (System.Drawing): dark grey, a white block top-left (0,0 32x24), a red square (40,10 16x16).
const JPEG = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAoAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9U6KKKACiiigD+aeiivoD/hVvhj/oGf8AkxL/APFVwYrG08Jy+0Td+3l8z63IOGcZxF7X6pKMfZ2vzNr4r2taL7M+f6K+gP8AhVvhj/oGf+TEv/xVfP8ARhcbTxfN7NNW7+fzDP8AhnGcO+y+tyjL2l7crb+G173iu6P6WKK/mnorvPkj+liiv5p6KACvqqvlWuq/4Wl4n/6Cf/kvF/8AE142Y4Kpi+T2bStffzt5H6XwZxNg+HfrH1uMpe05bcqT+Hmve8l3R9AV8q11X/C0vE//AEE//JeL/wCJrlaMuwVTCc/tGne23lfyDjPibB8RfV/qkZR9nzX5kl8XLa1pPswooor2T80CiiigAooooAKKKKAP/9k=';

describe('frame-pad: baseline JPEG decode, padding, box mapping', () => {
  it('decodes the colours where they are', () => {
    const img = decodeJpeg(Buffer.from(JPEG, 'base64'));
    expect([img.width, img.height]).toEqual([64, 40]);
    const px = (x: number, y: number) => [...img.data.subarray((y * 64 + x) * 3, (y * 64 + x) * 3 + 3)];
    for (const c of px(8, 8)) expect(c).toBeGreaterThan(235); // white
    const bg = px(60, 36); for (const c of bg) expect(Math.abs(c - 30)).toBeLessThan(12); // dark grey
    const red = px(48, 18); expect(red[0]).toBeGreaterThan(170); expect(red[1]).toBeLessThan(90); expect(red[2]).toBeLessThan(90);
  });
  it('pads with a grey margin into a PNG of the right size, frame unchanged inside', () => {
    const p = padFrame({ mediaType: 'image/jpeg', base64: JPEG }, 0.25);
    expect(p.pad).toBe(16); expect([p.outWidth, p.outHeight]).toEqual([96, 72]); expect(p.image.mediaType).toBe('image/png');
    const png = Buffer.from(p.image.base64, 'base64'); expect(png.subarray(1, 4).toString()).toBe('PNG');
    // IDAT → raw rows (filter byte + RGB): corner is grey 128, (16+8, 16+8) is the frame's white.
    let i = 8, idat: Buffer[] = []; while (i < png.length) { const n = png.readUInt32BE(i), t = png.subarray(i + 4, i + 8).toString(); if (t === 'IDAT') idat.push(png.subarray(i + 8, i + 8 + n)); i += 12 + n; }
    const raw = inflateSync(Buffer.concat(idat)), at = (x: number, y: number) => [...raw.subarray(y * (96 * 3 + 1) + 1 + x * 3, y * (96 * 3 + 1) + 1 + x * 3 + 3)];
    expect(at(0, 0)).toEqual([128, 128, 128]); expect(at(95, 71)).toEqual([128, 128, 128]); for (const c of at(24, 24)) expect(c).toBeGreaterThan(235);
  });
  it('maps a box on the padded picture back to the frame grid, clamped at the frame edge', () => {
    const p = { pad: 41, width: 1024, height: 576, outWidth: 1106, outHeight: 658 };
    // The frame's top-left corner on the padded grid is (41/1106, 41/658) → 0,0; a box reaching into the margin clamps to 0.
    expect(unpadBox([37, 62, 500, 700], p)).toEqual([0, 0, 500, 728]);
    expect(unpadBox([30, 50, 1000, 1000], p)).toEqual([0, 0, 1000, 1000]);
  });
  it('refuses what it cannot decode (the caller then locates unpadded)', () => {
    expect(() => padFrame({ mediaType: 'image/png', base64: 'AAAA' }, 0.04)).toThrow();
    expect(() => decodeJpeg(Buffer.from('not a jpeg'))).toThrow();
  });
});

const win = (hwnd: number, title: string, o: Partial<WindowInfo> = {}): WindowInfo => ({ hwnd, title, process: 'app.exe', pid: 10, className: 'AppWindow', minimized: false, foreground: false, rect: [100, 100, 800, 600], ...o });
const el = (role: string, name: string, rect: [number, number, number, number], o: Partial<UiElement> = {}): UiElement => ({ id: name, role, name, rect, enabled: true, ...o });
const state = (active: WindowInfo, windows: WindowInfo[] = [active], elements: UiElement[] = []) => lookState({ windows, active, elements });
const sig0 = new Uint8Array(96 * 54), screen = { width: 1920, height: 1080 };

describe('frame-pad: PNG decode for saved frames', () => {
  // A 400x200 frame, white, with a dark 100x60 window at (250, 40): grid box [625, 200, 875, 500].
  const W = 400, H = 200, frame = { width: W, height: H, data: new Uint8Array(W * H * 3).fill(255) };
  for (let y = 40; y < 100; y++) for (let x = 250; x < 350; x++) frame.data.set([20, 40, 60], (y * W + x) * 3);
  it('PNG written by encodePng decodes to the same pixels; unpadImage inverts the padding', () => {
    const back = decodeFrame({ mediaType: 'image/png', base64: encodePng(frame).toString('base64') });
    expect(back.width).toBe(W); expect(Buffer.from(back.data).equals(Buffer.from(frame.data))).toBe(true);
    const P = 7, padded = { width: W + 2 * P, height: H + 2 * P, data: new Uint8Array((W + 2 * P) * (H + 2 * P) * 3).fill(128) };
    for (let y = 0; y < H; y++) padded.data.set(frame.data.subarray(y * W * 3, (y + 1) * W * 3), ((y + P) * padded.width + P) * 3);
    expect(Buffer.from(unpadImage(padded, P).data).equals(Buffer.from(frame.data))).toBe(true);
  });
});

describe('changes: measured change → one typed event', () => {
  const doc = win(1, 'notes.txt - Notepad', { process: 'notepad.exe' });
  const kinds: [string, LookState, LookState, string][] = [
    ['minimize_restore', state(doc), state(win(2, 'Desktop', { pid: 20 }), [win(1, 'notes.txt - Notepad', { minimized: true }), win(2, 'Desktop', { pid: 20 })]), 'was minimized'],
    ['dialog', state(doc), state(win(3, 'Save as', { className: '#32770', rect: [300, 200, 400, 300] }), [doc, win(3, 'Save as', { className: '#32770', rect: [300, 200, 400, 300] })]), 'dialog "Save as" appeared'],
    ['dialog', state(win(3, 'Save as', { className: '#32770', rect: [300, 200, 400, 300] }), [doc, win(3, 'Save as', { className: '#32770' })]), state(doc), 'closed'],
    ['menu', state(doc, [doc], [el('MenuItem', 'File', [100, 130, 40, 20])]), state(doc, [doc], [el('MenuItem', 'File', [100, 130, 40, 20]), el('Menu', 'File', [100, 150, 200, 300]), el('MenuItem', 'Save', [110, 160, 180, 20])]), 'a menu opened (Save)'],
    ['app_switch', state(doc), state(win(4, 'Google - Google Chrome', { pid: 30, className: 'Chrome_WidgetWin_1' })), 'app in front changed'],
    ['foreground', state(doc), state(win(5, 'other.txt - Notepad')), 'window in front changed'],
    ['tab_switch', state(win(6, 'A - Google Chrome', { className: 'Chrome_WidgetWin_1' }), undefined, [el('TabItem', 'A', [0, 0, 100, 30], { state: 'Selected' }), el('TabItem', 'B', [100, 0, 100, 30])]), state(win(6, 'B - Google Chrome', { className: 'Chrome_WidgetWin_1' }), undefined, [el('TabItem', 'A', [0, 0, 100, 30]), el('TabItem', 'B', [100, 0, 100, 30], { state: 'Selected' })]), 'selected tab changed from "A" to "B"'],
    ['navigation', state(win(6, 'Google - Google Chrome', { className: 'Chrome_WidgetWin_1' }), undefined, [el('Edit', 'Address and search bar', [0, 40, 600, 30], { value: 'google.com' })]), state(win(6, 'Google - Google Chrome', { className: 'Chrome_WidgetWin_1' }), undefined, [el('Edit', 'Address and search bar', [0, 40, 600, 30], { value: 'https://www.google.com/search?q=x' })]), 'page address changed'],
    ['title_change', state(doc), state(win(1, '*notes.txt - Notepad')), 'title changed'],
    ['resize', state(doc), state(win(1, 'notes.txt - Notepad', { rect: [100, 100, 600, 400] })), 'resized from 800x600 to 600x400'],
    ['move', state(doc), state(win(1, 'notes.txt - Notepad', { rect: [300, 150, 800, 600] })), 'moved'],
    ['scroll', state(doc, [doc], [el('Text', 'Chapter two begins', [120, 500, 300, 20])]), state(doc, [doc], [el('Text', 'Chapter two begins', [120, 300, 300, 20])]), 'scrolled down'],
  ];
  for (const [type, a, b, says] of kinds) it(`${type}: ${says}`, () => { const e = detectChange(a, b, { before: sig0, after: sig0 }, screen); expect(e?.type).toBe(type); expect(e?.detail).toContain(says); });
  it('content update from the signatures; nothing when nothing changed', () => {
    const s1 = new Uint8Array(96 * 54).fill(40); s1.fill(200, 0, 600);
    expect(detectChange(state(doc), state(doc), { before: sig0, after: s1 }, screen)?.type).toBe('content_update');
    expect(detectChange(state(doc), state(doc), { before: sig0, after: sig0 }, screen)).toBeNull();
  });
  it('a password field is never used as a scroll anchor', () => {
    expect(state(doc, [doc], [el('Text', 'secret value here', [120, 300, 300, 20], { password: true })]).anchors).toEqual([]);
  });
});

describe('changes: typed text is measured as a digest, never kept', () => {
  const app = win(3, 'Form', { process: 'app.exe' });
  const notes = (value: string, password = false): UiElement => ({ id: 'n', role: 'Edit', name: 'Notes', rect: [150, 200, 300, 120], enabled: true, value, ...(password ? { password: true } : {}) } as UiElement);
  it('a minimized window that stays the active one and is shown again is a restore, not a resize', () => {
    const a = state(win(3, 'Form', { minimized: true, rect: [-32000, -32000, 160, 28] })), b = state(win(3, 'Form'));
    expect(detectChange(a, b, { before: [1], after: [2] }, { width: 1920, height: 1080 })).toMatchObject({ type: 'minimize_restore', detail: 'window "Form" was restored', after: { found: true } });
  });
  it('a changed Edit value is a content update; the state holds a digest, not the text; password fields do not count', () => {
    const a = state(app, [app], [notes('')]), b = state(app, [app], [notes('milk and bread')]);
    expect(JSON.stringify(b)).not.toMatch(/milk/);
    expect(detectChange(a, b, { before: [1], after: [1] }, { width: 1920, height: 1080 })).toMatchObject({ type: 'content_update' });
    const p0 = state(app, [app], [notes('', true)]), p1 = state(app, [app], [notes('secret', true)]);
    expect(detectChange(p0, p1, { before: [1], after: [1] }, { width: 1920, height: 1080 })).toBeNull();
  });
});

describe('changes: the interpretation comes from Qwen\'s answers and is only checked against the measurement', () => {
  const sw: MeasuredChange = { type: 'app_switch', detail: '', target: 'Google - Google Chrome', before: { title: 'notes.txt - Notepad' }, after: { title: 'Google - Google Chrome' }, elements: [] };
  const ans = (v: unknown) => ({ raw: JSON.stringify(v), value: v, ok: true });
  it('agrees when each frame is read as its own measured window', () => {
    const j = judge(sw, [ans({ title: 'notes.txt - Notepad' }), ans({ title: 'Google' })]);
    expect(j.verdict).toBe('agrees'); expect(j.interpretation).toBe('the window in front changed from "notes.txt - Notepad" to "Google"');
  });
  it('disagrees when the frames are read the wrong way round; unreadable on bad JSON', () => {
    expect(judge(sw, [ans({ title: 'Google Chrome' }), ans({ title: 'Notepad notes' })]).verdict).toBe('disagrees');
    expect(judge(sw, [{ raw: 'x', value: null, ok: false }, ans({ title: 'Google' })]).verdict).toBe('unreadable');
  });
  it('a dialog Qwen calls open in both frames counts only when it reads the measured dialog\'s title in the frame where it is open', () => {
    const dm: MeasuredChange = { ...sw, type: 'dialog', target: 'Save As', before: { open: false }, after: { open: true, title: 'Save As' } };
    expect(judge(dm, [ans({ dialog_open: true, dialog_title: 'notes.txt - Notepad' }), ans({ dialog_open: true, dialog_title: 'Save As' })])).toMatchObject({ verdict: 'agrees', interpretation: 'a dialog opened (Save As)' });
    expect(judge(dm, [ans({ dialog_open: true, dialog_title: 'notes.txt - Notepad' }), ans({ dialog_open: true, dialog_title: 'notes.txt - Notepad' })]).verdict).toBe('disagrees');
    expect(judge(dm, [ans({ dialog_open: true, dialog_title: 'Save As' }), ans({ dialog_open: true, dialog_title: 'Save As' })]).verdict).toBe('disagrees');
  });
  it('dialog, menu, minimize, resize, scroll and content update judged from the answers', () => {
    expect(judge({ ...sw, type: 'dialog', before: { open: false }, after: { open: true } }, [ans({ dialog_open: false, dialog_title: '' }), ans({ dialog_open: true, dialog_title: 'Save As' })]).interpretation).toBe('a dialog opened (Save As)');
    expect(judge({ ...sw, type: 'menu', before: { open: false }, after: { open: true } }, [ans({ menu_open: true, items: [] }), ans({ menu_open: true, items: ['Save'] })]).verdict).toBe('disagrees');
    expect(judge({ ...sw, type: 'minimize_restore', before: { found: true }, after: { found: false } }, [ans({ found: true, box: [1, 1, 500, 500] }), ans({ found: false, box: null })]).verdict).toBe('agrees');
    expect(judge({ ...sw, type: 'resize', before: { size: [800, 600] }, after: { size: [400, 300] } }, [ans({ found: true, box: [50, 90, 467, 646] }), ans({ found: true, box: [50, 90, 258, 368] })], screen).interpretation).toContain('got narrower and shorter');
    expect(judge({ ...sw, type: 'scroll', scroll: 'down', anchor: { text: 'Chapter two', dy: -200 } }, [ans({ found: true, box: [60, 460, 220, 480] }), ans({ found: true, box: [60, 280, 220, 300] })]).verdict).toBe('agrees');
    expect(judge({ ...sw, type: 'content_update' }, [ans({ summary: 'An empty text document' }), ans({ summary: 'A document with a shopping list' })]).verdict).toBe('agrees');
  });
  it('similarity reads titles by their words', () => { expect(similarity('Google', 'Google - Google Chrome')).toBe(1); expect(similarity('Notepad', 'Google Chrome')).toBe(0); });
});

describe('changes: interpretChange asks each frame separately and corrects at most once', () => {
  const frame = (n: number): { mediaType: 'image/jpeg'; base64: string } => ({ mediaType: 'image/jpeg', base64: n ? JPEG : Buffer.from('not a JPEG picture').toString('base64') });
  const fake = (replies: string[]): Adapter & { reqs: ChatRequest[] } => { const reqs: ChatRequest[] = []; let i = 0; return { reqs, kind: 'ollama', label: 'f', async *stream(r: ChatRequest) { reqs.push(r); yield { type: 'text', text: replies[Math.min(i++, replies.length - 1)] } as any; } } as any; };
  const m: MeasuredChange = { type: 'dialog', detail: 'dialog "Font" appeared', target: 'Font', before: { open: false }, after: { open: true, title: 'Font' }, elements: ['Font'] };
  it('one picture per request, JSON schema, temperature 0.2; no measured value in the question', async () => {
    const a = fake(['{"dialog_open":false,"dialog_title":""}', '{"dialog_open":true,"dialog_title":"Font"}']);
    const r = await interpretChange(a, m, frame(0), frame(1), { pad: 0 });
    expect(r.verdict).toBe('agrees'); expect(r.requests).toBe(2); expect(r.corrected).toBe(false);
    for (const q of a.reqs) { expect((q.messages[0] as any).images).toHaveLength(1); expect(q.schema).toBeTruthy(); expect(q.temperature).toBe(0.2); expect((q.messages[0] as any).text).not.toMatch(/Font|appeared|measured/); }
  });
  it('a disagreeing answer gets ONE corrective round, then is reported as unreliable', async () => {
    const a = fake(['{"dialog_open":false,"dialog_title":""}']);
    const r = await interpretChange(a, m, frame(0), frame(1), { pad: 0 });
    expect(r.first).toBe('disagrees'); expect(r.verdict).toBe('disagrees'); expect(r.corrected).toBe(true); expect(r.requests).toBe(4);
    expect((a.reqs[2].messages[0] as any).text).toMatch(/rejected/); expect((a.reqs[2].messages[0] as any).text).not.toMatch(/Font|appeared|was open|is open/);
  });
  it('padding on: Qwen gets the padded PNG; moves are refused (compare.ts handles them)', async () => {
    const a = fake(['{"dialog_open":false,"dialog_title":""}', '{"dialog_open":true,"dialog_title":"Font"}']);
    const r = await interpretChange(a, m, { mediaType: 'image/jpeg', base64: JPEG }, frame(0), { pad: 0.04 }).catch((e) => e);
    // frame(0) is not a JPEG: decoding fails, so both frames go unpadded (never one padded and one not).
    expect(r.padded).toBe(false); for (const q of a.reqs) expect((q.messages[0] as any).images[0].mediaType).toBe('image/jpeg');
    await expect(interpretChange(a, { ...m, type: 'move' }, frame(0), frame(1))).rejects.toThrow(/compare\.ts/);
  });
});

describe('changes: reading role (Windows measures, Qwen reads the new screen, checked against UI Automation)', () => {
  const chrome = (title: string, tabs: [string, boolean][], address: string, page: string[]) => state(win(6, `${title} - Google Chrome`, { className: 'Chrome_WidgetWin_1', process: 'chrome.exe' }), undefined,
    [...tabs.map(([n, s], i) => el('TabItem', n, [100 + i * 100, 100, 100, 30], s ? { state: 'Selected' } : {})), el('Button', 'Close', [860, 100, 40, 30]), el('Button', 'Reload', [100, 140, 30, 30]), el('Edit', 'Address and search bar', [140, 140, 600, 30], { value: address }), ...page.map((p, i) => el('Text', p, [120, 200 + i * 40, 400, 30]))]);
  it('tab switch needs the SELECTED tab to move; a page retitling its own tab is a title change', () => {
    const a = chrome('Page A', [['Page A', true], ['Page C', false]], 'file:///a.html', ['Weather report']);
    const moved = chrome('Page C', [['Page A', false], ['Page C', true]], 'file:///c.html', ['Grocery list']);
    const retitled = chrome('Page A updated', [['Page A updated', true], ['Page C', false]], 'file:///a.html', ['Weather report']);
    expect(detectChange(a, moved, { before: sig0, after: sig0 }, screen)?.type).toBe('tab_switch');
    expect(detectChange(a, retitled, { before: sig0, after: sig0 }, screen)?.type).toBe('title_change');
  });
  it('the event carries where to read (the window), the real UIA names, and the told strings to exclude', () => {
    const a = chrome('Page A', [['Page A', true], ['Page C', false]], 'file:///a.html', ['Weather report']);
    const b = chrome('Page C', [['Page A', false], ['Page C', true]], 'file:///c.html', ['Grocery list', 'Basmati rice five kilograms']);
    const e = detectChange(a, b, { before: sig0, after: sig0 }, screen)!;
    expect(READ_TYPES.has(e.type)).toBe(true); expect(e.region).toEqual([100, 174, 800, 526]); // the page, below the address bar
    expect(e.reals).toEqual(['Grocery list', 'Basmati rice five kilograms']); // page text only: no tab, toolbar or caption button
    expect(e.exclude).toEqual(expect.arrayContaining(['Page C']));
  });
  it('Chrome\'s hover-card text is not part of a tab\'s name; addresses keep their end', () => {
    const a = chrome('Page A', [['Page A - Memory usage - 18.3 MB', true], ['Page C', false]], 'file:///C:/Users/someone/AppData/Local/Temp/spidy-changes-xyz/page-a.html', ['Weather report']);
    const b = chrome('Page C', [['Page A', false], ['Page C', true]], 'file:///C:/Users/someone/AppData/Local/Temp/spidy-changes-xyz/page-c.html', ['Grocery list']);
    expect(a.tab).toBe('Page A'); expect(detectChange(a, b, { before: sig0, after: sig0 }, screen)?.detail).toBe('selected tab changed from "Page A" to "Page C"');
    const nav = chrome('Page B', [['Page B', true], ['Page C', false]], 'file:///C:/Users/someone/AppData/Local/Temp/spidy-changes-xyz/page-b.html', ['Train timetable']);
    const a2 = chrome('Page A', [['Page A', true], ['Page C', false]], 'file:///C:/Users/someone/AppData/Local/Temp/spidy-changes-xyz/page-a.html', ['Weather report']);
    expect(detectChange(a2, nav, { before: sig0, after: sig0 }, screen)?.detail).toMatch(/from "…[^"]*page-a\.html" to "…[^"]*page-b\.html"/);
  });
  it('namesReal: a real name counts; a told string, a near miss or an invented text does not', () => {
    const reals = ['Grocery list', 'Basmati rice five kilograms', 'Page C'], ex = ['Page C', 'Page C - Google Chrome'];
    expect(namesReal('Grocery list', reals, ex)).toBe('Grocery list');
    expect(namesReal('basmati rice five kilograms.', reals, ex)).toBe('Basmati rice five kilograms');
    expect(namesReal('Page C', reals, ex)).toBeNull(); // only repeats what the question told it
    expect(namesReal('Weather report', reals, ex)).toBeNull(); expect(namesReal('', reals, ex)).toBeNull(); expect(namesReal('rice', reals, ex)).toBeNull();
  });
  it('judgeReading: window, dialog and menu readings are checked against the real names', () => {
    const base = { detail: 'x', target: 'T', before: {}, after: {}, elements: [], region: [0, 0, 10, 10] as [number, number, number, number], exclude: ['T'] };
    const ok = (v: unknown) => ({ raw: JSON.stringify(v), value: v, ok: true });
    expect(judgeReading({ ...base, type: 'scroll', reals: ['Item 12'] } as any, ok({ visible_text: 'Item 12', summary: 'a list' })).verdict).toBe('agrees');
    expect(judgeReading({ ...base, type: 'scroll', reals: ['Item 12'] } as any, ok({ visible_text: 'Item 99', summary: 'a list' })).verdict).toBe('disagrees');
    expect(judgeReading({ ...base, type: 'dialog', after: { open: true }, reals: ['This is a test message from SPIDY.', 'OK'] } as any, ok({ message: 'This is a test message from SPIDY.', buttons: ['OK'] })).verdict).toBe('agrees');
    expect(judgeReading({ ...base, type: 'menu', after: { open: true }, reals: ['Undo', 'Cut', 'Copy', 'Paste'] } as any, ok({ items: ['Cut', 'Copy', 'Paste'] })).verdict).toBe('agrees');
    expect(judgeReading({ ...base, type: 'menu', after: { open: true }, reals: ['Undo', 'Cut', 'Copy', 'Paste'] } as any, ok({ items: ['Cut', 'Open', 'Save', 'Print'] })).verdict).toBe('disagrees');
    expect(judgeReading({ ...base, type: 'scroll', reals: ['Item 12'] } as any, { raw: 'nope', value: null, ok: false }).verdict).toBe('unreadable');
  });
  it('interpretChange reads the CURRENT frame cut to the region, tells the fact, hides the names, corrects once', async () => {
    const reqs: ChatRequest[] = []; const replies = ['{"visible_text":"Page C","summary":"x"}', '{"visible_text":"Grocery list","summary":"a grocery list"}']; let i = 0;
    const a = { kind: 'ollama', label: 'f', async *stream(r: ChatRequest) { reqs.push(r); yield { type: 'text', text: replies[i++] } as any; } } as any as Adapter;
    const m = { type: 'tab_switch', detail: 'selected tab changed from "Page A" to "Page C"', target: 'Page C', before: {}, after: {}, elements: [], region: [0, 0, 32, 24], reals: ['Grocery list'], exclude: ['Page C'] } as any as MeasuredChange;
    const r = await interpretChange(a, m, { mediaType: 'image/jpeg', base64: JPEG.slice(0, 40) + 'A' }, { mediaType: 'image/jpeg', base64: JPEG }, { screen: { width: 64, height: 40 } });
    expect(r).toMatchObject({ mode: 'read', verdict: 'agrees', first: 'disagrees', corrected: true, requests: 2 });
    expect(r.read).toMatchObject({ box: [0, 0, 0.5, 0.6] }); expect(r.read!.width).toBeGreaterThan(32); // cut out and enlarged
    for (const q of reqs) { const t = (q.messages[0] as any).text; expect((q.messages[0] as any).images).toHaveLength(1); expect((q.messages[0] as any).images[0].mediaType).toBe('image/png'); expect(t).toMatch(/^Measured by Windows on this computer: selected tab changed/); expect(t).not.toMatch(/Grocery/); expect(q.temperature).toBe(0.2); }
    expect((reqs[1].messages[0] as any).text).toMatch(/rejected/);
  });
});

describe('frame-pad: cropFrame cuts a region and enlarges it', () => {
  it('the white block top-left comes out white and bigger; a too-small box throws', () => {
    const c = cropFrame({ mediaType: 'image/jpeg', base64: JPEG }, [0, 0, 0.5, 0.6], { margin: 0 });
    expect(c.mediaType).toBe('image/png'); expect([c.width, c.height]).toEqual([96, 72]);
    const px = decodeFrame(c); for (const v of px.data.subarray((20 * 96 + 20) * 3, (20 * 96 + 20) * 3 + 3)) expect(v).toBeGreaterThan(230);
    expect(() => cropFrame({ mediaType: 'image/jpeg', base64: JPEG }, [0, 0, 0.05, 0.05], { margin: 0 })).toThrow();
  });
});
