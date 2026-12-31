/**
 * Drawing scenes for drawing apps (Paint), as SPIDY's own plans of observed Skydive behaviour (live run L05b, 30 Dec):
 * Skydive drew a house as one straight drag per shape (Rectangle, Triangle, Line, Oval tools) and coloured closed areas
 * with the Fill tool. SPIDY does the same with its own layout and Paint's named palette colours (one click each, where
 * Skydive typed hex values into the Edit colours dialog).
 *
 * Rules learnt on this computer, which the order below keeps:
 * - Paint keeps the shape just drawn selected; a drag that starts inside it MOVES it. So no stroke starts inside the
 *   selection box of the stroke right before it (a Fill-tool click in between commits the shape).
 * - Clicking a colour while a shape is selected recolours that shape. So for fills the Fill tool is clicked before the
 *   colour, and for shapes the colour (Black) is clicked before the shape tool, while nothing is selected.
 * Coordinates are canvas pixels on a 900×450 basis, sent as percent of the canvas (#N@x,y), so any canvas size works.
 */
export type Act = { tool: string; colour: string; drag?: [number, number, number, number]; fill?: [number, number] };
export const SCENE_W = 900, SCENE_H = 450;

const S = (tool: string, x1: number, y1: number, x2: number, y2: number): Act => ({ tool, colour: 'Black', drag: [x1, y1, x2, y2] });
const F = (colour: string, x: number, y: number): Act => ({ tool: 'Fill', colour, fill: [x, y] });

export const HOUSE: Act[] = [
  S('Rectangle', 277, 197, 624, 364), // walls
  S('Triangle', 246, 83, 654, 197), // roof
  F('Light yellow', 300, 340), F('Dark red', 450, 160),
  S('Rectangle', 308, 227, 381, 292), S('Rectangle', 520, 227, 593, 292), // windows
  S('Rectangle', 416, 255, 485, 364), // door
  F('Blue-grey', 330, 240), F('Blue-grey', 540, 240), F('Brown', 450, 320),
  S('Line', 344.5, 227, 344.5, 292), S('Line', 308, 259.5, 381, 259.5), S('Line', 556.5, 227, 556.5, 292), S('Line', 520, 259.5, 593, 259.5), // window bars
  S('Line', 337, 146, 337, 99), S('Line', 377, 99, 337, 99), S('Line', 377, 124, 377, 99), // chimney, standing on the roof
  S('Line', 0, 364, 277, 364), S('Line', 624, 364, 900, 364), // ground
  S('Line', 416, 364, 377, 450), S('Line', 485, 364, 524, 450), // path
  S('Oval', 464, 303, 474, 312), S('Oval', 96, 56, 163, 122), S('Oval', 690, 174, 819, 291), // knob, sun, tree crown
  F('Gold', 469, 307.5), F('Yellow', 130, 89), F('Green', 754, 232), F('Brown', 357, 115),
  F('Lime', 100, 420), F('Lime', 800, 420), F('Light yellow', 450, 420), F('Light turquoise', 450, 30),
  S('Line', 738, 286, 738, 364), S('Line', 771, 286, 771, 364), // trunk
  F('Brown', 754, 330),
];

/**
 * The house with what else the person asked for (owner, 31 Dec: "not only a home: a home with a car, people"). Skydive drew a
 * car beside its house unasked (head-to-head, 30 Dec). A car stands on the left lawn, people on the right, between the path
 * and the tree. Every outline starts outside the box of the one before it (stick figures: head, legs from the feet up, body,
 * arms). Fills come after all outlines, so no colour click lands on a selected shape.
 */
// A car on the left lawn: the cabin roof first, its pillars, the window divider, then the wheels and last the body (each start
// point lies outside the box of the shape before it).
const CAR: Act[] = [S('Line', 105, 368, 180, 368), S('Line', 80, 398, 105, 368), S('Line', 205, 398, 180, 368), S('Line', 142.5, 398, 142.5, 368),
  S('Oval', 60, 415, 96, 449), S('Oval', 184, 415, 220, 449), S('Rectangle', 30, 398, 250, 432)];
const CAR_FILL: Act[] = [F('Red', 140, 415), F('Light turquoise', 122, 386), F('Light turquoise', 162, 386), F('Black', 78, 443), F('Black', 202, 443)];
// A person standing on the lawn (feet on the grass, head in the sky): head, legs from the feet up, arms from the hands in,
// then the body (each start point 10+ units outside the box of the shape before it).
const person = (cx: number): Act[] => [S('Oval', cx - 12, 296, cx + 12, 320), S('Line', cx - 10, 400, cx - 6, 362), S('Line', cx + 10, 400, cx + 6, 362),
  S('Line', cx - 26, 352, cx - 12, 330), S('Line', cx + 26, 352, cx + 12, 330), S('Rectangle', cx - 12, 322, cx + 12, 362)];
