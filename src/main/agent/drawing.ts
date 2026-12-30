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
