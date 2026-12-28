import { describe, expect, test } from 'vitest';
import { compareFrames, comparePrompt, expectedFromBounds, parseComparison, scoreComparison } from '../../src/main/agent/compare';
import type { Adapter, ChatRequest } from '../../src/main/providers/types';

const j = (o: Record<string, unknown>) => JSON.stringify({ change_detected: true, object_identified: true, object: 'target_window', horizontal_direction: 'left', vertical_direction: 'up', evidence: 'It is farther left and higher now.', ...o });
const leftUp = expectedFromBounds([500, 300, 400, 300], [267, 180, 400, 300]);
const img = (s: string) => ({ mediaType: 'image/jpeg' as const, base64: Buffer.from(s).toString('base64') });

const fake = (replies: string[], seen: ChatRequest[]): Adapter => ({ config: {} as any, listModels: async () => [], capabilities: async () => ({}) as any,
  async *stream(req) { seen.push(req); yield { type: 'text', text: replies.shift() ?? '' }; } });

describe('SCR-02 frame comparison', () => {
  test('measured bounds give the expected directions; small moves are none', () => {
    expect(leftUp).toEqual({ change: true, horizontal: 'left', vertical: 'up', dx: -233, dy: -120 });
    expect(expectedFromBounds([10, 10, 5, 5], [14, 200, 5, 5])).toMatchObject({ horizontal: 'none', vertical: 'down', change: true });
    expect(expectedFromBounds([10, 10, 5, 5], [12, 11, 5, 5])).toMatchObject({ change: false, horizontal: 'none', vertical: 'none' });
  });
  test('a fully right answer is correct', () => { expect(scoreComparison(parseComparison(j({})), leftUp).verdict).toBe('correct'); });
  test('"NO, left" style answers are not accepted: free text is malformed, no-change with a direction is contradictory', () => {
    expect(parseComparison('NO, left')).toMatchObject({ ok: false, kind: 'malformed' });
    expect(parseComparison(j({ change_detected: false, vertical_direction: 'none' }))).toMatchObject({ ok: false, kind: 'contradictory' });
    expect(parseComparison(j({ horizontal_direction: 'none', vertical_direction: 'none' }))).toMatchObject({ ok: false, kind: 'contradictory' });
    expect(parseComparison(j({ object_identified: false }))).toMatchObject({ ok: false, kind: 'contradictory' });
    expect(parseComparison(j({ evidence: 'It moved to the right.' }))).toMatchObject({ ok: false, kind: 'contradictory' });
    expect(parseComparison(j({ confidence: 0.9 }))).toMatchObject({ ok: false, kind: 'malformed' });
    expect(parseComparison(j({ horizontal_direction: 'west' }))).toMatchObject({ ok: false, kind: 'malformed' });
  });
  test('one right axis is not enough: each field is scored on its own', () => {
    const s = scoreComparison(parseComparison(j({ vertical_direction: 'down', evidence: 'Farther left and lower.' })), leftUp);
    expect(s.verdict).toBe('incorrect'); expect(s.fields).toMatchObject({ horizontal: true, vertical: false });
    expect(scoreComparison(parseComparison(j({ vertical_direction: 'unknown', evidence: 'Farther left.' })), leftUp).verdict).toBe('incomplete');
    expect(scoreComparison(parseComparison('junk'), leftUp).verdict).toBe('malformed');
  });
  test('visual mode does not reveal the bounds; assisted mode does', () => {
    const i = { earlier: img('a'), current: img('b'), target: 'SPIDY test window', ageS: 1.2, bounds: { earlier: [500, 300, 400, 300] as [number, number, number, number], current: [267, 180, 400, 300] as [number, number, number, number] } };
    expect(comparePrompt(i, 'visual')).not.toMatch(/x=|measurement/); expect(comparePrompt(i, 'assisted')).toMatch(/IMAGE 1: left edge x=500, top edge y=300/);
    expect(comparePrompt(i, 'visual')).toMatch(/IMAGE 1 is the EARLIER screen[\s\S]*IMAGE 2 is the CURRENT screen/);
  });
  test('one request with both images in order, the schema, and request-level sampling only', async () => {
    const seen: ChatRequest[] = [], e = img('earlier'), c = img('current');
    const r = await compareFrames(fake([j({})], seen), { earlier: e, current: c, target: 'T', ageS: 1 }, { mode: 'visual', temperature: 0.2, seed: 7, expected: leftUp });
    expect(seen).toHaveLength(1); expect(seen[0].messages).toHaveLength(1); expect((seen[0].messages[0] as any).images).toEqual([e, c]);
    expect(seen[0].schema).toBeTruthy(); expect([seen[0].temperature, seen[0].seed]).toEqual([0.2, 7]); expect(r.score?.verdict).toBe('correct'); expect(r.corrected).toBe(false);
  });
  test('assisted: a wrong answer gets ONE corrective request that does not reveal the measured directions', async () => {
    const seen: ChatRequest[] = [];
    const r = await compareFrames(fake([j({ vertical_direction: 'down', evidence: 'Lower.' }), j({ vertical_direction: 'down', evidence: 'Lower.' }), j({})], seen), { earlier: img('a'), current: img('b'), target: 'T', ageS: 1 }, { mode: 'assisted', expected: leftUp });
    expect(seen).toHaveLength(2); const retry = (seen[1].messages[0] as any).text as string; expect(retry).toMatch(/rejected/); expect(retry.split('rejected')[1]).not.toMatch(/\b(up|left)\b/);
    expect(r.score?.verdict).toBe('incorrect'); expect(r.corrected).toBe(true);
  });
  test('visual: a wrong but well-formed answer is not retried; malformed is retried once', async () => {
    const s1: ChatRequest[] = []; await compareFrames(fake([j({ vertical_direction: 'down', evidence: 'Lower.' })], s1), { earlier: img('a'), current: img('b'), target: 'T', ageS: 1 }, { mode: 'visual', expected: leftUp }); expect(s1).toHaveLength(1);
    const s2: ChatRequest[] = []; const r = await compareFrames(fake(['NO, left', j({})], s2), { earlier: img('a'), current: img('b'), target: 'T', ageS: 1 }, { mode: 'visual', expected: leftUp }); expect(s2).toHaveLength(2); expect(r.score?.verdict).toBe('correct'); expect(r.firstScore?.verdict).toBe('malformed');
  });
  test('the same picture twice is refused', async () => { await expect(compareFrames(fake([], []), { earlier: img('a'), current: img('a'), target: 'T', ageS: 1 }, { mode: 'visual' })).rejects.toThrow(/same picture/); });
});

