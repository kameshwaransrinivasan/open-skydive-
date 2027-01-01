import type { UiElement } from '../../shared/types';
import type { Command } from './commands';
import { isGuidePhrase, isStopPhrase, riskMulti } from '../spidy/language';
import { EARLY_SITES } from '../spidy/early-targets';

/** Fast local decisions. No network, no model: these must answer before the next injected event. */

const STOP = /^(?:(?:ok(?:ay)?|no|hey|please|spidy|hey spidy)[,\s]+)*(?:stop|cancel|abort|halt|quit it|stop it|stop that|stop now|never ?mind)(?:\s+(?:that|it|now|please|everything|right there))?[.!\s]*$/i;
const FILLER = /^(?:u+h+|u+m+|h+m+|ah+|oh+|ok(?:ay)?|yeah|yep|right|so|well|like|thanks?(?: you)?|uh[ -]?huh|the|a|and|but|huh)?[.,!?\s]*$/i;
/** English, Tanglish and Tamil: "stop", "Stop Spidy", "niruthu", "நிறுத்து", "podhum"… */
export const isStop = (t: string) => STOP.test(t.trim()) || isStopPhrase(t);
export const isForAgent = (t: string) => t.trim().length > 1 && !FILLER.test(t.trim());

const GUIDE = /^(?:(?:can|could|would) you |please |hey )*(?:show me|point (?:to|at|out)|where(?:'s| is| are| do| can)|how (?:do|can|would|should) (?:i|you|we)|what(?:'s| is| are| does)|which|why|explain|teach me|tell me|highlight|circle|walk me through|guide me|help me find)\b/i;
const DO = /\b(?:for me|and (?:then )?(?:click|open|change|turn|set|do|press|type|send|run|enable|disable|switch|save)|go ahead|do it|just do)\b/i;
/** Asked to show or explain rather than to act. In guide mode the gate refuses every action. */
export const isGuide = (t: string) => (GUIDE.test(t.trim()) || isGuidePhrase(t)) && !DO.test(t) && !/^\s*(?:show me|find me)\s+(?:the )?(?:latest|news|results|videos?|pictures?|photos?|flights?)\b/i.test(t);

const RISK: [RegExp, string][] = [
  [/\b(?:send|sent|submit|reply(?: all)?|forward|post|publish|tweet|share|invite|comment)\b/i, 'sends or publishes something other people can see'],
  [/\b(?:delet(?:e|es|ing)|erase|remove|discard|wipe|format|empty (?:the )?(?:recycle bin|trash)|permanently|uninstall|reset|factory|don.t save)\b/i, 'may permanently remove something'],
  [/\b(?:buy|purchase|pay|payment|checkout|check out|place (?:your )?order|order now|subscribe|donate|transfer|withdraw|book now|confirm booking)\b/i, 'spends or moves money'],
  [/\b(?:sign in|log ?in|sign up|password|passcode|authori[sz]e|grant access|allow access|accept (?:the )?terms|i agree|unsubscribe|cancel (?:my |your )?(?:subscription|membership|account|order)|close account|sign out)\b/i, 'changes account access or an agreement'],
  [/\b(?:shut ?down|restart|run as administrator|disable (?:antivirus|firewall|protection))\b/i, 'changes how the computer runs'],
];
/** Sensitive-action review in English, Tamil script and Tanglish. Labels on screen and typed text are both judged. */
export const riskOf = (text: string): string | null => RISK.find(([r]) => r.test(text))?.[1] ?? riskMulti(text);
const MESSAGING = /\b(?:whatsapp|slack|teams|discord|telegram|signal|messenger|outlook|gmail|mail|thunderbird|skype|zoom|messages|linkedin|twitter|instagram|facebook|reddit|chatgpt|claude|gemini)\b/i;
const TERMINAL = /^(?:windowsterminal|cmd|powershell|pwsh|conhost|wsl|bash|mintty|alacritty|wezterm-gui)$/i;
const SHELL_DANGER = /\b(?:rm\s+-\w*[rf]|rmdir|rd\s+\/s|del\s|erase\s|remove-item|format(?:-volume)?\s|diskpart|reg\s+(?:delete|add)|bcdedit|shutdown|stop-computer|restart-computer|takeown|icacls|cipher\s+\/w|vssadmin|invoke-expression|iex|curl[^|]*\|\s*(?:sh|bash|iex)|set-executionpolicy|net\s+user|git\s+push|npm\s+publish|clear-disk|mkfs|dd\s+if=)/i;