const SHIRTS = ['Orange', 'Blue-grey', 'Dark red'];
export function houseScene(words: string): Scene {
  const w = words.toLowerCase();
  const car = /\bcars?\b|\bvehicle\b|\bvandi\b/.test(w), people = /\bpeople\b|\bpersons?\b|\bfamily\b|\bman\b|\bwoman\b|\bkids?\b|\bchild(?:ren)?\b|\bfriends?\b|\bmakkal\b/.test(w);
  const n = /\b(?:one|a|single)\s+(?:person|man|woman|kid|child)\b/.test(w) ? 1 : /\bthree\b|\b3\b|\bfamily\b/.test(w) ? 3 : 2;
  const who = [655, 710, 850].slice(0, n);
  const acts = [...HOUSE, ...(car ? CAR : []), ...(people ? who.flatMap(person) : []), ...(car ? CAR_FILL : []), ...(people ? who.flatMap((cx, k) => [F('Light yellow', cx, 308), F(SHIRTS[k], cx, 342)]) : [])];
  const extra = [...(car ? ['a red car'] : []), ...(people ? [n === 1 ? 'a person' : `${n} people`] : [])];
  return { acts, summary: `Drew a house: walls, roof, windows, door, chimney, sun, tree, path and grass${extra.length ? `, with ${extra.join(' and ')}` : ''}, coloured` };
}

/**
 * A landscape from the person's words (hard-painting head-to-head, 30 Dec: "a sunset over mountains with a lake and a tree";
 * Skydive drew it in 127 s, SPIDY had no plan). Parts: sky, sun or moon, three mountains, a lake or a meadow, a pine tree on
 * a hill, clouds, ripples and the sun's reflection. Outlines first, each starting outside the shape drawn just before it;
 * then the fills; then the coloured strokes (colour clicked after a fill has committed the last shape). Null when the words
 * name no landscape part.
 */
export interface Scene { acts: Act[]; summary: string }
const L = (colour: string, x1: number, y1: number, x2: number, y2: number): Act => ({ tool: 'Line', colour, drag: [x1, y1, x2, y2] });
export function composeScene(words: string): Scene | null {
  const w = words.toLowerCase(), has = (re: RegExp) => re.test(w);
  const sunset = has(/\bsun\s*set|\bsunrise|\bdusk|\bevening\b/), night = has(/\bnight\b|\bmoon\b|\bstars?\b/);
  const mountains = has(/\bmountains?\b|\bhills?\b|\bpeaks?\b|\bmalai\b/), water = has(/\blake\b|\bsea\b|\bocean\b|\briver\b|\bpond\b|\bwater\b|\bbeach\b/);
  const tree = has(/\btrees?\b|\bpine\b|\bforest\b|\bmaram\b/), clouds = has(/\bclouds?\b/) || sunset, sun = !night && (sunset || has(/\bsun\b|\bsunny\b|\bday\b/));
  if (!(sunset || night || mountains || water || tree || has(/\blandscape\b|\bscenery\b|\bnature\b|\bmeadow\b|\bfield\b/))) return null;
  const C = night ? { sky: 'Indigo', orb: 'Light yellow', m: ['Blue-grey', 'Purple', 'Blue-grey'], water: 'Blue-grey', ground: 'Green', tree: 'Green', cloud: 'Light grey', glint: 'Light yellow' }
    : sunset ? { sky: 'Orange', orb: 'Light yellow', m: ['Lavender', 'Purple', 'Lavender'], water: 'Turquoise', ground: 'Green', tree: 'Green', cloud: 'Rose', glint: 'Light yellow' }
    : { sky: 'Light turquoise', orb: 'Yellow', m: ['Light grey', 'Grey', 'Light grey'], water: 'Turquoise', ground: 'Lime', tree: 'Green', cloud: 'White', glint: 'White' };
  const acts: Act[] = [];
  // Outlines. The hill the tree stands on meets the horizon at x 250, where the first mountain starts.
  if (tree) acts.push(S('Line', 0, 330, 250, 300));
  acts.push(S('Line', 900, 300, tree ? 250 : 0, 300));
  if (mountains) acts.push(S('Triangle', 704, 140, 900, 300), S('Triangle', 464, 110, 700, 300), S('Triangle', 250, 150, 460, 300));
  if (water && tree) acts.push(S('Line', 330, 450, 250, 300)); // the shore
  if (tree) acts.push(S('Rectangle', 126, 262, 154, 311), S('Triangle', 60, 70, 220, 262)); // trunk (tall enough to fill), then the pine above it
  if (sun || night) acts.push(S('Oval', 640, 30, 760, 150));
  // Fills, each in one closed area.
  acts.push(F(C.sky, 30, 30));
  if (mountains) acts.push(F(C.m[2], 802, 262), F(C.m[1], 582, 250), F(C.m[0], 355, 262));
  if (sun || night) acts.push(F(C.orb, 700, 90));
  // Clouds now: the next act is a fill, whose tool click commits the last cloud before any other colour is clicked.
  if (clouds) acts.push(L(C.cloud, 290, 50, 430, 50), L(C.cloud, 330, 68, 410, 68), L(C.cloud, 790, 56, 890, 56), L(C.cloud, 810, 74, 880, 74));
  if (water) { acts.push(F(C.water, 600, 400)); if (tree) acts.push(F(C.ground, 60, 420)); }
  else acts.push(F(C.ground, 600, 400));
  if (tree) acts.push(F(C.tree, 140, 215), F('Brown', 140, 290));
  // The sun's reflection and the ripples, in one colour, last.
  if (water && (sun || night)) acts.push(L(C.glint, 660, 330, 740, 330), L(C.glint, 670, 352, 730, 352), L(C.glint, 680, 374, 720, 374), L(C.glint, 690, 396, 710, 396));
  if (water) acts.push(L(C.glint, 380, 340, 480, 340), L(C.glint, 420, 380, 540, 380), L(C.glint, 780, 360, 870, 360), L(C.glint, 560, 420, 660, 420));
  const parts = [sunset ? 'a sunset sky' : night ? 'a night sky with the moon' : 'a sky', ...(sun && !sunset ? ['the sun'] : []), ...(mountains ? ['three mountains'] : []), ...(water ? ['a lake'] : ['a meadow']), ...(tree ? ['a pine tree'] : []), ...(clouds ? ['clouds'] : [])];
  return { acts, summary: `Drew ${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')}, coloured` };
}

