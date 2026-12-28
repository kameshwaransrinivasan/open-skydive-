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
 * - A web address is suggested only from a fixed rule on a site the person named (the YouTube results page for a channel
 *   name), never from text read on the screen.
 * - Nothing is suggested for a password field, a disabled control, or a risky word (send, delete, buy, pay, ...).
 */
import type { UiElement, WindowInfo } from '../../shared/types';
import { parseLine } from './commands';
import { stripWake } from '../spidy/language';
import { EARLY_APPS, EARLY_SITES } from '../voice/intent';

export type IntentKind = 'open_app' | 'go_site' | 'channel' | 'latest_video' | 'another_video' | 'play_named' | 'search' | 'click' | 'type' | 'cell' | 'scroll' | 'save' | 'question' | 'unknown';
export interface Intent { kind: IntentKind; target?: string; text?: string; dir?: 'up' | 'down'; site?: string; app?: string }
export interface Candidate { line: string; why: string; score: number; el?: number }
export interface ResolveInput {
  /** The instruction being worked on now (the newest live segment), in the person's words. */
  instruction: string;
  elements: UiElement[];
  active: WindowInfo | null;
  /** The page address when known (TaskContext.app.url). */
  url?: string;
  /** Video titles already played in this task (TaskContext.played()). */
  played?: string[];
  /** The channel named earlier in this task, for "last video" and "vera video" on its pages. */
  channel?: string;
  /** Controls that may be offered: by default the ones Qwen sees (prompt.ts `listed`). */
  visible?: number[];
}
export interface Resolution { intent: Intent; candidates: Candidate[]; /** The screen already shows the result: done is offered first. */ satisfied?: string }

