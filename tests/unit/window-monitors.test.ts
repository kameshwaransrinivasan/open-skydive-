import { describe, expect, test } from 'vitest';
import type { Rect } from '../../src/shared/types';
import { clipTo, desktopToPicture, monitorAt, monitorOfRect, physicalToDip, pictureToDesktop, sameArrangement, toNormalized, virtualDesktop, type Monitor } from '../../src/main/windows/monitors';
import { isBlankSignature, signatureStats } from '../../src/main/windows/frames';

// Real-shaped arrangements, as the helper's `monitors` command reports them (physical pixels, Per-Monitor-V2):
// this laptop: one 1920×1080 panel at 100 %. A typical second setup: a 2560×1440 monitor at 150 % LEFT of a 1920×1080
// laptop panel at 125 %, so the left monitor has negative x, and the laptop is the primary at (0, 0); plus a portrait
// monitor above with negative y.
const laptop: Monitor = { device: '\\\\.\\DISPLAY1', primary: true, rect: [0, 0, 1920, 1080], scale: 1.25 };
const left: Monitor = { device: '\\\\.\\DISPLAY2', primary: false, rect: [-2560, -200, 2560, 1440], scale: 1.5 };
const above: Monitor = { device: '\\\\.\\DISPLAY3', primary: false, rect: [0, -1920, 1080, 1920], scale: 1 };
const three = [laptop, left, above];

describe('windows/monitors: geometry in physical virtual-desktop pixels', () => {
  test('the virtual desktop spans negative coordinates', () => {
    expect(virtualDesktop([laptop])).toEqual([0, 0, 1920, 1080]);
    expect(virtualDesktop(three)).toEqual([-2560, -1920, 4480, 3160]); // bottom: the left monitor ends at -200 + 1440 = 1240;
  });
  test('points on each monitor, and in the gap between monitors of different heights', () => {
    expect(monitorAt(three, -10, 0)?.device).toBe(left.device);
    expect(monitorAt(three, 5, -5)?.device).toBe(above.device);
    expect(monitorAt(three, 1919, 1079)?.device).toBe(laptop.device);
    expect(monitorAt(three, 1500, -5)).toBeNull(); // right of the portrait monitor, above the laptop: no monitor
  });
  test('a window straddling two monitors belongs to the one it overlaps most (not the one under its corner)', () => {
    expect(monitorOfRect(three, [-300, 100, 1000, 600])?.device).toBe(laptop.device); // 700 px on the laptop, 300 on the left
    expect(monitorOfRect(three, [-900, 100, 1000, 600])?.device).toBe(left.device);
    expect(monitorOfRect(three, [5000, 5000, 10, 10])).toBeNull();
    // Moving across: 520 px on the left, 480 on the laptop: now the left monitor.
    expect(monitorOfRect(three, [-520, 100, 1000, 600])?.device).toBe(left.device);
  });
  test('picture ↔ desktop mapping on a monitor with negative origin is exact both ways', () => {
    const region = left.rect, [w, h] = [1366, 768]; // capture scaled to 1366 long edge
    const p = desktopToPicture(-1280, 520, w, h, region)!; expect(p.u).toBeCloseTo(683, 5); expect(p.v).toBeCloseTo(384, 5);
    expect(pictureToDesktop(p.u, p.v, w, h, region)).toEqual({ x: -1280, y: 520 });
    expect(desktopToPicture(10, 10, w, h, region)).toBeNull(); // on the laptop, not in this capture
  });
  test('normalized rects and clipping keep marks inside what was captured', () => {
    expect(toNormalized([-2560, -200, 1280, 720], left.rect)).toEqual([0, 0, 0.5, 0.5]);
    expect(clipTo([-100, 100, 400, 300], laptop.rect)).toEqual([0, 100, 300, 300]);
    expect(clipTo([-500, 100, 400, 300], laptop.rect)).toBeNull();
  });
  test('physical → DIP uses each monitor\'s own scale', () => {
    // Electron puts the 150 % monitor's DIP origin at (-1707, -133) (2560/1.5, 200/1.5).
    expect(physicalToDip([-2560 + 300, -200 + 150, 600, 300] as Rect, left, { x: -1707, y: -133 })).toEqual([-1507, -33, 400, 200]);
    expect(physicalToDip([250, 125, 500, 250] as Rect, laptop, { x: 0, y: 0 })).toEqual([200, 100, 400, 200]);
  });
  test('an arrangement change (monitor plugged in, scale changed) is noticed', () => {
    expect(sameArrangement([laptop], [laptop])).toBe(true);
    expect(sameArrangement([laptop], [laptop, left])).toBe(false);
    expect(sameArrangement([laptop], [{ ...laptop, scale: 1.5 }])).toBe(false);
  });
});

describe('windows/frames: blank pictures are never given to the model as the screen', () => {
  const flat = Array(96 * 54).fill(0), grey = Array(96 * 54).fill(128);
  const dark = Array.from({ length: 96 * 54 }, (_, i) => (i % 97 === 0 ? 220 : 18)); // a dark theme with text
  test('flat black or grey is blank; a dark screen with text is not', () => {
    expect(isBlankSignature(flat)).toBe(true); expect(isBlankSignature(grey)).toBe(true); expect(isBlankSignature([])).toBe(true);
    expect(isBlankSignature(dark)).toBe(false);
    expect(signatureStats(dark).std).toBeGreaterThan(10);
  });
});