const pct = (v: number, of: number) => String(Math.round((v / of) * 1000) / 10);
/** The ledger key suffix of an act (orchestrator: `drag:<hwnd>:<from>:<to>`, `point:<hwnd>:<at>`), without the window. */
export function actKey(a: Act): string {
  if (a.drag) { const [x1, y1, x2, y2] = a.drag; return `drag:${pct(x1, SCENE_W)},${pct(y1, SCENE_H)}:${pct(x2, SCENE_W)},${pct(y2, SCENE_H)}`; }
  return `point:${pct(a.fill![0], SCENE_W)},${pct(a.fill![1], SCENE_H)}`;
}

/**
 * The next commands of a scene: acts already done (by key) are skipped; tool and colour are clicked only when they change
 * (both at the start of a turn, since the person may have changed them). At most `cap` actions; `done` is added when the
 * scene is finished within them. Null when a needed tool or colour is not on screen.
 */
export function sceneCommands(scene: Act[], done: Set<string>, canvas: number, find: (name: string, kind: 'tool' | 'colour') => number | undefined, cap = 16, summary = 'Drew the picture'): { lines: string[]; finished: boolean } | null {
  const left = scene.filter((a) => !done.has(actKey(a)));
  if (!left.length) return { lines: [`done "${summary}"`], finished: true };
  const lines: string[] = []; let tool = '', colour = '', n = 0, i = 0;
  for (; i < left.length; i++) {
    const a = left[i], step: string[] = [];
    const t = a.tool === tool ? undefined : find(a.tool, 'tool'), c = a.colour === colour ? undefined : find(a.colour, 'colour');
    if ((a.tool !== tool && t === undefined) || (a.colour !== colour && c === undefined)) return null;
    const tc = t !== undefined ? [`click #${t}`] : [], cc = c !== undefined ? [`click #${c}`] : [];
    step.push(...(a.fill ? [...tc, ...cc] : [...cc, ...tc]));
    const at = (x: number, y: number) => `#${canvas}@${pct(x, SCENE_W)},${pct(y, SCENE_H)}`;
    step.push(a.drag ? `drag ${at(a.drag[0], a.drag[1])} ${at(a.drag[2], a.drag[3])}` : `click ${at(a.fill![0], a.fill![1])}`);
    if (n + step.length > cap) break;
    lines.push(...step); n += step.length; tool = a.tool; colour = a.colour;
  }
  const finished = i === left.length; if (finished) lines.push(`done "${summary}"`);
  return { lines, finished };
}