// ------------------------------------------------------------------ intent from the person's words (Tanglish, English)
const POLITE = /\s+(?:pannu|pannunga|pannidu|panniru|panni\s+kudu|pannu\s+da|pannu\s+pa|please|da|pa|ma|podu|podunga|kudu|பண்ணு|பண்ணுங்க)\s*$/iu;
const clean = (t: string) => stripWake(t).replace(/^(?:ok(?:ay)?|sari|seri|now|then|apram|appuram|and|also|please|ippo)[,\s]+/gi, '').replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim();
const OPEN_VERB = '(?:open|launch|start|ஓபன்|திற)';
const PLAY_VERB = '(?:play|open|podu|paaru|watch|start|ஓபன்|ப்ளே|பிளே|போடு)';
const LATEST = /\b(?:last|latest|recent|newest|new|pudhu|puthu|kadaisi|kadasi|lateset)\s+(?:uploaded\s+)?video\b|\bvideo\s+(?:latest|last)\b|\bலேட்டஸ்ட்\s+வீடியோ|\bகடைசி\s+வீடியோ/iu;
const ANOTHER = /\b(?:vera|veru|another|other|different|next|innoru|inoru|adutha|aduththa|மற்ற|வேற)\s+(?:oru\s+)?video\b/iu;
const QUESTION = /\?\s*$|(?<![\p{L}])(?:enna|enga|eppadi|evlo|edhu|yaaru|where|what|how|which|why|who|when|is there|are there)(?![\p{L}])|என்ன|எங்க|எது|யார்/iu;
const strip = (s: string) => s.replace(/^(?:the|a|an|my|on|that|this|andha|indha)\s+/i, '').replace(/\s+(?:button|link|tab|option|menu|icon|la|le|il|mela|mel)$/i, '').replace(/^["“']|["”']$/g, '').trim();

export function parseIntent(raw: string): Intent {
  const t = clean(raw), low = t.toLowerCase(), base = t.replace(POLITE, '').trim();
  if (!t) return { kind: 'unknown' };
  if (ANOTHER.test(low)) return { kind: 'another_video' };
  if (LATEST.test(low)) return { kind: 'latest_video' };
  // "AI with Thiru channel open pannu", "open the AI with Thiru channel", "AI with Thiru channel-ku po"
  let m = /^(?:open|go to|show)\s+(?:the\s+)?(.+?)\s+(?:youtube\s+)?channel\b/i.exec(base) ?? /^(.+?)\s+(?:youtube\s+)?channel(?:-?(?:a|ai|ku|kku))?\s*(?:open|po|poo|kaattu|paaru|ku\s+po|ஓபன்)?$/i.exec(base);
  if (m) return { kind: 'channel', target: strip(m[1]) };
  if (/^(?:(?:the\s+|indha\s+|andha\s+)?video(?:-?(?:a|ai|ah))?\s+)?(?:pause|nirutthu|niruthu|stop\s+the\s+video)$|^pause\s+(?:the\s+)?video$/i.test(base)) return { kind: 'click', target: 'Pause', text: 'k' };
  if (QUESTION.test(t)) return { kind: 'question', text: t };
  if (/^(?:save|save\s+(?:this|the)\s+(?:file|document|sheet))$|^(?:file|idha|indha file)\s+save$/i.test(base) || /^save(?:\s+it)?$/i.test(base)) return { kind: 'save' };
  m = /^(?:scroll\s+(down|up)|(keela|kizhe|keezha|kila|down|mela|mele|up)\s+scroll|scroll)$/i.exec(base);
  if (m) return { kind: 'scroll', dir: /up|mel/i.test(m[1] ?? m[2] ?? 'down') ? 'up' : 'down' };
  // "B2 la 500 type pannu", "type 500 in B2"
  m = /^([a-z]{1,2}[0-9]{1,5})\s*(?:-?la|-?le|cell\s*la|il)\s+(.+?)\s+(?:type|ezhudhu|podu|enter)$/i.exec(base) ?? /^(?:type|enter|write|put)\s+(.+?)\s+in(?:to)?\s+(?:cell\s+)?([a-z]{1,2}[0-9]{1,5})$/i.exec(base);
  if (m) { const [cell, text] = /^[a-z]{1,2}\d/i.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]]; return { kind: 'cell', target: cell.toUpperCase(), text: text.replace(/^["“']|["”']$/g, '') }; }
  // "hello world nu type pannu", "type hello world"
  m = /^(.+?)\s*(?:-?(?:nu|endru|apdinu|nnu))\s+(?:type|ezhudhu|eluthu|adi)$/i.exec(base) ?? /^(?:type|write)\s+(.+)$/i.exec(base) ?? /^(.+?)\s+type$/i.exec(base);
  if (m) return { kind: 'type', text: m[1].replace(/^["“']|["”']$/g, '') };
  // "Chennai weather search pannu", "search for Chennai weather", "YouTube la Chennai search pannu"
  m = /^(?:search\s+for|search|find|look\s+up)\s+(.+)$/i.exec(base) ?? /^(?:.+?\s+(?:la|le|il)\s+)?(.+?)\s*(?:-?(?:nu|a|ai))?\s+(?:search|thedu|thedi\s+paaru|google)$/i.exec(base);
  if (m) return { kind: 'search', text: m[1] };
  // "Subscribe click pannu", "click the Sign in button", "Videos tab-a click pannu", "Sign in button press pannu"
  m = /^(?:click|press|tap|select)\s+(?:on\s+)?(.+)$/i.exec(base) ?? /^(.+?)\s*(?:-?(?:a|ai|ah|ya|va))?\s+(?:click|press|tap|select|amukku|thattu)$/i.exec(base);
  if (m) return { kind: 'click', target: strip(m[1]) };
  // "Chrome open pannu", "YouTube open pannu", "open Notepad", "<video title> play pannu"
  m = new RegExp(`^(?:${OPEN_VERB}|go\\s+to)\\s+(?:the\\s+)?(.+?)(?:\\s+(?:app|website|site|page))?$`, 'iu').exec(base) ?? new RegExp(`^(.+?)(?:-?(?:a|ah|ai|ku|kku))?\\s*(?:${OPEN_VERB}|po|poo|ku\\s+po)$`, 'iu').exec(base);
  if (m) return named(strip(m[1]));
  m = new RegExp(`^(.+?)\\s+(?:video\\s+)?${PLAY_VERB}$`, 'iu').exec(base) ?? /^play\s+(.+)$/i.exec(base);
  if (m) return { kind: 'play_named', target: strip(m[1].replace(/\s+video$/i, '')) };
  return { kind: 'unknown' };
}
function named(name: string): Intent {
  const k = name.toLowerCase();
  if (EARLY_SITES[k]) return { kind: 'go_site', target: name, site: EARLY_SITES[k] };
  if (EARLY_APPS[k]) return { kind: 'open_app', target: name, app: EARLY_APPS[k] };
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(k)) return { kind: 'go_site', target: name, site: k };
  // Not a known app or site: on screen it may be a control (a tab, a menu, a link) of the same name.
  return { kind: 'click', target: name, app: name };
}

// ------------------------------------------------------------------ matching names
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tokens = (s: string) => norm(s).split(' ').filter((w) => w.length > 1 || /\d/.test(w));
/** 0..1: how well an element name matches the words. 1 = the same words; containment and word overlap count less. */
export function nameScore(name: string, want: string): number {
  const a = norm(name), b = norm(want); if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.startsWith(b + ' ') || a.endsWith(' ' + b)) return 0.92;
  if (` ${a} `.includes(` ${b} `)) return 0.85;
  const ta = new Set(tokens(a)), tb = tokens(b); if (!tb.length) return 0;
  const hit = tb.filter((w) => ta.has(w) || [...ta].some((x) => x.length > 3 && (x.startsWith(w) || w.startsWith(x)))).length;
  const r = hit / tb.length; return r === 1 ? 0.8 : r >= 0.6 ? 0.5 * r : 0;
}
const RISKY = /\b(?:send|delete|remove|buy|pay|purchase|order|post|publish|sign out|log ?out|uninstall|format|transfer|checkout|unsubscribe)\b/i;
const usable = (e: UiElement | undefined) => !!e && e.enabled !== false && !e.password && e.rect[2] > 1 && e.rect[3] > 1;
const q = (s: string) => `"${s.replace(/"/g, "'").replace(/\s+/g, ' ').trim().slice(0, 80)}"`;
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
export interface VideoTile { el: number; name: string; age: number | null; url?: string }
export function videoTiles(els: UiElement[]): VideoTile[] {
  const out: VideoTile[] = [], seen = new Set<string>();
  els.forEach((e, i) => {
    if (e.role !== 'Hyperlink' || !usable(e) || e.name.trim().length < 4) return;
    const url = e.value, watch = isWatchUrl(url);
    if (url && !watch) return; if (isShortsUrl(url)) return;
    // The age is in the link's own name ("Title by Channel 1,234 views 10 days ago 12 minutes") or in a Text right after it.
    let age = ageSeconds(e.name);
    if (age === null) for (let j = i + 1; j < Math.min(els.length, i + 8); j++) { if (els[j].role === 'Hyperlink' && isWatchUrl(els[j].value) && els[j].name !== e.name) break; const a = AGE.exec(els[j].name.trim()); if (a) { age = +a[1] * UNIT[a[2].toLowerCase()]; break; } }
    if (!watch && age === null) return;
    // Thumbnails and titles are two links to the same video: keep the one with the title (the longer name).
    const key = url ? url.replace(/&.*$/, '') : norm(e.name);
    if (seen.has(key)) { const k = out.findIndex((t) => (t.url ?? '').replace(/&.*$/, '') === key); if (k >= 0 && e.name.length > out[k].name.length) out[k] = { el: i, name: e.name, age: age ?? out[k].age, url }; return; }
    seen.add(key); out.push({ el: i, name: e.name, age, ...(url ? { url } : {}) });
  });
  return out.filter((t) => !/^\d+:\d+/.test(t.name.trim()) || t.name.length > 12);
}
const videoName = (t: VideoTile) => t.name.replace(/\s+by\s+.+$/i, '').replace(AGE_IN, '').trim();

// ------------------------------------------------------------------ the resolvers
export function resolve(x: ResolveInput): Resolution {
  const intent = parseIntent(x.instruction), els = x.elements, cands: Candidate[] = [];
  const offer = new Set(x.visible ?? els.map((_, i) => i));
  const add = (line: string, why: string, score: number, el?: number) => { if (el !== undefined && (!offer.has(el) || !usable(els[el]))) return; if (!parseLine(line.split('\n')[0])) return; if (!cands.some((c) => c.line === line)) cands.push({ line, why, score, ...(el !== undefined ? { el } : {}) }); };
  const label = (i: number) => `${els[i].role} ${q(els[i].name)}`;
  const best = (want: string, roles?: RegExp, min = 0.8) => els.map((e, i) => ({ i, s: roles && !roles.test(e.role) ? 0 : nameScore(e.name, want) })).filter((r) => r.s >= min && offer.has(r.i) && usable(els[r.i]) && !RISKY.test(els[r.i].name)).sort((a, b) => b.s - a.s || roleRank(els[a.i].role) - roleRank(els[b.i].role) || a.i - b.i);
  const winTitle = title(x.active), lowTitle = winTitle.toLowerCase();
  let satisfied: string | undefined;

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
      else add(`go "${site}"`, `${intent.target} is the site ${site}`, 0.95);
      break;
    }
    case 'channel': {
      const name = intent.target!;
      // Already on the channel's page: its title and the channel tabs (Home, Videos, Shorts...) are there.
      if (nameScore(winTitle.replace(/\s+-\s+YouTube$/i, ''), name) >= 0.85 && els.some((e) => e.role === 'TabItem' && /^videos$/i.test(e.name.trim()))) { satisfied = `${name} channel is open`; add(`done "${name} channel is open"`, 'the channel page is in front', 1); break; }
      // A channel link of that name (search result, the channel name under a video, a subscription entry).
      const links = best(name, /^(?:Hyperlink|ListItem|Button|TreeItem|Text)$/, 0.85).filter((r) => !isWatchUrl(els[r.i].value) && (els[r.i].role !== 'Text'));
      const byUrl = links.filter((r) => /\/@|\/channel\/|\/c\//.test(els[r.i].value ?? ''));
      for (const r of [...byUrl, ...links].slice(0, 3)) add(`click #${r.i}`, `${label(r.i)} is the channel link`, 0.9 * r.s, r.i);
      if (!cands.length && onYouTube(x)) {
        const box = searchBox(els, offer);
        add(`go "youtube.com/results?search_query=${encodeURIComponent(name).replace(/%20/g, '+')}"`, `the channel is not on this screen: search YouTube for it`, 0.8);
        if (box >= 0) add(`set #${box} ${q(name)}\npress enter`, `type the channel name in ${label(box)}`, 0.7, box);
      } else if (!cands.length) add(`go "youtube.com/results?search_query=${encodeURIComponent(name).replace(/%20/g, '+')}"`, 'search YouTube for the channel', 0.6);
      break;
    }
    case 'latest_video': case 'another_video': {
      const tiles = videoTiles(els).filter((t) => offer.has(t.el)), played = (x.played ?? []).map(norm);
      const isPlayed = (t: VideoTile) => played.some((p) => p && (norm(videoName(t)) === p || nameScore(videoName(t), p) >= 0.92));
      const watching = /\/watch\?v=/.test(x.url ?? '') || els.some((e) => /^(?:like this video|share|subscribe)/i.test(e.name.trim()) && e.role === 'Button') && !els.some((e) => e.role === 'TabItem' && /^videos$/i.test(e.name.trim()));
      const videosTab = els.findIndex((e, i) => offer.has(i) && e.role === 'TabItem' && /^videos$/i.test(e.name.trim()));
      const onVideosTab = videosTab >= 0 && /selected/i.test(els[videosTab].state ?? '') || /\/videos\b/.test(x.url ?? '');
      if (intent.kind === 'latest_video') {
        // On the Videos tab the newest upload is the first tile (sorted Latest). Checked from the age text when it is there.
        if (watching && played.length && nameScore(winTitle.replace(/\s+-\s+YouTube$/i, ''), x.played!.at(-1)!) >= 0.85) { satisfied = 'The latest video is playing'; add(`done "Playing ${x.played!.at(-1)!.slice(0, 60)}"`, 'the newest video is playing', 1); break; }
        if (onVideosTab && tiles.length) {
          const aged = tiles.filter((t) => t.age !== null), first = tiles[0], newest = aged.length ? aged.reduce((a, b) => (b.age! < a.age! ? b : a)) : first;
          const pick = first.age === null || newest.age === first.age ? first : newest;
          add(`click #${pick.el}`, `${label(pick.el)} is the newest video${pick.age !== null ? ` (${ageText(pick.age)})` : ''}`, 0.95, pick.el);
        } else if (videosTab >= 0) add(`click #${videosTab}`, `open the channel's Videos tab first (newest first)`, 0.9, videosTab);
        else if (tiles.length && !watching) { const aged = tiles.filter((t) => t.age !== null); if (aged.length) { const n = aged.reduce((a, b) => (b.age! < a.age! ? b : a)); add(`click #${n.el}`, `${label(n.el)} is the newest video listed (${ageText(n.age!)})`, 0.7, n.el); } }
      } else {
        if (watching && played.length >= 2 && nameScore(winTitle.replace(/\s+-\s+YouTube$/i, ''), x.played!.at(-1)!) >= 0.85 && norm(x.played!.at(-1)!) !== norm(x.played!.at(-2)!)) { satisfied = 'Another video is playing'; add(`done "Playing ${x.played!.at(-1)!.slice(0, 60)}"`, 'a different video is playing', 1); break; }
        const fresh = tiles.filter((t) => !isPlayed(t) && nameScore(winTitle.replace(/\s+-\s+YouTube$/i, ''), videoName(t)) < 0.85);
        for (const t of fresh.slice(0, 3)) add(`click #${t.el}`, `${label(t.el)} is a video not played yet${t.age !== null ? ` (${ageText(t.age)})` : ''}`, onVideosTab ? 0.9 : 0.75, t.el);
        if (!fresh.length && videosTab >= 0) add(`click #${videosTab}`, `open the channel's Videos tab`, 0.8, videosTab);
      }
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
      const box = searchBox(els, offer);
      if (box >= 0) add(`set #${box} ${q(text)}\npress enter`, `${label(box)} is the search box`, 0.9, box);
      else if (isBrowser(x.active) && /google/i.test(winTitle + (x.url ?? ''))) add(`go "google.com/search?q=${encodeURIComponent(text).replace(/%20/g, '+')}"`, 'search Google', 0.6);
      break;
    }
    case 'click': {
      const hits = best(intent.target!, undefined, 0.8);
      for (const r of hits.slice(0, 3)) add(`click #${r.i}`, `${label(r.i)} has that name`, 0.9 * r.s, r.i);
      if (!hits.length && intent.target === 'Pause' && onYouTube(x)) add('press k', 'k pauses a YouTube video', 0.7);
      if (!hits.length && intent.app) { const site = EARLY_SITES[intent.app.toLowerCase()]; if (site) add(`go "${site}"`, 'a site', 0.6); }
      break;
    }
    case 'type': {
      const text = intent.text!, f = els.findIndex((e, i) => offer.has(i) && usable(e) && e.focused && (e.role === 'Edit' || e.role === 'Document'));
      const doc = f >= 0 ? f : els.findIndex((e, i) => offer.has(i) && usable(e) && (e.role === 'Document' || (e.role === 'Edit' && /text editor|document|body|message/i.test(e.name))));
      if (doc >= 0 && els[doc].value && norm(els[doc].value!).includes(norm(text))) { satisfied = `Typed ${text}`; add(`done "Typed ${text.slice(0, 60)}"`, 'the text is there', 1); break; }
      if (doc >= 0) add(`type ${q(text)}`, `${label(doc)} ${f >= 0 ? 'has the cursor' : 'is the text area'}`, 0.85);
      break;
    }
    case 'cell': {
      const cell = els.findIndex((e, i) => offer.has(i) && usable(e) && /^(?:DataItem|Edit|ListItem)$/.test(e.role) && new RegExp(`^"?${intent.target}"?(?:\\s|$)`, 'i').test(e.name.trim()));
      const box = els.findIndex((e, i) => offer.has(i) && usable(e) && e.role === 'Edit' && /name box/i.test(e.name));
      if (cell >= 0) add(`click #${cell}\ntype ${q(intent.text!)}\npress enter`, `${label(cell)} is cell ${intent.target}`, 0.9, cell);
      else if (box >= 0) add(`set #${box} "${intent.target}"\npress enter\ntype ${q(intent.text!)}\npress enter`, `${label(box)} goes to a cell by its name`, 0.85, box);
      break;
    }
    case 'scroll': add(`scroll ${intent.dir ?? 'down'} 5`, 'scroll the page', 0.9); break;
    case 'save': add('press ctrl+s', 'Ctrl+S saves in this app', 0.9); break;
    case 'question': {
      if (/\btitle\b|\bper(u)?\b|\bpeyar\b|\bname of (?:this|the) (?:window|video|page|tab)/i.test(intent.text ?? '') && winTitle) { const t = winTitle.replace(/\s+-\s+YouTube$/i, ''); add(`answer ${q(`The title is ${t}`)}\ndone "Answered"`, 'from the window title', 0.9); }
      break;
    }
  }
  cands.sort((a, b) => b.score - a.score);
  return { intent, candidates: cands.slice(0, 3), ...(satisfied ? { satisfied } : {}) };
}
const roleRank = (r: string) => (r === 'Hyperlink' || r === 'Button' || r === 'TabItem' || r === 'MenuItem' ? 0 : r === 'ListItem' || r === 'TreeItem' ? 1 : 2);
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
  const opts = r.candidates.map((c, i) => `Option ${i + 1} (${c.why}):\n${c.line}`);
  return `${r.satisfied ? `The screen already shows this is done: ${r.satisfied}.\n` : ''}Likely next commands for the newest instruction, checked against the controls above. Write the lines of the best option, or better commands if the screen shows otherwise:\n${opts.join('\n')}`;
}