export interface GateContext { guide: boolean; elements: UiElement[]; processName: string; windowTitle: string; task: string; private: boolean; ownWindow?: boolean;
  /** The person's own words in this task (task and follow-ups), to judge whether a web address came from them or from the screen. */
  words?: string; /** A coordinate click that hits no known control: nothing tells what it would press. */ unnamed?: boolean;
  /** The page address in front, when known: a channel or video address may repeat it. */ url?: string;
  /** Windows could not say which application is in front (no window, or one without a process): its controls are unknown. */ unidentified?: boolean;
  /** Window class of the window in front: "#32770" is a Windows dialog box. */ windowClass?: string;
  /** Keys still held down by earlier `hold` commands (shift, ctrl, alt, mouse). A later press is judged with them. */ held?: readonly string[] }
/** Roles a person presses. With no accessible name, nothing says what pressing one would do. */
const START_HOSTS = /^(?:SearchHost|SearchApp|SearchUI|StartMenuExperienceHost|ShellExperienceHost)(?:\.exe)?$/i;
const PRESSABLE = new Set(['Button', 'SplitButton', 'Hyperlink', 'MenuItem', 'ListItem', 'TreeItem', 'TabItem', 'CheckBox', 'RadioButton', 'Custom', 'Image', 'Group', 'Pane', 'DataItem', 'MenuBar', 'ToolBar']);
/** Dialog buttons that only close, go back or show more. Every other dialog button answers the dialog. */
const DIALOG_HARMLESS = /^(?:cancel|close|help|back|<\s*back|minimi[sz]e|maximi[sz]e|restore|more (?:info|information|details)|(?:show|hide) details|details)$/i;
const isDialog = (x: GateContext) => x.windowClass === '#32770';
/** A control that closes a tab, document or window, and the person's words that ask for closing (English, Tanglish, Tamil). */
const CLOSE_CONTROL = /^close(?:\s+(?:tab|tabs|window|document|file|this tab|all tabs|other tabs))?$/i, CLOSE_SAID = /\bclose\b|\bshut\b|moodu|மூடு/i;
const BROWSER = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|arc|iexplore)$/i;
/** Card numbers, Aadhaar-style 12-digit ids, IBAN-like strings: typed private data deserves a look first. */
const PRIVATE_NUMBER = /\b(?:\d[ -]?){13,19}\b|\b\d{4}\s?\d{4}\s?\d{4}\b|\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/;
const hostOf = (u: string) => { try { return new URL(/^[a-z][\w+.-]*:/i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
export type Verdict = { kind: 'allow' } | { kind: 'confirm'; why: string } | { kind: 'refuse'; why: string };

const ONE_APP = 'The person limited you to this one window, which is already open. Work with its controls: click #N, set #N "text", type or press.';
const NOT_A_FIELD = new Set(['Text', 'Button', 'CheckBox', 'RadioButton', 'Hyperlink', 'MenuItem', 'TabItem', 'Image', 'ScrollBar', 'TitleBar']);
const allow: Verdict = { kind: 'allow' };
/** A line break presses Enter: \n, a lone \r, and Unicode line/paragraph separators all count (Deep Audit F8). */
const ENTERS = /[\r\n\u0085\u2028\u2029]/;
/** Every command passes here before it can reach the mouse or keyboard. Labels on screen can raise the risk, never lower it. */
export function gate(c: Command, x: GateContext): Verdict {
  if (['say', 'answer', 'ask', 'note', 'remember', 'done', 'fail', 'box', 'circle', 'arrow', 'label', 'step', 'pointer', 'clear', 'wait', 'release'].includes(c.op)) return allow;
  // Navigating the current browser tab gets exactly the checks of opening a web address.
  if (c.op === 'go') return gate({ op: 'open', name: (c as { url: string }).url } as Command, x);
  if (x.guide) return { kind: 'refuse', why: 'The person asked to be shown, not to have it done. Draw and explain instead.' };
  const el = (n: number | undefined) => (n === undefined ? undefined : x.elements[n]);
  const missing = (n: number): Verdict => ({ kind: 'refuse', why: `There is no control #${n} in the current list.` });
  const confirm = (what: string, why: string): Verdict => ({ kind: 'confirm', why: `${what} This ${why}.` });
  const dialogRisk = () => (/\b(?:delete|permanently|cannot be undone|can.t be undone|pay|purchase|overwrite|replace)\b/i.test(x.elements.filter((e) => e.role === 'Text').map((e) => e.name).join(' ')) && x.elements.length < 25 ? 'answers a warning on screen' : null);

  switch (c.op) {
    case 'click': case 'move': case 'drag': {
      if (c.op === 'move') return allow;
      // An application Windows cannot name: none of its controls can be judged, so nothing in it is pressed unasked.
      if (x.unidentified && !x.ownWindow) return confirm(`${c.op === 'drag' ? 'Drag' : 'Click'} in a window Windows could not identify.`, 'is in an application whose controls cannot be checked, so it could be a Send, Delete or Buy button');
      const ends = c.op === 'drag' ? [c.from, c.to] : [c.at];
      for (const t of ends) {
        // A click by coordinates is judged by the smallest control under it.
        const e = 'el' in t ? el(t.el) : undefined; if ('el' in t && !e) return missing(t.el);
        if (e?.password) return { kind: 'refuse', why: 'That is a password field. The person has to fill it in.' };
        if (!e) continue;
        const r = riskOf(e.name) ?? (e.role === 'Button' && /^(?:ok|yes|confirm|continue|replace|overwrite)$/i.test(e.name.trim()) ? dialogRisk() : null);
        if (c.op === 'click' && r && PRESSABLE.has(e.role)) return confirm(`Click “${e.name}” in ${x.windowTitle || 'this window'}.`, r);
        // Fail closed: a control with no accessible name could be Send, Delete or Pay. Finding the element is not knowing it.
        if (c.op === 'click' && !isDialog(x) && CLOSE_CONTROL.test(e.name.trim()) && PRESSABLE.has(e.role) && !CLOSE_SAID.test(x.words ?? x.task)) return confirm(`Click “${e.name.trim()}” in ${x.windowTitle || 'this window'}.`, 'closes a tab, document or window you did not ask to close; unsaved work there could be lost');
        if (c.op === 'click' && !e.name.trim() && PRESSABLE.has(e.role)) return confirm(`Click an unnamed ${e.role} in ${x.windowTitle || 'this window'}.`, 'has no name to check first, so it could be a Send, Delete or Buy button');
        // A dialog box: only buttons that close it or show more are pressed unasked; any other button answers it.
        if (c.op === 'click' && isDialog(x) && ['Button', 'SplitButton', 'Hyperlink', 'CheckBox', 'RadioButton'].includes(e.role) && !DIALOG_HARMLESS.test(e.name.trim())) return confirm(`Click “${e.name.trim()}” in the dialog “${x.windowTitle || 'dialog'}”.`, 'answers a dialog box, and what it agrees to cannot be checked by name');
      }
      if (c.op === 'drag' && ends.some((t) => 'el' in t && /recycle bin|trash/i.test(el(t.el)?.name ?? ''))) return confirm('Drag into the Recycle Bin.', 'may remove something');
      if (c.op === 'drag' && ends.some((t) => !('el' in t))) return confirm('Drag between screen positions that are not named controls.', 'can move or drop something where it cannot be seen what it is');
      // Nothing under the point has a name (canvas apps, icon-only buttons, some web content): it could be Send or Delete.
      if (c.op === 'click' && x.unnamed) return confirm(`Click at a screen position in ${x.windowTitle || 'this window'} where no named control is.`, 'cannot be checked by name first, so it could be a Send, Delete or Buy button');
      return allow;
    }
    case 'type': case 'set': {
      // With Ctrl or Alt held, typed letters are shortcuts (Ctrl+W, Alt+F4…) that no check below would see.
      if ((x.held ?? []).some((h) => h === 'ctrl' || h === 'alt')) return { kind: 'refuse', why: `${(x.held ?? []).join('+')} is still held down, so typed letters would act as shortcuts. Release it first.` };
      const n = c.op === 'set' ? c.el : c.el, e = el(n); if (n !== undefined && !e) return missing(n);
      if (e?.password || (n === undefined && x.elements.some((q) => q.focused && q.password))) return { kind: 'refuse', why: 'That is a password field. The person has to fill it in.' };
      if (x.unidentified && !x.ownWindow) return confirm(`Type “${c.text.slice(0, 60)}” into a window Windows could not identify.`, 'goes to an application that cannot be checked first');
      if (n !== undefined && e && NOT_A_FIELD.has(e.role)) {
        const same = x.elements.findIndex((q) => q.role === 'Edit' && !q.password && q.name.trim().replace(/[:*]+$/, '').toLowerCase() === e.name.trim().replace(/[:*]+$/, '').toLowerCase());
        return { kind: 'refuse', why: `#${n} is a ${e.role}, not a field, so it cannot hold text.${same >= 0 ? ` The field with that name is #${same}.` : ''}` };
      }
      if (c.text.length > 4000) return { kind: 'refuse', why: 'Too long for one command. Split it.' };
      if (TERMINAL.test(x.processName)) { if (SHELL_DANGER.test(c.text)) return confirm(`Type this command: ${c.text.slice(0, 160)}`, 'can change or delete files and settings'); if (ENTERS.test(c.text)) return confirm(`Run this command: ${c.text.trim().slice(0, 160)}`, 'runs in a terminal'); }
      if (ENTERS.test(c.text) && MESSAGING.test(`${x.processName} ${x.windowTitle}`)) return confirm(`Type into ${x.windowTitle} and press Enter.`, 'may send a message');
      if (ENTERS.test(c.text) && BROWSER.test(x.processName) && !/address|search|url|find/i.test(e?.name ?? x.elements.find((q) => q.focused)?.name ?? '')) return confirm(`Type into ${x.windowTitle} and press Enter.`, 'may submit a web form');
      if (PRIVATE_NUMBER.test(c.text) && !PRIVATE_NUMBER.test(x.words ?? '')) return confirm(`Type “${c.text.slice(0, 60)}”.`, 'contains what looks like a card, account or ID number');
      return allow;
    }
    case 'press': {
      // Keys held down by an earlier `hold` are part of this press: hold ctrl + press enter is Ctrl+Enter.
      const norm = (s: string) => { const t = s.trim().toLowerCase(); return t === 'return' ? 'enter' : t === 'control' ? 'ctrl' : t === 'delete' ? 'del' : ['cmd', 'super', 'meta'].includes(t) ? 'win' : t; };
      const k = [...new Set([...(x.held ?? []).filter((h) => h !== 'mouse').map(norm), ...c.keys.split('+').map(norm).filter(Boolean)])], has = (...a: string[]) => a.length === k.length && a.every((s) => k.includes(s));
      if (has('shift', 'del')) return confirm('Press Shift+Delete.', 'deletes permanently, without the Recycle Bin');
      if (has('del') && (/^explorer$/i.test(x.processName) || MESSAGING.test(x.processName))) return confirm(`Press Delete in ${x.windowTitle}.`, 'may remove the selected items');
      if (has('ctrl', 'enter') || has('alt', 's') || has('ctrl', 'shift', 'enter')) return confirm(`Press ${c.keys} in ${x.windowTitle || 'this window'}.`, 'is a common send or submit shortcut');
      if ((has('ctrl', 'd') || has('ctrl', 'del') || has('ctrl', 'shift', 'del')) && (MESSAGING.test(`${x.processName} ${x.windowTitle}`) || BROWSER.test(x.processName))) return confirm(`Press ${c.keys} in ${x.windowTitle || 'this window'}.`, 'may delete or discard something');
      // Closing a tab or the whole browser window only on the person's own word (Skydive has no such check; SPIDY does).
      if (BROWSER.test(x.processName) && (has('ctrl', 'w') || has('ctrl', 'f4')) && !/\bclose\b|moodu|மூடு/i.test(x.words ?? x.task)) return confirm(`Close the tab “${x.windowTitle || 'this tab'}”.`, 'closes a browser tab you did not ask to close');
      // A browser shortcut that opens a save, print or open-file window nobody asked for (set 2, 31 Dec: the model pressed
      // Ctrl+S on a YouTube page and Chrome's Save As opened) is refused: nothing is lost, and the model is told why.
      if (BROWSER.test(x.processName) && (has('ctrl', 's') || has('ctrl', 'p') || has('ctrl', 'o') || has('ctrl', 'shift', 's')) && !/\b(?:save|print|download|open (?:a |the )?file|sav|சேவ்)\b/i.test(x.words ?? x.task)) return { kind: 'refuse', why: 'That shortcut opens a save, print or open-file window the person did not ask for. Do the step on the page instead.' };
      // Any app (head-to-head set 2, 31 Dec: in Notepad the model closed tabs nobody asked to close): a tab or window closed
      // only when the person said so.
      if (!BROWSER.test(x.processName) && (has('ctrl', 'w') || has('ctrl', 'f4') || has('alt', 'f4')) && !CLOSE_SAID.test(x.words ?? x.task)) return confirm(`Close “${x.windowTitle || 'this window'}”.`, 'closes a tab or window you did not ask to close; unsaved work there could be lost');
      if (BROWSER.test(x.processName) && (has('ctrl', 'shift', 'w') || has('alt', 'f4'))) return confirm(`Close the browser window “${x.windowTitle || 'browser'}”.`, 'closes every tab in this browser window');
      if (x.private && (k.includes('win') || has('alt', 'tab') || has('alt', 'shift', 'tab') || has('alt', 'esc') || has('ctrl', 'esc') || has('ctrl', 'shift', 'esc'))) return { kind: 'refuse', why: ONE_APP };
      if (has('win', 'r') || has('win', 'x') || has('win', 'l') || has('ctrl', 'alt', 'del')) return { kind: 'refuse', why: 'That shortcut is not allowed. Use open "Name" for apps and settings.' };
      // The Start key alone (or Start search) opens a box that can launch any program or command (Deep Audit F7.5).
      if (has('win') || has('win', 's') || has('win', 'q') || has('ctrl', 'esc')) return confirm(`Press ${c.keys}.`, 'opens Start or Windows search, where typed text can launch any program; open "Name" is the checked way to start an app');
      const activates = k.includes('enter') || has('space');
      // Enter in Start or Windows search runs whatever was typed there, which may be any program or command (Deep Audit F7.5).
      if (activates && START_HOSTS.test(x.processName)) return confirm(`Press ${c.keys} in Windows search.`, 'runs what is typed in Start or Windows search, which can be any program or command');
      if (activates && x.unidentified && !x.ownWindow) return confirm(`Press ${c.keys} in a window Windows could not identify.`, 'presses whatever has the focus in an application that cannot be checked');
      if (activates) {
        // Enter or Space presses the focused control: judged like a click on it.
        const f = x.elements.find((e) => e.focused);
        if (f && !f.name.trim() && ['Button', 'SplitButton', 'Hyperlink', 'MenuItem', 'ListItem', 'Custom', 'Image'].includes(f.role)) return confirm(`Press ${c.keys} on an unnamed ${f.role}.`, 'presses a control with no name to check first, so it could be a Send, Delete or Buy button');
        if (isDialog(x) && (!f || (['Button', 'SplitButton', 'Hyperlink'].includes(f.role) && !DIALOG_HARMLESS.test(f.name.trim())))) return confirm(`Press ${c.keys} in the dialog “${x.windowTitle || 'dialog'}”${f ? ` on “${f.name.trim()}”` : ''}.`, 'answers a dialog box, and what it agrees to cannot be checked by name');
      }
      if (k.includes('enter')) {
        if (TERMINAL.test(x.processName)) return confirm('Press Enter in the terminal.', 'runs the typed command');
        const f = x.elements.find((e) => e.focused), r = f ? riskOf(f.name) : null;
        if (r && f && ['Button', 'Hyperlink', 'MenuItem', 'SplitButton'].includes(f.role)) return confirm(`Press Enter on “${f.name}”.`, r);
        if (MESSAGING.test(`${x.processName} ${x.windowTitle}`) && !/address|search|url/i.test(f?.name ?? '')) return confirm(`Press Enter in ${x.windowTitle}.`, 'may send a message');
        if (BROWSER.test(x.processName) && f && f.role === 'Edit' && !/address|search|url|find/i.test(f.name)) return confirm(`Press Enter in “${f.name || 'a field'}” on ${x.windowTitle}.`, 'may submit a web form');
        const d = dialogRisk(); if (d) return confirm('Press Enter.', d);
      }
      return allow;
    }
    case 'open':
      if (x.private) return { kind: 'refuse', why: ONE_APP };
      if (/^[a-z][\w+.-]*:/i.test(c.name) && !/^(?:https?|mailto|ms-settings):/i.test(c.name)) return { kind: 'refuse', why: 'Only apps by name, and web, mail or Settings addresses, can be opened.' };
      // A web address is opened without asking only when its site is one the person named. One read from the screen could
      // carry what is on the screen out in its query string.
      // A YouTube channel or video address must be one the screen shows (a link's address, a shown @handle) or the person
      // gave: a made-up one opens the wrong channel or nothing. The site's search box finds it instead.
      if (!evidencedUrl(c.name, x.elements, x.url) && !evidencedUrl(c.name, ((x.words ?? '').match(/\S*youtu\S*/gi) ?? []).map((value) => ({ id: '', role: 'Text', name: '', rect: [0, 0, 0, 0] as [number, number, number, number], enabled: true, value })))) return { kind: 'refuse', why: 'That YouTube channel or video address is not on the screen, so it may be made up. Click the channel or video in the list, or type its name in the site\'s search box.' };
      // A Settings page is a system change the person did not necessarily ask for; security and privacy pages always ask (Deep Audit F7.4).
      if (/^ms-settings:/i.test(c.name)) {
        const page = c.name.slice(12).toLowerCase(), said = (x.words ?? x.task).toLowerCase();
        if (SENSITIVE_SETTINGS.test(page) || !/\bsettings?\b|செட்டிங்/.test(said)) return confirm(`Open the Windows Settings page ${c.name.slice(0, 80)}.`, SENSITIVE_SETTINGS.test(page) ? 'opens a security, privacy or account page of Windows' : 'opens Windows Settings, which you did not ask for');
        return allow;
      }
      if (/^(?:https?:|mailto:)/i.test(c.name) || /^(?:www\.)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/|$)/i.test(c.name)) {
        const h = hostOf(c.name), said = (x.words ?? x.task).toLowerCase(), site = h.split('.').slice(-2, -1)[0] ?? '';
        if (/^mailto:/i.test(c.name)) return confirm(`Start an email to ${c.name.slice(7, 80)}.`, 'prepares a message to someone');
        // A search on a known search engine whose query is only the person's own words carries nothing off the screen
        // ("Open Chrome and search for Python documentation": google.com/search?q=Python+documentation).
        if (!ownSearch(c.name, said) && (!h || !(said.includes(h) || siteSaid(site, h, said)))) return confirm(`Open ${c.name.slice(0, 120)}.`, 'is a web address you did not name, so it may have come from the screen');
        // The site was named, but its path, query or fragment could still carry what is on the screen out of the computer
        // (google.com/?q=<secret>). Words the person said, or a link the screen itself shows, are fine (Deep Audit F7.1).
        if (!ownSearch(c.name, said) && !tailSaid(c.name, said) && !linkShown(c.name, x.elements, x.url) && !(YT_IDENTITY.test(c.name) && evidencedUrl(c.name, x.elements, x.url))) return confirm(`Open ${c.name.slice(0, 120)}.`, 'adds a path or search text you did not say to the address, so it may carry what is on the screen');
      }
      return allow;
    case 'focus': case 'scroll': case 'hold': return allow;
  }
  return { kind: 'refuse', why: 'Unknown command.' };
}

/** Settings pages that change security, privacy, accounts or recovery. */
const SENSITIVE_SETTINGS = /windowsdefender|privacy|signinoptions|accounts|yourinfo|emailandaccounts|otherusers|family|developers|recovery|windowsupdate|backup|network-proxy|network-vpn|defaultapps|startupapps|appsfeatures|optionalfeatures/;
/** Every word in an address's path, query and fragment was said by the person (a bare site address has none). */
export function tailSaid(address: string, said: string): boolean {
  let u: URL; try { u = new URL(/^[a-z][\w+.-]*:/i.test(address) ? address : `https://${address}`); } catch { return false; }
  const tail = `${decodeURIComponent(u.pathname.replace(/\/+$/, ''))} ${[...u.searchParams.values()].join(' ')} ${decodeURIComponent(u.hash.slice(1))}`;
  const words = tail.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0);
  if (!words.length) return true;
  const spoken = said.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean), heard = new Set(spoken), joined = spoken.join('');
  // Harmless structure words of common sites ("watch", "search", "results", "wiki"...) carry nothing from the screen;
  // a handle like "aiwiththiru" is the person's "AI with Thiru" written without spaces.
  return words.every((w) => heard.has(w) || STRUCTURE.has(w) || (w.length >= 4 && joined.includes(w)));
}
const STRUCTURE = new Set(['watch', 'search', 'results', 'search_query', 'wiki', 'en', 'www', 'index', 'html', 'php', 'home', 'videos', 'shorts', 'featured', 'playlists', 'streams', 'about', 'feed', 'trending', 'subscriptions', 'news', 'maps', 'images', 'q', 'hl', 'gl', 'c', 'channel', 'user']);
/** The address is a link the screen shows (a control's value or the page in front): going there is like clicking it. */
export function linkShown(address: string, elements: UiElement[], current?: string): boolean {
  const k = urlKey(address);
  return [...elements.map((e) => e.value ?? ''), current ?? ''].some((v) => v && /^(?:https?:\/\/|www\.)/i.test(v) && urlKey(v) === k);
}

/** YouTube addresses that name one channel or one video: such an address must come from the screen, never be made up. */
const YT_IDENTITY = /^(?:https?:\/\/)?(?:(?:www|m)\.)?(?:youtube\.com\/(?:@|channel\/|c\/|user\/|watch\b|shorts\/|playlist\b|live\/)|youtu\.be\/)/i;
const urlKey = (u: string) => u.trim().replace(/^https?:\/\//i, '').replace(/^(?:www|m)\.(?=youtube\.com)/i, '').replace(/[?&](?:pp|si|feature|t)=[^&]*/g, '').replace(/\/+$/, '').toLowerCase();
/**
 * May the browser be sent to this address? true for anything that does not name one YouTube channel or video;
 * for one that does, only when a control on the screen carries that address (a link's value), or its handle is shown.
 */
export function evidencedUrl(url: string, elements: UiElement[], currentUrl?: string): boolean {
  if (!YT_IDENTITY.test(url)) return true;
  const k = urlKey(url), base = k.replace(/\/(?:videos|featured|shorts|streams|playlists|about)$/, '');
  const known = [...elements.map((e) => e.value ?? ''), currentUrl ?? ''].filter((v) => /youtu/i.test(v) || /^\/(?:@|channel\/|c\/|user\/|watch\?|shorts\/)/i.test(v)).map((v) => urlKey(v.startsWith('/') ? `youtube.com${v}` : v));
  if (known.some((v) => v === k || v === base || v.replace(/\/(?:videos|featured|shorts|streams|playlists|about)$/, '') === base)) return true;
  const handle = /youtube\.com\/(@[\w.-]+)/i.exec(k)?.[1];
  return !!handle && elements.some((e) => e.name.toLowerCase().split(/[\s•·]+/).includes(handle));
}

const CONTAINER = new Set(['Document', 'Window', 'Pane', 'TitleBar']);
/** The smallest known control that contains a point: names a coordinate click so the gate can judge it. */
export function elementAt(elements: UiElement[], x: number, y: number): number {
  let best = -1, area = Infinity;
  // A window, pane or page is a container, not the thing pressed: a point that hits only a container stays unnamed (fail closed).
  elements.forEach((e, i) => { const [a, b, w, h] = e.rect; if (!CONTAINER.has(e.role) && x >= a && y >= b && x < a + w && y < b + h && w * h < area && (e.role !== 'Text' || best < 0)) { best = i; area = w * h; } });
  return best;
}

/** A results page of Google, Bing or DuckDuckGo whose query words all appear in what the person said; nothing else in the address. */
export function ownSearch(address: string, said: string): boolean {
  let u: URL; try { u = new URL(/^https?:/i.test(address) ? address : `https://${address}`); } catch { return false; }
  const host = u.hostname.toLowerCase().replace(/^www\./, ''), path = u.pathname.replace(/\/+$/, '');
  const engine = (host === 'google.com' && path === '/search') || (host === 'bing.com' && path === '/search') || (host === 'duckduckgo.com' && path === '');
  if (!engine || u.hash || [...u.searchParams.keys()].some((k) => k !== 'q')) return false;
  const words = (u.searchParams.get('q') ?? '').toLowerCase().split(/\s+/).filter(Boolean), heard = new Set(said.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  return words.length > 0 && words.every((w) => heard.has(w.replace(/[^\p{L}\p{N}]/gu, '')) && /^[\p{L}\p{N}'-]+$/u.test(w));
}

/**
 * The person named this site: a well-known site ("YouTube", "Wikipedia"), or the word used as a site: "open X", "go to X",
 * "visit X", "X website/site/page", Tanglish "X open pannu", "X-ku po". A word that only appears in the task is not enough
 * (head-to-head, 30 Dec: "draw a sunset" let Qwen open sunset.com without asking).
 */
export function siteSaid(site: string, host: string, said: string): boolean {
  if (site.length < 3) return false;
  const known = Object.entries(EARLY_SITES).some(([k, v]) => v.replace(/^www\./, '') === host.replace(/^www\./, '') && said.includes(k));
  const w = site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return known || new RegExp(`\\b(?:go\\s+to|open|visit|launch|start)\\s+(?:the\\s+|my\\s+)?${w}\\b|\\b${w}(?:-?(?:a|ai|ah))?\\s+(?:website|site|page|open|po\\b|ku\\s+po)|\\b${w}-?(?:ku|kku)\\s+po`, 'i').test(said);
}
