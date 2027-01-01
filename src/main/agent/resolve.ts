/**
 * Deterministic resolvers: the person's latest instruction + what is on the screen now → a short ranked list of next
 * commands, each one a line of the planner grammar (commands.ts) that names a control that exists on this screen.
 *
 * Why: measured on this laptop, Qwen3.5-2B chose the right command for "AI with Thiru channel open pannu" (a listed channel
 * link), "Last video play pannu", a title question and "done when the result is visible" 0/15 times from the plain control
 * list (docs/QWEN_RUNTIME_REPORT.md). Matching a name against the UI Automation list, finding the newest video tile by its
 * age text, or seeing that the window title already shows the result are jobs for plain code. Qwen still reads the
 * instruction and the screen and writes the reply; these lines are offered to it as numbered choices ("Likely next steps").
 *
 * Rules that do not bend:
 * - Every suggestion is a full command line that `parseLine` accepts; `#N` always names an element of THIS observation.
 * - Nothing here runs anything. The planner's reply still goes through the parser and the safety gate (decide.ts).
 * - No channel or video address is ever made up. A target is a control on this screen; when it is not there, the site's
 *   own search box is used. The only addresses suggested are a site's home page the person named (`go "youtube.com"`).
 *   decide.ts refuses a `go` to a YouTube channel or video address that no control on the screen carries (`evidencedUrl`).
 * - A target must be usable and on screen: its box centre inside the active window (`targetCheck`). A suggestion keeps the
 *   control's id, name and centre so the caller can refuse it if the screen changed before it ran (`staleTarget`).
 * - When the screen does not tell which one was meant (two channels match the name equally), the suggestion is an `ask`
 *   line, never a guess, and never "the first search result".
 * - Nothing is suggested for a password field, a disabled control, or a risky word (send, delete, buy, pay, ...).
 */
import type { UiElement, WindowInfo } from '../../shared/types';
import { parseLine } from './commands';
import { stripWake } from '../spidy/language';
import { EARLY_APPS, EARLY_SITES } from '../spidy/early-targets';
import { composeScene, houseScene, sceneCommands } from './drawing';

export type IntentKind = 'open_app' | 'go_site' | 'channel' | 'latest_video' | 'another_video' | 'nth_result' | 'play_named' | 'search' | 'click' | 'type' | 'cell' | 'scroll' | 'save' | 'question' | 'draw' | 'browser' | 'calc' | 'folder' | 'edit_text' | 'unknown';
export interface Intent { kind: IntentKind; target?: string; text?: string; dir?: 'up' | 'down'; site?: string; app?: string;
  /** nth_result: 1-based position, and what kind of result is counted. */ n?: number; of?: 'video' | 'channel' | 'any';
  /** click: the person said "open" (a file or folder in a list opens with a double click). */ open?: boolean;
  /** browser: what to do in the browser in front; go_site: open the site in a new tab. */ act?: BrowserAct; newTab?: boolean;
  /** click: the kind of control the person named ("Shorts TAB", "Sign in BUTTON"): controls of that role are preferred. */ role?: RegExp }
export type BrowserAct = 'new_tab' | 'close_tab' | 'reopen_tab' | 'next_tab' | 'prev_tab' | 'back' | 'forward' | 'reload' | 'find' | 'open_browser';
/** The key each browser action uses (the same in Chrome, Edge, Firefox and Brave). */
const BROWSER_KEYS: Record<Exclude<BrowserAct, 'find' | 'open_browser'>, [string, string]> = {
  new_tab: ['ctrl+t', 'Opened a new tab'], close_tab: ['ctrl+w', 'Closed the tab'], reopen_tab: ['ctrl+shift+t', 'Reopened the last closed tab'],
  next_tab: ['ctrl+tab', 'Moved to the next tab'], prev_tab: ['ctrl+shift+tab', 'Moved to the previous tab'],
  back: ['alt+left', 'Went back a page'], forward: ['alt+right', 'Went forward a page'], reload: ['f5', 'Reloaded the page'] };
/**
 * Browser words → a browser action (Skydive has no browser commands at all: its model presses keys it chooses; REA, 30 Dec).
 * Tanglish: "pudhu tab", "tab-a close pannu", "pinnadi po" (go back), "page-a refresh pannu".
 */