describe('SCR-02 locate, then compare', () => {
  test('directions come from the two located boxes; small shifts are none; not found is unidentified', async () => {
    const { fromBoxes } = await import('../../src/main/agent/compare');
    expect(fromBoxes([400, 300, 700, 700], [280, 150, 580, 550])).toMatchObject({ change_detected: true, horizontal_direction: 'left', vertical_direction: 'up' });
    expect(fromBoxes([400, 300, 700, 700], [405, 304, 705, 704])).toMatchObject({ change_detected: false, horizontal_direction: 'none', vertical_direction: 'none' });
    expect(fromBoxes(null, [1, 1, 2, 2])).toMatchObject({ object_identified: false, horizontal_direction: 'unknown' });
    // Both boxes reach the far (right) border: the shared right edge is the reference (run 10 case 3: a pure downward move at
    // the right screen edge, Qwen's left edge 180 units too far right in the earlier frame).
    expect(fromBoxes([880, 0, 1000, 531], [702, 531, 1000, 962])).toMatchObject({ horizontal_direction: 'none', vertical_direction: 'down' });
    expect(fromBoxes([700, 600, 1000, 1000], [690, 100, 1000, 520])).toMatchObject({ horizontal_direction: 'none', vertical_direction: 'up' });
    // Run 19 case 4: the current box's right edge 22 short of the border still counts as on it; case 5: an 18-unit drift
    // of both vertical edges is within the tolerance (no vertical move).
    expect(fromBoxes([851, 66, 1000, 454], [704, 508, 978, 936])).toMatchObject({ horizontal_direction: 'none', vertical_direction: 'down' });
    expect(fromBoxes([704, 508, 972, 936], [11, 526, 294, 954])).toMatchObject({ horizontal_direction: 'left', vertical_direction: 'none' });
    // The smallest move the test uses (87 px = 45 grid units) is still a move.
    expect(fromBoxes([45, 74, 340, 500], [0, 0, 295, 426])).toMatchObject({ horizontal_direction: 'left', vertical_direction: 'up' });
    // Only one box at the border: the top-left corner as before.
    expect(fromBoxes([700, 0, 1000, 400], [300, 0, 610, 400])).toMatchObject({ horizontal_direction: 'left', vertical_direction: 'none' });
  });
  test('measured bounds map to the same 0-1000 grid; IoU', async () => {
    const { toGrid, iou } = await import('../../src/main/agent/compare');
    expect(toGrid([960, 540, 480, 270], { width: 1920, height: 1080 })).toEqual([500, 500, 750, 750]);
    expect(iou([0, 0, 100, 100], [0, 0, 100, 100])).toBe(1); expect(iou([0, 0, 100, 100], [200, 200, 300, 300])).toBe(0);
  });
  test('single layout: one request per frame, each with one image and the box schema, no measurement in the prompt', async () => {
    const { locateAndCompare } = await import('../../src/main/agent/compare');
    const seen: ChatRequest[] = [], replies = ['{"found":true,"box":[400,300,700,700]}', '{"found":true,"box":[280,150,580,550]}'];
    const r = await locateAndCompare(fake(replies, seen), { earlier: img('a'), current: img('b'), target: 'T', ageS: 1, bounds: { earlier: [1, 2, 3, 4], current: [5, 6, 7, 8] } }, { layout: 'single', expected: leftUp });
    expect(seen.map((s) => (s.messages[0] as any).images.length)).toEqual([1, 1]); expect((seen[0].messages[0] as any).text).not.toMatch(/x=|measured/);
    expect(r.score?.verdict).toBe('correct'); expect(r.corrected).toBe(false);
  });
  test('pair layout: one request, IMAGE 1 then IMAGE 2; a window not found is located once more', async () => {
    const { locateAndCompare } = await import('../../src/main/agent/compare');
    const seen: ChatRequest[] = [], e = img('e'), c = img('c');
    const r = await locateAndCompare(fake(['{"image1_found":true,"image1_box":[400,300,700,700],"image2_found":false,"image2_box":[0,0,1,1]}', '{"image1_found":true,"image1_box":[400,300,700,700],"image2_found":true,"image2_box":[280,150,580,550]}'], seen), { earlier: e, current: c, target: 'T', ageS: 1 }, { layout: 'pair', expected: leftUp });
    expect((seen[0].messages[0] as any).images).toEqual([e, c]); expect(seen).toHaveLength(2); expect(r.firstScore?.verdict).not.toBe('correct'); expect(r.score?.verdict).toBe('correct');
  });
});