function browserIntent(base: string): Intent | null {
  const b = base.replace(/[.!?]+$/, '').trim();
  let m = /^(?:open|start|launch)\s+(.+?)\s+in\s+(?:a\s+)?new\s+tab$/i.exec(b) ?? /^(?:open\s+)?(?:a\s+)?new\s+tab\s+(?:and\s+)?(?:go\s+to|open)\s+(.+)$/i.exec(b);
  if (m) { const s = named(strip(m[1])); if (s.kind === 'go_site') return { ...s, newTab: true }; const addr = /^(?:https?:\/\/)?(?:www\.)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/\S*)?$/i.test(m[1].trim()) ? m[1].trim() : null; if (addr) return { kind: 'go_site', target: addr, site: addr.replace(/^https?:\/\//i, ''), newTab: true }; }
  m = /^find\s+(.+?)\s+(?:on|in)\s+(?:this|the)\s+(?:page|website|site)$/i.exec(b) ?? /^(?:search|look)\s+(?:this|the)\s+page\s+for\s+(.+)$/i.exec(b);
  if (m) return { kind: 'browser', act: 'find', text: m[1].replace(/^["“']|["”']$/g, '') };
  const t = b.toLowerCase().replace(/\s+(?:pannu|pannunga|panni\s+kudu)$/, '').replace(/^(?:please\s+|can you\s+|could you\s+)+/, '');
  const act: BrowserAct | null =
    /^(?:open\s+|start\s+)?(?:a\s+)?new\s+tab$|^pudhu\s+tab(?:\s+open)?$/.test(t) ? 'new_tab'
    : /^close\s+(?:this|the|current|that)\s+tab$|^close\s+tab$|^tab(?:-?a)?\s+close$/.test(t) ? 'close_tab'
    : /^(?:reopen|restore|bring\s+back)\s+(?:the\s+)?(?:last\s+)?(?:closed\s+)?tab$/.test(t) ? 'reopen_tab'
    : /^(?:go\s+to\s+(?:the\s+)?)?next\s+tab$/.test(t) ? 'next_tab'
    : /^(?:go\s+to\s+(?:the\s+)?)?previous\s+tab$/.test(t) ? 'prev_tab'
    : /^(?:go\s+)?back(?:\s+(?:a|one)\s+page)?$|^(?:go\s+to\s+(?:the\s+)?)?previous\s+page$|^pinnadi\s+po$/.test(t) ? 'back'
    : /^(?:go\s+)?forward(?:\s+(?:a|one)\s+page)?$|^(?:go\s+to\s+(?:the\s+)?)?next\s+page$/.test(t) ? 'forward'
    : /^(?:reload|refresh)(?:\s+(?:the|this)\s+page)?$|^page(?:-?a)?\s+(?:refresh|reload)$/.test(t) ? 'reload'
    : /^(?:open|start|launch)\s+(?:the\s+|my\s+|a\s+)?(?:web\s+|internet\s+)?browser$|^browser\s+open$/.test(t) ? 'open_browser'
    : null;
  if (act) return { kind: 'browser', act };
  // "switch to the YouTube tab", "go to the Videos tab", "YouTube tab-ku po": a tab by its name (browser tab or page tab).
  m = /^(?:switch|change|move|go)\s+(?:back\s+)?to\s+(?:the\s+)?(.+?)\s+tab$/i.exec(b) ?? /^(.+?)\s+tab(?:-?(?:ku|kku))\s+po$/i.exec(b);
  if (m && !/^(?:next|previous|new|last)$/i.test(m[1].trim())) return { kind: 'click', target: strip(m[1]), role: /^TabItem$/ };
  return null;
}
/**
 * "Open Calculator and calculate 125 times 8", "what is 12 plus 30": a sum for Calculator (head-to-head, 30 Dec: Qwen took
 * 39.5 s and tried to fill the display). `text` is the keys Calculator takes ("125*8"), `target` the sum as people write it.
 */
const OPS: Record<string, [string, string]> = { times: ['*', '×'], x: ['*', '×'], '×': ['*', '×'], '*': ['*', '×'], 'multiplied by': ['*', '×'], into: ['*', '×'], plus: ['+', '+'], '+': ['+', '+'], minus: ['-', '−'], '-': ['-', '−'], 'divided by': ['/', '÷'], '/': ['/', '÷'], '÷': ['/', '÷'] };
export function calcIntent(base: string): Intent | null {
  const m = /^(?:(?:open|start)\s+(?:the\s+)?calculator\s+(?:and\s+|then\s+)?)?(?:calculate|compute|work out|what\s+is|what's)\s+(-?\d+(?:\.\d+)?)\s*(times|multiplied by|into|x|×|\*|plus|\+|minus|-|divided by|\/|÷)\s*(-?\d+(?:\.\d+)?)\s*(?:in\s+(?:the\s+)?calculator)?[?.!]*$/i.exec(base.trim());
  if (!m) return null; const [k, sign] = OPS[m[2].toLowerCase()];
  return { kind: 'calc', text: `${m[1]}${k}${m[3]}`, target: `${m[1]} ${sign} ${m[3]}`, app: 'Calculator' };
}
/** The value of a Calculator sum ("125*8" → 1000), or null. */
export function calcValue(keys: string): number | null {
  const m = /^(-?[\d.]+)([*+\-/])(-?[\d.]+)$/.exec(keys); if (!m) return null; const a = Number(m[1]), b = Number(m[3]);
  const v = m[2] === '*' ? a * b : m[2] === '+' ? a + b : m[2] === '-' ? a - b : b === 0 ? NaN : a / b; return Number.isFinite(v) ? Math.round(v * 1e9) / 1e9 : null;
}
/** Known folders File Explorer opens by a shell name ("go to the Downloads folder"). */
const FOLDERS: Record<string, [string, string]> = { downloads: ['Downloads', 'shell:Downloads'], documents: ['Documents', 'shell:Personal'], desktop: ['Desktop', 'shell:Desktop'], pictures: ['Pictures', 'shell:My Pictures'], music: ['Music', 'shell:My Music'], videos: ['Videos', 'shell:My Video'] };
export function folderIntent(base: string): Intent | null {
  const m = /^(?:(?:open|start)\s+(?:the\s+)?(?:file\s+explorer|explorer|files)\s+(?:and\s+|then\s+)?)?(?:go\s+to|open|show)\s+(?:the\s+|my\s+)?(downloads|documents|desktop|pictures|music|videos)(?:\s+folder)?[.!]*$/i.exec(base.trim());
  if (!m) return null; const [name, shell] = FOLDERS[m[1].toLowerCase()];
  return { kind: 'folder', target: name, text: shell, app: 'File Explorer' };
}
/** The control kind a trailing word names: "tab" → TabItem, "button" → Button, "link" → Hyperlink, "menu" → MenuItem. */
function kindRole(s: string): RegExp | undefined {
  const w = /\s(tab|button|link|menu)(?:-?(?:a|ai|ah))?$/i.exec(s.trim())?.[1]?.toLowerCase();
  return w === 'tab' ? /^TabItem$/ : w === 'button' ? /^(?:Button|SplitButton)$/ : w === 'link' ? /^Hyperlink$/ : w === 'menu' ? /^(?:MenuItem|Menu|Button|SplitButton)$/ : undefined;
}
/** The control a suggestion acts on, as it was when the suggestion was made: checked again before it runs (`staleTarget`). */
export interface TargetRef { id: string; name: string; rect: [number, number, number, number]; x: number; y: number }
export interface Candidate { line: string; why: string; score: number; el?: number; target?: TargetRef }
export interface ResolveInput {
  /** The instruction being worked on now (the newest live segment), in the person's words. */
  instruction: string;
  elements: UiElement[];
  active: WindowInfo | null;
  /** The page address when known (TaskContext.app.url). */
  url?: string;
  /** Canvas strokes and fill clicks already done in this window in this task (ledger keys without the window). */
  drawn?: string[];
  /** Texts SPIDY typed in this task (ledger text keys): text already in a field counts as done only when SPIDY typed it. */
  typed?: string[];
  /** Texts SPIDY tried to type in this task, confirmed or not: after any try, Notepad gets no further new tab. */
  tried?: string[];
  /** Video titles already played in this task (TaskContext.played()). */
  played?: string[];
  /** The channel named earlier in this task, for "last video" and "vera video" on its pages. */
  channel?: string;
  /** Controls that may be offered: by default the ones Qwen sees (prompt.ts `listed`). */
  visible?: number[];
}
export interface Resolution { intent: Intent; candidates: Candidate[]; /** The screen already shows the result: done is offered first. */ satisfied?: string;
  /** The screen does not say which one was meant: the only suggestion is this question (an `ask` line). */ clarify?: string }

// ------------------------------------------------------------------ intent from the person's words (Tanglish, English)
/** "this paragraph: X", "the following text: X", "these words - X": the text is X (head-to-head set 2, 31 Dec: SPIDY typed the label too). */
const EDIT_TEXT = /\b(?:correct|fix|check|clean\s+up)\b.{0,40}\b(?:spelling|spellings|grammar|typos?|mistakes?|errors?|punctuation)\b|\b(?:proofread|rephrase|reword|summari[sz]e|translate)\b|\brewrite\b(?!.{0,20}\bfile\b)|\bmake\s+(?:it|the\s+text|this(?:\s+text)?)\s+(?:more\s+)?(?:formal|polite|shorter|longer|simpler|professional|friendly|clear(?:er)?)\b|\bspelling\s+(?:mistake\s+)?(?:correct|sari)\s*pannu/i;
/** The sentence's own full stop is not typed ("type Hello World."), unless the text has several sentences (a paragraph keeps its last full stop). */
const endStop = (t: string) => (/[.!?]\s+\S/.test(t) ? t : t.replace(/(?<![.!?])\.$/, ''));
const lead = (t: string) => t.replace(/^\s*(?:(?:this|the|these|following|below)\s+)*(?:following\s+)?(?:paragraph|text|sentence|line|lines|words?|message|note|passage)\s*(?::|-|–)\s*/i, '');
const POLITE = /\s+(?:pannu|pannunga|pannidu|panniru|panni\s+kudu|pannu\s+da|pannu\s+pa|please|da|pa|ma|podu|podunga|kudu|பண்ணு|பண்ணுங்க)\s*$/iu;
const clean = (t: string) => stripWake(t).replace(/^(?:ok(?:ay)?|sari|seri|now|then|apram|appuram|and|also|please|ippo)[,\s]+/gi, '').replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim();
const OPEN_VERB = '(?:open|launch|start|ஓபன்|திற)';
const PLAY_VERB = '(?:play|open|podu|paaru|watch|start|ஓபன்|ப்ளே|பிளே|போடு)';
const LATEST = /\b(?:last|latest|recent|newest|new|pudhu|puthu|kadaisi|kadasi|lateset)\s+(?:uploaded\s+)?video\b|\bvideo\s+(?:latest|last)\b|\bலேட்டஸ்ட்\s+வீடியோ|\bகடைசி\s+வீடியோ/iu;
const ANOTHER = /\b(?:vera|veru|another|other|different|next|innoru|inoru|adutha|aduththa|மற்ற|வேற)\s+(?:oru\s+)?video\b/iu;
const QUESTION = /\?\s*$|(?<![\p{L}])(?:enna|enga|eppadi|evlo|edhu|yaaru|where|what|how|which|why|who|when|is there|are there)(?![\p{L}])|என்ன|எங்க|எது|யார்/iu;
const ORDINAL: Record<string, number> = { first: 1, '1st': 1, mudhal: 1, modhal: 1, mudal: 1, onnavathu: 1, second: 2, '2nd': 2, rendavathu: 2, irandavathu: 2, randavathu: 2, third: 3, '3rd': 3, moonavathu: 3, munavathu: 3, fourth: 4, '4th': 4, naalavathu: 4, nalavathu: 4, fifth: 5, '5th': 5, anjavathu: 5, ainthavathu: 5 };
const NTH = new RegExp(`(?:^|\\s)(${Object.keys(ORDINAL).join('|')}|[1-9](?:st|nd|rd|th)?)\\s+(?:search\\s+)?(result|video|channel|link)s?\\b`, 'i');
const strip = (s: string) => s.replace(/^(?:the|a|an|my|on|that|this|andha|indha)\s+/i, '').replace(/\s+(?:button|link|tab|option|menu|icon|section|heading|file|folder|item|entry|la|le|il|mela|mel)$/i, '').replace(/^["“']|["”']$/g, '').trim();

const DRAW = /\b(?:draw|paint|sketch|make|varai|varaiyu|varainthu)\s+(?:me\s+)?(?:a|an|one|oru)?\s*(?:simple\s+|small\s+|big\s+|chinna\s+|periya\s+)?(rectangle|square|box|circle|oval|ellipse|line|triangle|house|home|veedu)\b|\b(?:oru\s+)?(rectangle|square|circle|oval|triangle|line|house|veedu)\s+(?:varai|varaiyu|draw\s+pannu)\b/i;
const SHAPE: Record<string, string> = { square: 'rectangle', box: 'rectangle', oval: 'circle', ellipse: 'circle', home: 'house', veedu: 'house' };
export function parseIntent(raw: string): Intent {
  const t = clean(raw), low = t.toLowerCase(), base = t.replace(POLITE, '').trim();
  if (!t) return { kind: 'unknown' };
  { const bi = browserIntent(base) ?? calcIntent(base) ?? folderIntent(base); if (bi) return bi; }
  // "Open Paint and draw a sunset over mountains with a lake and a tree": a composed landscape (drawing.ts composeScene).
  if (/\b(?:draw|paint|sketch|varai)\b/i.test(low) && !/\b(?:house|home|veedu)\b/i.test(low) && composeScene(low)) { const o = /^(?:open|start|launch)\s+(.+?)\s*(?:,|\band\b|\bthen\b)/i.exec(base); return { kind: 'draw', target: 'scene', text: low, ...(o ? { app: EARLY_APPS[o[1].toLowerCase()] ?? named(strip(o[1])).app } : {}) }; }
  // "draw a rectangle", "Open Paint and draw a house", "oru circle varai": a shape on a drawing canvas (Skydive L05 parity).
  const dr = DRAW.exec(low), shape = dr && (dr[1] ?? dr[2]);
  if (shape) { const o = /^(?:open|start|launch)\s+(.+?)\s*(?:,|\band\b|\bthen\b)/i.exec(base), app = o ? named(strip(o[1])).app : undefined; return { kind: 'draw', target: SHAPE[shape] ?? shape, ...((SHAPE[shape] ?? shape) === 'house' ? { text: low } : {}), ...(app ? { app } : {}) }; }
  // "first result open pannu", "open the second video", "rendavathu video play pannu", "3rd result click pannu"
  const nth = NTH.exec(low);
  if (nth) { const n = ORDINAL[nth[1]] ?? (Number.parseInt(nth[1], 10) || 1); return { kind: 'nth_result', n, of: /channel/.test(nth[2]) ? 'channel' : /video/.test(nth[2]) ? 'video' : 'any' }; }
  if (ANOTHER.test(low)) return { kind: 'another_video' };
  if (LATEST.test(low)) return { kind: 'latest_video' };
  // "AI with Thiru channel open pannu", "open the AI with Thiru channel", "AI with Thiru channel-ku po"
  let m = /^(?:open|go to|show)\s+(?:the\s+)?(.+?)\s+(?:youtube\s+)?channel\b/i.exec(base) ?? /^(.+?)\s+(?:youtube\s+)?channel(?:-?(?:a|ai|ku|kku))?\s*(?:open|po|poo|kaattu|paaru|ku\s+po|ஓபன்)?$/i.exec(base);
  if (m) return { kind: 'channel', target: strip(m[1]) };
  if (/^(?:(?:the\s+|indha\s+|andha\s+)?video(?:-?(?:a|ai|ah))?\s+)?(?:pause|nirutthu|niruthu|stop\s+the\s+video)$|^pause\s+(?:the\s+)?video$/i.test(base)) return { kind: 'click', target: 'Pause', text: 'k' };
  // "Correct the spelling mistakes in spelling.txt", "fix the grammar", "rewrite this more formally", "translate it to Tamil":
  // the open document's own text is edited (orchestrator.ts editText), whatever the app (head-to-head set 2, 31 Dec).
  if (EDIT_TEXT.test(low)) return { kind: 'edit_text', text: t };
  if (QUESTION.test(t)) return { kind: 'question', text: t };
  if (/^(?:save|save\s+(?:this|the)\s+(?:file|document|sheet))$|^(?:file|idha|indha file)\s+save$/i.test(base) || /^save(?:\s+it)?$/i.test(base)) return { kind: 'save' };
  m = /^(?:scroll\s+(down|up)|(keela|kizhe|keezha|kila|down|mela|mele|up)\s+scroll|scroll)$/i.exec(base);
  if (m) return { kind: 'scroll', dir: /up|mel/i.test(m[1] ?? m[2] ?? 'down') ? 'up' : 'down' };
  // "B2 la 500 type pannu", "type 500 in B2"
  m = /^([a-z]{1,2}[0-9]{1,5})\s*(?:-?la|-?le|cell\s*la|il)\s+(.+?)\s+(?:type|ezhudhu|podu|enter)$/i.exec(base) ?? /^(?:type|enter|write|put)\s+(.+?)\s+in(?:to)?\s+(?:cell\s+)?([a-z]{1,2}[0-9]{1,5})$/i.exec(base);
  if (m) { const [cell, text] = /^[a-z]{1,2}\d/i.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]]; return { kind: 'cell', target: cell.toUpperCase(), text: text.replace(/^["“']|["”']$/g, '') }; }
  // "hello world nu type pannu", "type hello world"
  // "Open Notepad and type Hello World.": the app first, then exactly those words (qwen-agent test 5, 30 Dec: left to the
  // model, it typed "Hello, world!"). The sentence's own full stop is not part of the text; quotes keep text exact.
  const ot = /^(?:open|start|launch)\s+(.+?)\s*(?:,|\band\b|\bthen\b)\s*(?:then\s+)?(?:type|write)(?:\s*:\s*|\s+)(.+)$/i.exec(base); // \"type: X\" too (head-to-head, 30 Dec)
  if (ot) { const app = named(strip(ot[1])); const quoted = /^["“'](.*)["”']\.?$/.exec(lead(ot[2]).trim()); if (app.kind === 'open_app' || app.kind === 'click') return { kind: 'type', text: quoted ? quoted[1] : endStop(lead(ot[2]).trim() + (/[.!?]\s+\S/.test(ot[2]) ? (/[.!?]+$/.exec(raw.trim())?.[0] ?? '') : '')), app: app.app }; }
  m = /^(.+?)\s*(?:-?(?:nu|endru|apdinu|nnu))\s+(?:type|ezhudhu|eluthu|adi)$/i.exec(base) ?? /^(?:type|write)(?:\s*:\s*|\s+)(.+)$/i.exec(base) ?? /^(.+?)\s+type$/i.exec(base);
  if (m) return { kind: 'type', text: lead(m[1]).replace(/^["“']|["”']$/g, '') };
  // "Chennai weather search pannu", "search for Chennai weather", "YouTube la Chennai search pannu"
  // "Open Chrome and search for Python documentation": the app first, then the search in it (qwen-agent test 6, GB-13).
  const os = /^(?:open|start|launch)\s+(.+?)\s*(?:,|\band\b|\bthen\b)\s*(?:then\s+)?(?:search\s+for|search|look\s+up|google)\s+(.+?)[.!]?$/i.exec(base);
  if (os) { const app = named(strip(os[1])); if (app.kind === 'open_app' || app.kind === 'click') return { kind: 'search', text: os[2], app: app.app }; }
  m = /^(?:search\s+for|search|find|look\s+up)\s+(.+)$/i.exec(base) ?? /^(?:.+?\s+(?:la|le|il)\s+)?(.+?)\s*(?:-?(?:nu|a|ai))?\s+(?:search|thedu|thedi\s+paaru|google)$/i.exec(base);
  if (m) return { kind: 'search', text: m[1] };
  // "Subscribe click pannu", "click the Sign in button", "Videos tab-a click pannu", "Sign in button press pannu"
  m = /^(?:click|press|tap|select)\s+(?:on\s+)?(.+)$/i.exec(base) ?? /^(.+?)\s*(?:-?(?:a|ai|ah|ya|va))?\s+(?:click|press|tap|select|amukku|thattu)$/i.exec(base);
  if (m) { const role = kindRole(m[1]); return { kind: 'click', target: strip(m[1]), ...(role ? { role } : {}) }; }
  // "Chrome open pannu", "YouTube open pannu", "open Notepad", "<video title> play pannu"
  // "I want to jot something down, could you bring up the Notepad app?": a known app asked for politely, after other words.
  const polite = /(?:^|[,.;!?]\s*|\b(?:please|could you|can you|would you)\s+)(?:bring up|pull up|fire up|open|launch|start)\s+(?:the\s+|my\s+)?([\w .+-]{2,40}?)(?:\s+app)?\s*[?.!]*$/i.exec(base);
  if (polite) { const a = named(strip(polite[1])); if (a.kind === 'open_app') return a; }
  m = new RegExp(`^(?:${OPEN_VERB}|go\\s+to)\\s+(?:the\\s+)?(.+?)(?:\\s+(?:app|website|site|page))?$`, 'iu').exec(base) ?? new RegExp(`^(.+?)(?:-?(?:a|ah|ai|ku|kku))?\\s*(?:${OPEN_VERB}|po|poo|ku\\s+po)$`, 'iu').exec(base);
  if (m) {
    // The Tanglish object ending ("YouTube-a open") is optional, so "Wikipedia open" also reads as "Wikipedi" + "-a": the
    // whole word wins when it names a known app or site.
    const whole = new RegExp(`^(.+?)\\s*(?:${OPEN_VERB}|po|poo|ku\\s+po)$`, 'iu').exec(base), a = named(strip(m[1]), true);
    if (whole && whole[1] !== m[1]) { const b = named(strip(whole[1]), true); if (b.kind !== 'click' && a.kind === 'click') return b; }
    const role = a.kind === 'click' ? kindRole(m[1]) : undefined;
    return role ? { ...a, role } : a;
  }
  m = new RegExp(`^(.+?)\\s+(?:video\\s+)?${PLAY_VERB}$`, 'iu').exec(base) ?? /^play\s+(.+)$/i.exec(base);
  if (m) return { kind: 'play_named', target: strip(m[1].replace(/\s+video$/i, '')) };
  return { kind: 'unknown' };
}
function named(name: string, open = false): Intent {
  const k = name.toLowerCase();
  if (EARLY_SITES[k]) return { kind: 'go_site', target: name, site: EARLY_SITES[k] };
  if (EARLY_APPS[k]) return { kind: 'open_app', target: name, app: EARLY_APPS[k] };
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(k)) return { kind: 'go_site', target: name, site: k };
  // Not a known app or site: on screen it may be a control (a tab, a menu, a link, a file) of the same name.
  return { kind: 'click', target: name, app: name, ...(open ? { open: true } : {}) };
}

// ------------------------------------------------------------------ matching names
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tokens = (s: string) => norm(s).split(' ').filter((w) => w.length > 1 || /\d/.test(w));
/** 0..1: how well an element name matches the words. 1 = the same words; containment and word overlap count less. */
export function nameScore(name: string, want: string): number {
  const a = norm(name), b = norm(want); if (!a || !b) return 0;
  if (a === b) return 1;
  // Spacing and handles: "aiwiththiru", "@AIwithThiru", "A I with Thiru" are the same name as "AI with Thiru".
  const ca = a.replace(/ /g, ''), cb = b.replace(/ /g, '');
  if (ca === cb) return 0.97;
  if (a.startsWith(b + ' ') || a.endsWith(' ' + b)) return 0.92;
  if (` ${a} `.includes(` ${b} `)) return 0.85;
  // One word of the name is the whole wanted name without spaces ("@aiwiththiru 25K subscribers").
  if (cb.length >= 5 && a.split(' ').includes(cb)) return 0.88;
  // A letter off (speech recognition: "AI with Tiru"): close enough on names of 6+ letters, below an exact one.
  if (cb.length >= 6 && Math.abs(ca.length - cb.length) <= 2 && 1 - editDistance(ca, cb) / Math.max(ca.length, cb.length) >= 0.88) return 0.86;
  // Two letters off on a long name (typed "AI with Thuri" for "AI with Thiru": head-to-head set 2, 31 Dec; Skydive found it).
  if (cb.length >= 10 && Math.abs(ca.length - cb.length) <= 2 && editDistance(ca, cb) <= 2) return 0.84;
  const ta = new Set(tokens(a)), tb = tokens(b); if (!tb.length) return 0;
  // A word with the same letters in another order, or one letter off, is the same word (typos, speech recognition).
  const sorted = (w: string) => [...w].sort().join(''), near = (x: string, w: string) => x.length >= 4 && w.length >= 4 && Math.abs(x.length - w.length) <= 1 && (sorted(x) === sorted(w) || editDistance(x, w) <= 1);
  const hit = tb.filter((w) => ta.has(w) || [...ta].some((x) => (x.length > 3 && (x.startsWith(w) || w.startsWith(x))) || near(x, w))).length;
  const r = hit / tb.length; return r === 1 ? 0.8 : r >= 0.6 ? 0.5 * r : 0;
}
/** The whole name, spacing aside, a letter off (6+ letters) or two letters off (10+ letters): a typo, never extra words. */
export function nearlySame(name: string, want: string): boolean {
  const ca = norm(name).replace(/ /g, ''), cb = norm(want).replace(/ /g, ''); if (!ca || !cb) return false; if (ca === cb) return true;
  const d = editDistance(ca, cb); return (cb.length >= 6 && d <= 1) || (cb.length >= 10 && d <= 2);
}
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[b.length];
}

// ------------------------------------------------------------------ is the target really there to act on?
const center = (r: [number, number, number, number]) => ({ x: Math.round(r[0] + r[2] / 2), y: Math.round(r[1] + r[3] / 2) });
/**
 * Why a control cannot be the target now, or null when it can: it must be usable (enabled, not a password field, a real
 * box) and on screen, its box centre inside the active window (a page's controls below the fold are listed by UI
 * Automation with their off-screen positions; clicking there hits something else).
 */
export function targetCheck(e: UiElement | undefined, active: WindowInfo | null): string | null {
  if (!e) return 'not on this screen';
  if (e.enabled === false) return 'disabled'; if (e.password) return 'a password field';
  const [x, y, w, h] = e.rect; if (!(w > 1 && h > 1) || ![x, y, w, h].every(Number.isFinite)) return 'has no box on screen';
  if (active && active.rect[2] > 0 && active.rect[3] > 0) {
    const c = center(e.rect), [ax, ay, aw, ah] = active.rect, pad = 4;
    if (c.x < ax - pad || c.y < ay - pad || c.x > ax + aw + pad || c.y > ay + ah + pad) return 'outside the active window (scrolled out of view)';
  }
  return null;
}
const refOf = (e: UiElement): TargetRef => ({ id: e.id, name: e.name, rect: [...e.rect] as TargetRef['rect'], ...center(e.rect) });
/**
 * The orchestrator's check right before a suggested click runs on a newer observation: null when the same control (same id
 * and name) is still there with its centre within 24 px; otherwise why it is stale. `now` is the newer element list.
 */
export function staleTarget(t: TargetRef, now: UiElement[], active: WindowInfo | null = null): string | null {
  const e = now.find((x) => x.id === t.id) ?? now.find((x) => x.name === t.name && Math.abs(center(x.rect).x - t.x) <= 24 && Math.abs(center(x.rect).y - t.y) <= 24);
  if (!e) return `“${t.name.slice(0, 60)}” is no longer on the screen`;
  if (e.name !== t.name) return `the control changed from “${t.name.slice(0, 40)}” to “${e.name.slice(0, 40)}”`;
  const c = center(e.rect); if (Math.abs(c.x - t.x) > 24 || Math.abs(c.y - t.y) > 24) return `“${t.name.slice(0, 60)}” moved`;
  return targetCheck(e, active);
}

const RISKY = /\b(?:send|delete|remove|buy|pay|purchase|order|post|publish|sign out|log ?out|uninstall|format|transfer|checkout|unsubscribe)\b/i;
const usable = (e: UiElement | undefined) => !!e && e.enabled !== false && !e.password && e.rect[2] > 1 && e.rect[3] > 1;
const q = (s: string, max = 80) => `"${s.replace(/"/g, "'").replace(/\s+/g, ' ').trim().slice(0, max)}"`;
const title = (w: WindowInfo | null) => (w?.title ?? '').replace(/\s+-\s+(?:Google Chrome|Microsoft\u200b? Edge|Mozilla Firefox|Brave)$/i, '').trim();
const isBrowser = (w: WindowInfo | null) => !!w && /^(?:chrome|msedge|firefox|brave|opera|vivaldi)$/i.test(w.process);
const onYouTube = (x: ResolveInput) => /youtube\.com/i.test(x.url ?? '') || /- YouTube$/i.test(title(x.active)) || /^YouTube$/i.test(title(x.active));

// ------------------------------------------------------------------ YouTube page shapes (from real UIA captures, see docs/PLANNER_ACCURACY_REPORT.md)
const AGE = /^(?:streamed\s+|premiered\s+)?(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i;
const AGE_IN = /(?:streamed\s+|premiered\s+)?(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i;
const UNIT: Record<string, number> = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
/** Seconds since upload from "10 days ago" (also inside a longer name); null when there is none. */
export function ageSeconds(s: string): number | null { const m = AGE_IN.exec(s); return m ? +m[1] * UNIT[m[2].toLowerCase()] : null; }
const isWatchUrl = (v?: string) => !!v && /youtube\.com\/watch\?v=|^\/watch\?v=/i.test(v);
const isShortsUrl = (v?: string) => !!v && /\/shorts\//i.test(v);
/** A video tile's title link: a hyperlink to a watch page, or (no URL known) a named link followed by its age text. */
export interface VideoTile { el: number; name: string; age: number | null; url?: string; /** marked Sponsored / Ad */ ad?: boolean; /** the channel named on the tile ("by X", or its channel link) */ by?: string }
const isChannelUrl = (v?: string) => !!v && !/#$/.test(v) && /(?:youtube\.com)?\/(?:@[\w.-]+|channel\/[\w-]+|c\/[\w.-]+|user\/[\w.-]+)(?:[/?#]|$)/i.test(v) && !/\/watch\?|\/shorts\//i.test(v);
export function videoTiles(els: UiElement[]): VideoTile[] {
  const out: VideoTile[] = [], seen = new Set<string>();
  els.forEach((e, i) => {
    if (e.role !== 'Hyperlink' || !usable(e) || e.name.trim().length < 4) return;
    const url = e.value, watch = isWatchUrl(url);
    if (url && !watch) return; if (isShortsUrl(url)) return;
    // The age is in the link's own name ("Title by Channel 1,234 views 10 days ago 12 minutes") or in a Text right after it.
    let age = ageSeconds(e.name), ad = false, by = /\s+by\s+(.+?)(?:\s+[\d.,]+[KMB]?\s+views\b|\s+\d+\s+(?:second|minute|hour|day|week|month|year)s?\s+ago|$)/i.exec(e.name)?.[1];
    for (let j = i + 1; j < Math.min(els.length, i + 8); j++) {
      const n = els[j].name.trim(); if (els[j].role === 'Hyperlink' && isWatchUrl(els[j].value) && els[j].name !== e.name) break;
      const a = AGE.exec(n); if (a && age === null) age = +a[1] * UNIT[a[2].toLowerCase()];
      if (/^(?:sponsored|ad|ad\s*[·•].*)$/i.test(n)) ad = true;
      if (!by && els[j].role === 'Hyperlink' && isChannelUrl(els[j].value) && n) by = n;
    }
    if (!watch && age === null) return;
    // Thumbnails and titles are two links to the same video: keep the one with the title (the longer name).
    const key = url ? url.replace(/&.*$/, '') : norm(e.name);
    if (seen.has(key)) { const k = out.findIndex((t) => (t.url ?? '').replace(/&.*$/, '') === key); if (k >= 0 && e.name.length > out[k].name.length) out[k] = { ...out[k], el: i, name: e.name, age: age ?? out[k].age, url, ad: out[k].ad || ad, by: out[k].by ?? by }; return; }
    seen.add(key); out.push({ el: i, name: e.name, age, ...(url ? { url } : {}), ...(ad ? { ad } : {}), ...(by ? { by } : {}) });
  });
  // A link whose whole name is its duration or its age ("12:41", "3 days ago") is not a title: the title link is listed too.
  return out.filter((t) => (!/^\d+:\d+/.test(t.name.trim()) || t.name.length > 12) && videoName(t).replace(/[^\p{L}\p{N}]+/gu, '').length >= 3);
}
const videoName = (t: VideoTile) => t.name.replace(/\s+by\s+.+$/i, '').replace(AGE_IN, '').trim();

/**
 * A channel on the screen: a channel result card, the channel name under a video, a subscription entry. `key` is the
 * channel's identity (`youtube.com/@handle` or `/channel/<id>` from its link or a shown handle; `name:<words>` when the
 * screen gives neither). `card`: subscriber count or @handle next to it, i.e. a channel result rather than a video byline.
 */
export interface ChannelHit { el: number; name: string; score: number; key: string; handle?: string; card: boolean; byUrl: boolean }
/** The display name of a channel link without its handle, subscriber or video counts ("AI with Thiru @aiwiththiru • 25K subscribers"). */
const channelName = (s: string) => s.replace(/@[\w.-]+/g, ' ').replace(/[\d.,]+\s*[KMBL]?\s+(?:subscribers?|videos?)\b/gi, ' ').replace(/\bverified\b/gi, ' ').replace(/[•·|]/g, ' ').replace(/\s+/g, ' ').trim();
/** A channel name matches from 0.84: two letters off on a long name ("AI with Thuri" typed for "AI with Thiru") still finds it; an exact one ranks first. */
const CHANNEL_MATCH = 0.84;
const channelKey = (url?: string, handle?: string) => { const m = url ? /(?:youtube\.com)?\/(@[\w.-]+|channel\/[\w-]+|c\/[\w.-]+|user\/[\w.-]+)/i.exec(url) : null; return m ? `youtube.com/${m[1].toLowerCase()}` : handle ? `youtube.com/${handle.toLowerCase()}` : ''; };
/** A browser's own suggestion list over the page (address bar history and search suggestions): never a page result. */
const BROWSER_SUGGESTION = /\blocation from history\b|\bpress tab then enter\b|\bsearch suggestion\b|\bsearch, \d+ of \d+$|, \d+ of \d+$/i;
/** The top edge of the web page in a browser window (its Document control), or null when the screen shows none. */
function pageTop(els: UiElement[]): number | null { const d = els.find((e) => e.role === 'Document' && /^https?:/i.test(e.value ?? '') && e.rect[3] > 100); return d ? d.rect[1] : null; }
export function channelHits(els: UiElement[], want: string, offer?: Set<number>): ChannelHit[] {
  const tileEls = new Set(videoTiles(els).map((t) => t.el)), hits: ChannelHit[] = [], top = pageTop(els);
  els.forEach((e, i) => {
    // The browser's own toolbar (address bar suggestions such as "AI with Thuri search, 1 of 3") is not the page (set 2, 31 Dec).
    if (top !== null && e.rect[1] + e.rect[3] <= top) return;
    if (BROWSER_SUGGESTION.test(e.name)) return;
    // A nameless link (the avatar) goes to the same channel as the named one beside it: the named one is the target.
    if ((offer && !offer.has(i)) || !usable(e) || !e.name.trim() || !/^(?:Hyperlink|ListItem|Button|TreeItem)$/.test(e.role) || RISKY.test(e.name) || tileEls.has(i)) return;
    const v = e.value; if (v && (isWatchUrl(v) || isShortsUrl(v) || (/^(?:https?:|\/)/i.test(v) && !isChannelUrl(v)))) return;
    let card = /\bsubscribers?\b/i.test(e.name), handle = /(?:^|\s)(@[\w.-]{3,})/.exec(e.name)?.[1]; const ownHandle = !!handle;
    for (let j = i + 1; j < Math.min(els.length, i + 7); j++) {
      const n = els[j].name.trim(); if (els[j].role === 'Hyperlink' && (isWatchUrl(els[j].value) || (isChannelUrl(els[j].value) && channelKey(els[j].value) !== channelKey(v)))) break;
      if (/\bsubscribers?\b/i.test(n)) card = true; const h = /^(@[\w.-]{3,})(?:\s|$)/.exec(n)?.[1]; if (h && !handle) { handle = h; card = true; }
    }
    // A handle in the text beside a control names the control only when the control itself links to a channel or carries the
    // handle (set 2, 31 Dec: the sidebar "You" button sat next to the channel page's "@AI_with_Thiru" and was taken for it).
    const shown = channelName(e.name), s = Math.max(nameScore(shown, want), handle && (ownHandle || isChannelUrl(v)) ? nameScore(handle, want) : 0); if (s < CHANNEL_MATCH) return;
    const key = channelKey(v, handle) || `name:${norm(shown)}`;
    hits.push({ el: i, name: shown || e.name, score: s, key, ...(handle ? { handle } : {}), card, byUrl: isChannelUrl(v) });
  });
  // One entry per channel: its best-matching control, a result card before a byline. A control with no address or handle is
  // taken to be a channel that is also listed with one under the same name.
  const by = new Map<string, ChannelHit>();
  for (const h of hits) { const o = by.get(h.key); if (!o || h.score > o.score || (h.score === o.score && h.card && !o.card)) by.set(h.key, { ...h, card: h.card || !!o?.card }); }
  const ided = [...by.values()].filter((h) => !h.key.startsWith('name:'));
  const out = [...by.values()].filter((h) => !h.key.startsWith('name:') || !ided.some((g) => norm(g.name) === norm(h.name)));
  const weight = (h: ChannelHit) => h.score * (h.byUrl ? 1 : h.card ? 0.97 : 0.9);
  return out.sort((a, b) => weight(b) - weight(a) || a.el - b.el);
}

/** Channel result cards in screen order (a channel link with a subscriber count or @handle by it), one per channel. */
export function allChannelCards(els: UiElement[], offer?: Set<number>): number[] {
  const seen = new Set<string>(), out: number[] = [], tiles = new Set(videoTiles(els).map((t) => t.el));
  els.forEach((e, i) => {
    if ((offer && !offer.has(i)) || !usable(e) || !e.name.trim() || e.role !== 'Hyperlink' || tiles.has(i) || !isChannelUrl(e.value)) return;
    let card = /\bsubscribers?\b/i.test(e.name);
    for (let j = i + 1; !card && j < Math.min(els.length, i + 7); j++) { if (els[j].role === 'Hyperlink' && els[j].value !== e.value) break; card = /\bsubscribers?\b|^@[\w.-]{3,}$/i.test(els[j].name.trim()); }
    const k = channelKey(e.value); if (card && !seen.has(k)) { seen.add(k); out.push(i); }
  });
  return out;
}

// ------------------------------------------------------------------ the resolvers
/**
 * Several steps in one instruction ("Open YouTube and go to the AI with Thuri channel and play the latest video"): split
 * before each verb that starts a known step. Pairs that one intent already handles whole ("open X and type / search /
 * draw / calculate / go to a folder") stay one step. Head-to-head set 2, 31 Dec: the whole sentence read as only "play the
 * latest video", so SPIDY never reached the channel.
 */
const STEP_SPLIT = /\s*(?:,\s*(?:and\s+)?(?:then\s+)?|;\s*|\s+and\s+then\s+|\s+then\s+|\s+and\s+)(?=(?:go|open|play|search|click|type|write|draw|close|switch|press|scroll|save|start|launch|find|watch|show)\b)/i;
export function steps(t: string): string[] {
  const parts = t.split(STEP_SPLIT).map((p) => p.trim().replace(/[.!]+$/, '')).filter(Boolean);
  if (parts.length < 2) return [t];
  const whole = parseIntent(t);
  if (parts.length === 2 && whole.app && ['type', 'search', 'draw', 'calc', 'folder'].includes(whole.kind)) return [t];
  if (whole.kind === 'type') return [t]; // a text to type may itself contain "and go …"
  return parts.map((p, i) => parseIntent(p).kind === 'unknown' && i > 0 ? null : p).every(Boolean) ? parts : [t];
}
/** The first step (from `from` on) whose result is not on the screen yet. Earlier steps are never offered again. */
export function resolveSteps(x: ResolveInput, from = 0): Resolution & { step: number; steps: number } {
  const all = steps(x.instruction);
  if (all.length < 2) return { ...resolve(x), step: 0, steps: 1 };
  const channel = all.map((p) => parseIntent(p)).find((i) => i.kind === 'channel')?.target ?? x.channel;
  for (let k = Math.min(from, all.length - 1); k < all.length; k++) {
    const r = resolve({ ...x, instruction: all[k], ...(channel ? { channel } : {}) });
    if (r.satisfied && k < all.length - 1) continue;
    return { ...r, step: k, steps: all.length };
  }
  return { ...resolve({ ...x, instruction: all.at(-1)! }), step: all.length - 1, steps: all.length };
}
export function resolve(x: ResolveInput): Resolution {
  const intent = parseIntent(x.instruction), els = x.elements, cands: Candidate[] = [];
  const offer = new Set(x.visible ?? els.map((_, i) => i));
  const add = (line: string, why: string, score: number, el?: number) => {
    if (el !== undefined && (!offer.has(el) || !usable(els[el]) || targetCheck(els[el], x.active))) return;
    if (!line.split('\n').every((l) => parseLine(l))) return;
    if (!cands.some((c) => c.line === line)) cands.push({ line, why, score, ...(el !== undefined ? { el, target: refOf(els[el]) } : {}) });
  };
  const label = (i: number) => `${els[i].role} ${q(els[i].name)}`;
  const best = (want: string, roles?: RegExp, min = 0.8) => els.map((e, i) => ({ i, s: roles && !roles.test(e.role) ? 0 : nameScore(e.name, want) })).filter((r) => r.s >= min && offer.has(r.i) && usable(els[r.i]) && !RISKY.test(els[r.i].name)).sort((a, b) => b.s - a.s || roleRank(els[a.i].role) - roleRank(els[b.i].role) || a.i - b.i);
  const winTitle = title(x.active), lowTitle = winTitle.toLowerCase(), pageTitle = winTitle.replace(/\s+-\s+YouTube$/i, '');
  const onScreen = (i: number) => !targetCheck(els[i], x.active);
  /** A target scrolled out of view: scroll toward it instead of clicking where it is not. */
  const scrollTo = (i: number, why: string, score: number) => { const c = center(els[i].rect), top = x.active?.rect[1] ?? 0; add(`scroll ${c.y < top ? 'up' : 'down'} ${c.y < top ? 5 : 3}`, `${label(i)} ${why} but is out of view`, score); };
  let satisfied: string | undefined, clarify: string | undefined;
  /** Channel links for a name; two different channels matching equally well → a question instead of a click. */
  const channelStep = (name: string, score: number, why: string): boolean => {
    const hits = channelHits(els, name, offer).filter((h) => usable(els[h.el]));
    if (!hits.length) return false;
    const [a, b] = hits, w = (h: ChannelHit) => h.score;
    if (b && Math.abs(w(a) - w(b)) < 0.03 && !a.key.startsWith('name:') && !b.key.startsWith('name:') && a.key !== b.key) {
      const tag = (h: ChannelHit) => `${h.name}${h.handle ? ` (${h.handle})` : h.key.startsWith('youtube.com/') ? ` (${h.key.slice(12)})` : ''}`;
      clarify = `Two channels match "${name}": ${tag(a)} and ${tag(b)}. Which one?`;
      add(`ask ${q(`Which channel do you mean: ${tag(a)} or ${tag(b)}?`, 200)}`, 'two channels on the screen match the name equally well', 1);
      return true;
    }
    const n0 = cands.length;
    for (const h of hits.slice(0, 1)) { if (onScreen(h.el)) add(`click #${h.el}`, `${label(h.el)} is the channel${h.card ? ' result' : ' link'}${h.handle ? ` ${h.handle}` : ''}${why}`, score * h.score * (h.card || h.byUrl ? 1 : 0.95), h.el); else scrollTo(h.el, 'is the channel', score * 0.7); }
    return cands.length > n0;
  };

  switch (intent.kind) {
    case 'open_app': {
      const app = intent.app!, front = x.active && (new RegExp(`\\b${app.split(' ')[0]}\\b`, 'i').test(x.active.title) || x.active.process.toLowerCase().includes(app.toLowerCase().split(' ')[0]));
      if (front) { satisfied = `${app} is open`; add(`done "${app} is open"`, `${app} is already in front`, 1); }
      else add(`open "${app}"`, `${app} is an app`, 0.95);
      break;
    }
    case 'go_site': {
      const site = intent.site!, host = site.split('/')[0].replace(/^www\./, ''), word = host.split('.')[0];
      if ((x.url && x.url.includes(host)) || (lowTitle && new RegExp(`(^|\\W)${word}($|\\W)`, 'i').test(lowTitle) && isBrowser(x.active))) { satisfied = `${intent.target} is open`; add(`done "${intent.target} is open"`, `the window shows ${winTitle}`, 1); }
      else if (intent.newTab && isBrowser(x.active)) add(`press ctrl+t\ngo "${site}"`, `a new tab, then ${intent.target}`, 0.95);
      else add(`go "${site}"`, `${intent.target} is the site ${site}`, 0.95);
      break;
    }
    case 'calc': {
      if (!/calculator/i.test(`${x.active?.process ?? ''} ${x.active?.title ?? ''}`)) { add('open "Calculator"', 'the sum is done in Calculator', 0.95); break; }
      const v = calcValue(intent.text!), shown = v === null ? '' : v.toLocaleString('en-US', { maximumFractionDigits: 9 });
      // Escape clears an earlier sum; the keys are the ones Calculator takes from the keyboard; = shows the result.
      add(`press escape\ntype ${q(`${intent.text}=`)}${shown ? `\ndone ${q(`${intent.target} = ${shown}`)}` : ''}`, 'Calculator takes the sum from the keyboard', 0.95);
      break;
    }
    case 'folder': {
      const inExplorer = /^explorer$/i.test(x.active?.process ?? '') && !!x.active?.title.trim();
      if (!inExplorer) { add('open "File Explorer"', 'folders open in File Explorer', 0.95); break; }
      // Windows 11 titles the window "Downloads - File Explorer" (head-to-head, 30 Dec: the plan repeated without this).
      if (lowTitle.replace(/\s+-\s+file explorer$/, '').trim() === intent.target!.toLowerCase()) { satisfied = `${intent.target} is open`; add(`done "${intent.target} is open"`, `File Explorer shows ${winTitle}`, 1); break; }
      // The address bar takes the folder's shell name (shell:Downloads), the same in every language of Windows.
      add(`press ctrl+l\ntype ${q(intent.text!)}\npress enter`, 'File Explorer\'s address bar opens a folder by its shell name', 0.9);
      break;
    }
    case 'browser': {
      // Only in a browser that is in front: the same keys do other things elsewhere. The plan ends the task itself.
      if (intent.act === 'open_browser') { add('open "browser"', 'your default browser', 0.95); break; }
      const explorer = /^explorer$/i.test(x.active?.process ?? '') && ['back', 'forward', 'reload'].includes(intent.act!);
      if (!isBrowser(x.active) && !explorer) break;
      if (intent.act === 'find') { add(`press ctrl+f\ntype ${q(intent.text!)}\npress enter\ndone ${q(`Searched this page for ${intent.text!.slice(0, 60)}`)}`, 'Ctrl+F finds text on the page', 0.9); break; }
      const [keys, said] = BROWSER_KEYS[intent.act as keyof typeof BROWSER_KEYS];
      add(`press ${keys}\ndone "${said}"`, `${keys} in ${x.active!.process}`, 0.95);
      break;
    }
    case 'channel': {
      const name = intent.target!, handle = /youtube\.com\/(@[\w.-]+)/i.exec(x.url ?? '')?.[1];
      const hasVideosTab = els.some((e) => e.role === 'TabItem' && /^videos$/i.test(e.name.trim()));
      // Already on the channel's page: its title (or its @handle address) is the name, and the channel tabs are there.
      // 0.95: a similarly named channel ("AI with Thiru Clips") is not this one. A search for the name has the same page
      // title ("AI with Thiru - YouTube") and a "Videos" filter tab: results pages and pages listing that channel's own
      // result card are not the channel page.
      const results = /[?&]search_query=|\/results\b/i.test(x.url ?? '') || allChannelCards(els, offer).length > 0;
      // Or the same name a letter or two off: arrived at "AI with Thiru" after asking for "AI with Thuri" is arrived; a channel with
      // extra words ("AI with Thiru Clips") is not.
      // The address alone also tells: youtube.com/@handle naming the channel is its page, even before its tabs are drawn
      // (set 2, 31 Dec: the first look after the click came while the page loaded, and the step never moved on).
      const handleFits = !!handle && (nameScore(handle, name) >= 0.95 || nearlySame(handle, name)), channelAddress = !!handle && /youtube\.com\/@[\w.-]+(?:\/(?:featured|videos|shorts|streams|playlists)?)?(?:[?#]|$)/i.test(x.url ?? '');
      if (!results && ((hasVideosTab && (nameScore(pageTitle, name) >= 0.95 || nearlySame(pageTitle, name) || handleFits)) || (channelAddress && handleFits))) { satisfied = `${name} channel is open`; add(`done "${name} channel is open"`, 'the channel page is in front', 1); break; }
      if (channelStep(name, 0.95, '')) break;
      // Not on this screen: the site's own search box (never a made-up channel address).
      const box = searchBox(els, offer), boxVal = box >= 0 ? els[box].value ?? '' : '';
      if (box >= 0 && nameScore(boxVal, name) >= 0.95 && (/search_query=/i.test(x.url ?? '') || videoTiles(els).length)) add('scroll down 3', `the results for ${q(name)} are shown but no channel of that name is in view`, 0.6);
      else if (box >= 0) add(`set #${box} ${q(name)}\npress enter`, `the channel is not on this screen: search for it in ${label(box)}`, 0.85, box);
      else if (!onYouTube(x)) add('go "youtube.com"', 'open YouTube first, then search there for the channel', 0.6);
      // On YouTube but its search box is not drawn yet: the page is still loading (set 2, 31 Dec: with nothing offered, the model typed into the address bar).
      else add('wait 1500', 'the page is still loading: wait for its search box', 0.7);
      break;
    }
    case 'latest_video': case 'another_video': {
      const all = videoTiles(els).filter((t) => offer.has(t.el) && !t.ad), tiles = all.filter((t) => onScreen(t.el)), played = (x.played ?? []).map(norm);
      const isPlayed = (t: VideoTile) => played.some((p) => p && (norm(videoName(t)) === p || nameScore(videoName(t), p) >= 0.92));
      const videosTab = els.findIndex((e, i) => offer.has(i) && e.role === 'TabItem' && /^videos$/i.test(e.name.trim()));
      const watching = /\/watch\?v=/.test(x.url ?? '') || (els.some((e) => /^(?:like this video|share|subscribe)/i.test(e.name.trim()) && e.role === 'Button') && !els.some((e) => e.role === 'TabItem' && /^videos$/i.test(e.name.trim())));
      const onVideosTab = (videosTab >= 0 && /selected/i.test(els[videosTab].state ?? '')) || /\/videos\b/.test(x.url ?? '');
      const mine = (t: VideoTile) => !!x.channel && !!t.by && nameScore(channelName(t.by), x.channel) >= CHANNEL_MATCH;
      const nowPlaying = x.played?.at(-1);
      if (intent.kind === 'latest_video') {
        if (watching && nowPlaying && nameScore(pageTitle, nowPlaying) >= 0.85) { satisfied = 'The latest video is playing'; add(`done "Playing ${nowPlaying.slice(0, 60)}"`, 'the newest video is playing', 1); break; }
        if (onVideosTab && all.length) {
          // Sorted by Popular or Oldest: the first tile is not the newest. Sort by Latest first.
          const chip = (re: RegExp) => els.findIndex((e, i) => offer.has(i) && /^(?:Button|RadioButton|TabItem|ListItem|Custom|Hyperlink)$/.test(e.role) && re.test(e.name.trim()));
          const latest = chip(/^latest$/i), other = chip(/^(?:popular|oldest)$/i), isOn = (i: number) => i >= 0 && /selected|pressed|checked|\bon\b/i.test(els[i].state ?? '');
          const resort = latest >= 0 && other >= 0 && isOn(other) && !isOn(latest);
          if (resort) add(`click #${latest}`, `the Videos tab is sorted by ${els[other].name.trim()}: sort it by Latest first`, 0.96, latest);
          // Newest first on the Videos tab; checked against the age text when it is there (a pinned older video can lead).
          const aged = all.filter((t) => t.age !== null), first = all[0], newest = aged.length ? aged.reduce((a, b) => (b.age! < a.age! ? b : a)) : first;
          const pick = first.age === null || newest.age === first.age ? first : newest, why = `is the newest video${pick.age !== null ? ` (${ageText(pick.age)})` : ''}`;
          if (onScreen(pick.el)) add(`click #${pick.el}`, `${label(pick.el)} ${why}`, resort ? 0.8 : 0.95, pick.el); else scrollTo(pick.el, why, 0.8);
        } else if (onVideosTab && !all.length) {
          // The Videos tab is open but its tiles are not drawn yet (set 2, 31 Dec: with nothing offered the model improvised).
          add('wait 1500', 'the Videos tab is still loading its videos', 0.7);
        } else if (videosTab >= 0) {
          add(`click #${videosTab}`, `open the channel's Videos tab first (newest first)`, 0.9, videosTab);
          // The channel's Home lists videos too: the newest by its age text, as a second choice.
          const aged = tiles.filter((t) => t.age !== null); if (aged.length) { const n = aged.reduce((a, b) => (b.age! < a.age! ? b : a)); add(`click #${n.el}`, `${label(n.el)} is the newest video on this page (${ageText(n.age!)})`, 0.7, n.el); }
        } else if (x.channel && !watching && channelStep(x.channel, 0.85, ': open the channel first, its Videos tab lists the newest')) { /* the channel first */ }
        else if (tiles.length && !watching) {
          const aged = tiles.filter((t) => t.age !== null && (!x.channel || !t.by || mine(t)));
          if (aged.length) { const n = aged.reduce((a, b) => (b.age! < a.age! ? b : a)); add(`click #${n.el}`, `${label(n.el)} is the newest video listed (${ageText(n.age!)})`, 0.7, n.el); }
        } else if (watching && x.channel) channelStep(x.channel, 0.75, ': its Videos tab lists the newest');
      } else {
        if (watching && played.length >= 2 && nowPlaying && nameScore(pageTitle, nowPlaying) >= 0.85 && norm(nowPlaying) !== norm(x.played!.at(-2)!)) { satisfied = 'Another video is playing'; add(`done "Playing ${nowPlaying.slice(0, 60)}"`, 'a different video is playing', 1); break; }
        // "Vera video": one not played yet in this task and not the one in front; the same channel's first when known.
        const fresh = tiles.filter((t) => !isPlayed(t) && nameScore(pageTitle, videoName(t)) < 0.85).sort((a, b) => Number(mine(b)) - Number(mine(a)));
        for (const t of fresh.slice(0, 3)) add(`click #${t.el}`, `${label(t.el)} is a video not played yet${mine(t) ? ` from ${x.channel}` : ''}${t.age !== null ? ` (${ageText(t.age)})` : ''}`, (onVideosTab ? 0.9 : 0.75) + (mine(t) ? 0.04 : 0), t.el);
        if (!fresh.length && videosTab >= 0) add(`click #${videosTab}`, `open the channel's Videos tab`, 0.8, videosTab);
        else if (!fresh.length && watching) add('press alt+left', 'go back to the list of videos', 0.6);
      }
      break;
    }
    case 'nth_result': {
      // The n-th result in reading order, as the person counts it: ads and Shorts are not counted.
      const n = intent.n ?? 1, vids = videoTiles(els).filter((t) => offer.has(t.el) && !t.ad).map((t) => ({ el: t.el, kind: 'video' as const }));
      const chans = allChannelCards(els, offer).map((el) => ({ el, kind: 'channel' as const }));
      const list = (intent.of === 'video' ? vids : intent.of === 'channel' ? chans : [...vids, ...chans]).sort((a, b) => a.el - b.el), hit = list[n - 1];
      if (hit && onScreen(hit.el)) add(`click #${hit.el}`, `${label(hit.el)} is result ${n}${intent.of !== 'any' ? ` (${intent.of}s only)` : ''}, ads left out`, 0.9, hit.el);
      else if (hit) scrollTo(hit.el, `is result ${n}`, 0.8);
      else if (list.length) add('scroll down 3', `only ${list.length} result${list.length === 1 ? ' is' : 's are'} listed`, 0.6);
      break;
    }
    case 'play_named': {
      const tiles = videoTiles(els).filter((t) => offer.has(t.el));
      const hits = tiles.map((t) => ({ t, s: nameScore(videoName(t), intent.target!) })).filter((r) => r.s >= 0.5).sort((a, b) => b.s - a.s);
      for (const r of hits.slice(0, 2)) add(`click #${r.t.el}`, `${label(r.t.el)} matches the video named`, 0.85 * r.s, r.t.el);
      if (!hits.length) for (const r of best(intent.target!, undefined, 0.85).slice(0, 2)) add(`click #${r.i}`, `${label(r.i)} matches the name`, 0.7, r.i);
      break;
    }
    case 'search': {
      const text = intent.text!;
      if (els.some((e) => (e.role === 'Edit' || e.role === 'ComboBox') && e.value && norm(e.value) === norm(text)) && lowTitle.includes(norm(text).split(' ')[0])) { satisfied = `Results for ${text} are shown`; add(`done "Searched for ${text.slice(0, 60)}"`, 'the results page is in front', 1); break; }
      // "Open Chrome and search …" before Chrome is in front: open it first (the search is offered on the next look).
      if (intent.app && !inFront(intent.app, x)) { add(`open "${intent.app}"`, `${intent.app} is an app; the search comes after it opens`, 0.95); break; }
      // In a browser the search goes to the results page by address, one step (the New Tab page's box only hands focus to
      // the address bar, so a fill there could not be confirmed: head-to-head 31 Dec took 28.9 s).
      // A site's own search box (YouTube, a shop) is still used for that site.
      if (isBrowser(x.active) && (/^new tab\b|google/i.test(winTitle + ' ' + (x.url ?? '')) || searchBox(els, offer) < 0)) { add(`go "google.com/search?q=${encodeURIComponent(text).replace(/%20/g, '+')}"`, 'search Google by address', 0.95); break; }
      const box = searchBox(els, offer);
      if (box >= 0) add(`set #${box} ${q(text)}\npress enter`, `${label(box)} is the search box`, 0.9, box);
      // A browser the person named (or one already on Google): the search goes to Google's results page by address. The
      // address bar itself is never typed into as a search box (searchBox leaves it out).
      else if (isBrowser(x.active) && (!!intent.app || /google/i.test(winTitle + (x.url ?? '')))) add(`go "google.com/search?q=${encodeURIComponent(text).replace(/%20/g, '+')}"`, 'search Google', 0.6);
      break;
    }
    case 'click': {
      // "Switch to the X tab" when X's tab is already the one shown (browser round 8: the same click was offered again).
      if (intent.role?.test('TabItem') && isBrowser(x.active) && lowTitle.startsWith(intent.target!.toLowerCase())) { satisfied = `the ${intent.target} tab is in front`; add(`done "The ${intent.target} tab is in front"`, `the window shows ${winTitle}`, 1); break; }
      const named = best(intent.target!, undefined, 0.8), typed = intent.role ? named.filter((r) => intent.role!.test(els[r.i].role)) : [];
      // "Shorts tab": when a control of the named kind matches, only those are offered (YouTube's sidebar "Shorts" link is
      // not the channel's Shorts tab).
      const hits = typed.length ? typed : named;
      // "Open" on an item of a file or folder list (File Explorer, an Open dialog): a double click opens it; a single click
      // only selects it. Navigation-pane entries (TreeItem) and links open with one click.
      const opens = (i: number) => !!intent.open && els[i].role === 'ListItem' && (/^explorer$/i.test(x.active?.process ?? '') || /\.[a-z0-9]{2,5}$/i.test(els[i].name.trim()));
      for (const r of hits.slice(0, 3)) add(`${opens(r.i) ? 'double' : 'click'} #${r.i}`, `${label(r.i)} has that name${opens(r.i) ? '; a double click opens it' : ''}`, 0.9 * r.s, r.i);
      if (!hits.length && intent.target === 'Pause' && onYouTube(x)) add('press k', 'k pauses a YouTube video', 0.7);
      // File Explorer: a standard folder that is not listed on screen opens from the address bar by its name.
      if (!hits.length && /^explorer$/i.test(x.active?.process ?? '') && /^(?:Desktop|Documents|Downloads|Music|Pictures|Videos)$/i.test(intent.target ?? '')) {
        const bar = els.findIndex((e, i) => offer.has(i) && usable(e) && e.role === 'Edit' && /^address bar$/i.test(e.name.trim()));
        if (bar >= 0) add(`set #${bar} ${q(intent.target!)}\npress enter`, `${intent.target} is not listed on screen: File Explorer opens it by name from ${label(bar)}`, 0.7, bar);
      }
      if (!hits.length && intent.app) { const site = EARLY_SITES[intent.app.toLowerCase()]; if (site) add(`go "${site}"`, 'a site', 0.6); }
      break;
    }
    case 'type': {
      if (intent.app && !inFront(intent.app, x)) { add(`open "${intent.app}"`, `${intent.app} is an app; the typing comes after it opens`, 0.95); break; }
      const text = intent.text!, f = els.findIndex((e, i) => offer.has(i) && usable(e) && e.focused && (e.role === 'Edit' || e.role === 'Document'));
      const doc = f >= 0 ? f : els.findIndex((e, i) => offer.has(i) && usable(e) && (e.role === 'Document' || (e.role === 'Edit' && /text editor|document|body|message/i.test(e.name))));
      // Typed texts are recorded cut to 200 characters and a field's text is read cut to 300 (helper): long texts are compared
      // on those lengths (head-to-head set 2, 31 Dec: a 242-character paragraph was never "mine", so Notepad got tab after tab).
      const mine = !x.typed || x.typed.some((t) => { const a = norm(t), b2 = norm(text); return a.includes(b2) || (a.length >= 100 && b2.startsWith(a.slice(0, -5))); });
      const shown = (v: string) => { const a = norm(v), b2 = norm(text); return a.includes(b2) || (b2.length > 280 && a.includes(b2.slice(0, 280))); };
      if (doc >= 0 && els[doc].value && shown(els[doc].value!) && mine) { satisfied = `Typed ${text}`; add(`done "Typed ${text.slice(0, 60)}"`, 'the text is there', 1); break; }
      // Windows 11 Notepad reopens unsaved text from its last session. Skydive (L04) opened a new tab before typing; so does
      // SPIDY, when the person asked to open Notepad and type, and the editor already holds text SPIDY did not type.
      if (doc >= 0 && intent.app && /^notepad$/i.test(x.active?.process ?? '') && (els[doc].value ?? '').trim() && !mine && !x.typed?.length && !x.tried?.length) { add(`press ctrl+n\nwait 400\ntype ${q(text, 4000)}`, 'Notepad reopened older text: a new tab keeps it apart (its editor takes a moment to take the keyboard)', 0.9); break; }
      if (doc >= 0) add(`type ${q(text, 4000)}`, `${label(doc)} ${f >= 0 ? 'has the cursor' : 'is the text area'}`, 0.85);
      break;
    }
    case 'cell': {
      const cell = els.findIndex((e, i) => offer.has(i) && usable(e) && /^(?:DataItem|Edit|ListItem)$/.test(e.role) && new RegExp(`^"?${intent.target}"?(?:\\s|$)`, 'i').test(e.name.trim()));
      // Excel's Name Box: named "Name Box", or (Excel 2016 lists it with no name) the edit with automation id 1001 inside it.
      const box = [(e: UiElement) => /name box/i.test(e.name), (e: UiElement) => /^excel$/i.test(x.active?.process ?? '') && e.automationId === '1001' && !e.name.trim()]
        .map((f) => els.findIndex((e, i) => offer.has(i) && usable(e) && e.role === 'Edit' && f(e))).find((i) => i >= 0) ?? -1;
      if (cell >= 0) add(`click #${cell}\ntype ${q(intent.text!)}\npress enter`, `${label(cell)} is cell ${intent.target}`, 0.9, cell);
      else if (box >= 0) add(`set #${box} "${intent.target}"\npress enter\ntype ${q(intent.text!)}\npress enter`, `${label(box)} goes to a cell by its name`, 0.85, box);
      break;
    }
    case 'scroll': add(`scroll ${intent.dir ?? 'down'} 5`, 'scroll the page', 0.9); break;
    case 'save': add('press ctrl+s', 'Ctrl+S saves in this app', 0.9); break;
    case 'draw': {
      // A drawing app's canvas (Paint: Group "Using Brush tool on Canvas") and its shape tools. Points are percent of the
      // canvas (#N@x,y), so the drawing lands inside it whatever the window size. Each shape is one drag, as Skydive draws.
      const canvas = els.map((e, i) => ({ e, i })).filter(({ e, i }) => offer.has(i) && usable(e) && /\bcanvas\b/i.test(e.name)).sort((a, b) => b.e.rect[2] * b.e.rect[3] - a.e.rect[2] * a.e.rect[3])[0]?.i;
      if (canvas === undefined) {
        // "Open Paint and draw …" before Paint is in front: open it first (the drawing is offered on the next look).
        const app = intent.app;
        if (app && !inFront(app, x)) add(`open "${app}"`, `${app} is an app; the drawing comes after it opens`, 0.95);
        break;
      }
      const tool = (name: string) => best(name, /^(?:Button|ListItem|RadioButton|MenuItem|CheckBox)$/, 0.95)[0]?.i;
      const T: Record<string, string> = { rectangle: 'Rectangle', circle: 'Oval', line: 'Line', triangle: 'Triangle' };
      const c = `#${canvas}`, d = (x1: number, y1: number, x2: number, y2: number) => `drag ${c}@${x1},${y1} ${c}@${x2},${y2}`;
      if (intent.target === 'house' || intent.target === 'scene') {
        // The full scene (outline, then palette fills), continued across turns from what is already drawn (drawing.ts).
        const exact = (name: string, kind: 'tool' | 'colour') => { const roles = kind === 'colour' ? /^ListItem$/ : /^(?:Button|ListItem|RadioButton)$/;
          // Any usable control on screen, not only the ones listed for the model: Paint has ~160 controls and the list cut
          // off the palette (live run 30 Dec). The plan is checked here, so its ids need not be in the model's list.
          const hits = els.map((e, i) => ({ e, i })).filter(({ e }) => usable(e) && roles.test(e.role) && e.name.trim().toLowerCase() === name.toLowerCase());
          return (hits.find((h) => h.e.role === 'Button') ?? hits[0])?.i; };
        // Round 11 (head-to-head, 31 Dec): Skydive zoomed the canvas to fill the window before drawing, so the person saw a
        // large picture; SPIDY drew on a small canvas at 100%. Before the first stroke, a canvas covering under 30% of the
        // window is fitted first (its own turn: the points are percent of the canvas, so the next look follows the new size).
        if (!(x.drawn ?? []).length && x.active) {
          const fit = els.findIndex((e) => usable(e) && e.role === 'Button' && /^(?:fit to window|zoom to fit)$/i.test(e.name.trim())), cr = els[canvas].rect, wr = x.active.rect;
          if (fit >= 0 && cr[2] * cr[3] < 0.3 * wr[2] * wr[3]) { add(`click #${fit}\nwait 400`, `the canvas is small on screen; ${label(fit)} makes the picture fill the window before drawing`, 0.9, fit); break; }
        }
        const scene = intent.target === 'scene' ? composeScene(intent.text ?? '') : houseScene(intent.text ?? '');
        const plan = scene ? sceneCommands(scene.acts, new Set(x.drawn ?? []), canvas, exact, 16, scene.summary) : null;
        const what = intent.target === 'scene' ? 'picture' : 'house';
        if (plan) { add(plan.lines.join('\n'), `${label(canvas)} is the canvas; the ${plan.finished ? 'last' : 'next'} strokes and fills of the ${what}`, 0.9, canvas); break; }
        if (intent.target === 'scene') break;
        const r = tool('Rectangle'), t = tool('Triangle'); if (r === undefined || t === undefined) break;
        // Paint keeps the last shape selected, and a drag that starts inside it MOVES it (seen in the first live run: the
        // door stroke dragged the walls away). So the door goes first and every later stroke starts outside earlier shapes.
        add([`click #${r}`, d(45, 64, 55, 88), d(32, 48, 68, 88), `click #${t}`, d(28, 14, 72, 48), 'done "Drew a house: a door, walls and a roof"'].join('\n'), `${label(canvas)} is the canvas; ${label(r)} and ${label(t)} draw the house`, 0.9, canvas);
      } else {
        const k = intent.target ?? 'rectangle', i = T[k] ? tool(T[k]) : undefined; if (i === undefined) break;
        add([`click #${i}`, k === 'line' ? d(25, 50, 75, 50) : d(30, 25, 70, 75), `done "Drew a ${k}"`].join('\n'), `${label(canvas)} is the canvas and ${label(i)} draws a ${k}`, 0.9, canvas);
      }
      break;
    }
    case 'question': {
      if (/\btitle\b|\bper(u)?\b|\bpeyar\b|\bname of (?:this|the) (?:window|video|page|tab)/i.test(intent.text ?? '') && winTitle) { const t = winTitle.replace(/\s+-\s+YouTube$/i, ''); add(`answer ${q(`The title is ${t}`)}\ndone "Answered"`, 'from the window title', 0.9); }
      break;
    }
  }
  cands.sort((a, b) => b.score - a.score);
  if (clarify) return { intent, candidates: cands.filter((c) => c.line.startsWith('ask ')).slice(0, 1), clarify };
  return { intent, candidates: cands.slice(0, 3), ...(satisfied ? { satisfied } : {}) };
}
const roleRank = (r: string) => (r === 'Hyperlink' || r === 'Button' || r === 'TabItem' || r === 'MenuItem' ? 0 : r === 'ListItem' || r === 'TreeItem' ? 1 : 2);
/** The named app is the active window (by its title or process name; "Google Chrome" matches chrome.exe). */
function inFront(app: string, x: ResolveInput): boolean {
  const w = x.active; if (!w) return false; const words = app.toLowerCase().split(/\s+/).filter((v) => v.length > 2 && v !== 'google' && v !== 'microsoft');
  const key = (words[0] ?? app.toLowerCase()).replace(/[^a-z0-9]/g, '');
  return new RegExp(`\\b${key}\\b`, 'i').test(w.title) || w.process.toLowerCase().includes(key);
}
function searchBox(els: UiElement[], offer: Set<number>): number {
  const ok = (e: UiElement, i: number) => offer.has(i) && usable(e) && (e.role === 'Edit' || e.role === 'ComboBox') && !/address and search bar/i.test(e.name);
  const named = els.findIndex((e, i) => ok(e, i) && /^search\b|search$/i.test(e.name.trim()));
  return named >= 0 ? named : els.findIndex((e, i) => ok(e, i) && /search/i.test(e.name));
}
function ageText(s: number): string { const u = Object.entries(UNIT).reverse().find(([, v]) => s >= v) ?? ['second', 1]; const n = Math.round(s / u[1]); return `${n} ${u[0]}${n === 1 ? '' : 's'} ago`; }

/**
 * The block for the turn prompt: at most 3 numbered lines. Empty when nothing was found (the planner works as before).
 * `satisfied` puts done first, and says so, so the 2B model stops instead of planning more.
 */
export function hintBlock(r: Resolution): string {
  if (!r.candidates.length) return '';
  if (r.clarify) return `The screen does not show which one was meant: ${r.clarify} Do not guess. Ask the person:\n${r.candidates[0].line}`;
  const opts = r.candidates.map((c, i) => `Option ${i + 1} (${c.why}):\n${c.line}`);
  return `${r.satisfied ? `The screen already shows this is done: ${r.satisfied}.\n` : ''}Likely next commands for the newest instruction, checked against the controls above. Write the lines of the best option, or better commands if the screen shows otherwise:\n${opts.join('\n')}`;
}
