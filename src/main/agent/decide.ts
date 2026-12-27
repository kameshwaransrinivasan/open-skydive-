import type { UiElement } from '../../shared/types';
import type { Command } from './commands';
import { isGuidePhrase, isStopPhrase, openTanglish, riskMulti } from '../spidy/language';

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

export interface GateContext { guide: boolean; elements: UiElement[]; processName: string; windowTitle: string; task: string; private: boolean; ownWindow?: boolean }
export type Verdict = { kind: 'allow' } | { kind: 'confirm'; why: string } | { kind: 'refuse'; why: string };

const ONE_APP = 'The person limited you to this one window, which is already open. Work with its controls: click #N, set #N "text", type or press.';
const NOT_A_FIELD = new Set(['Text', 'Button', 'CheckBox', 'RadioButton', 'Hyperlink', 'MenuItem', 'TabItem', 'Image', 'ScrollBar', 'TitleBar']);
const allow: Verdict = { kind: 'allow' };
/** Every command passes here before it can reach the mouse or keyboard. Labels on screen can raise the risk, never lower it. */
export function gate(c: Command, x: GateContext): Verdict {
  if (['say', 'answer', 'ask', 'note', 'remember', 'done', 'fail', 'box', 'circle', 'arrow', 'label', 'step', 'clear', 'wait', 'release'].includes(c.op)) return allow;
  if (x.guide) return { kind: 'refuse', why: 'The person asked to be shown, not to have it done. Draw and explain instead.' };
  const el = (n: number | undefined) => (n === undefined ? undefined : x.elements[n]);
  const missing = (n: number): Verdict => ({ kind: 'refuse', why: `There is no control #${n} in the current list.` });
  const confirm = (what: string, why: string): Verdict => ({ kind: 'confirm', why: `${what} This ${why}.` });
  const dialogRisk = () => (/\b(?:delete|permanently|cannot be undone|can.t be undone|pay|purchase|overwrite|replace)\b/i.test(x.elements.filter((e) => e.role === 'Text').map((e) => e.name).join(' ')) && x.elements.length < 25 ? 'answers a warning on screen' : null);

  switch (c.op) {
    case 'click': case 'move': case 'drag': {
      if (c.op === 'move') return allow;
      const ends = c.op === 'drag' ? [c.from, c.to] : [c.at];
      for (const t of ends) {
        // A click by coordinates is judged by the smallest control under it.
        const e = 'el' in t ? el(t.el) : undefined; if ('el' in t && !e) return missing(t.el);
        if (e?.password) return { kind: 'refuse', why: 'That is a password field. The person has to fill it in.' };
        if (!e) continue;
        const r = riskOf(e.name) ?? (e.role === 'Button' && /^(?:ok|yes|confirm|continue|replace|overwrite)$/i.test(e.name.trim()) ? dialogRisk() : null);
        if (c.op === 'click' && r && ['Button', 'Hyperlink', 'MenuItem', 'ListItem', 'SplitButton', 'CheckBox', 'Custom', 'Group', 'Image'].includes(e.role)) return confirm(`Click “${e.name}” in ${x.windowTitle || 'this window'}.`, r);
      }
      if (c.op === 'drag' && ends.some((t) => 'el' in t && /recycle bin|trash/i.test(el(t.el)?.name ?? ''))) return confirm('Drag into the Recycle Bin.', 'may remove something');
      return allow;
    }
    case 'type': case 'set': {
      const n = c.op === 'set' ? c.el : c.el, e = el(n); if (n !== undefined && !e) return missing(n);
      if (e?.password || (n === undefined && x.elements.some((q) => q.focused && q.password))) return { kind: 'refuse', why: 'That is a password field. The person has to fill it in.' };
      if (n !== undefined && e && NOT_A_FIELD.has(e.role)) {
        const same = x.elements.findIndex((q) => q.role === 'Edit' && !q.password && q.name.trim().replace(/[:*]+$/, '').toLowerCase() === e.name.trim().replace(/[:*]+$/, '').toLowerCase());
        return { kind: 'refuse', why: `#${n} is a ${e.role}, not a field, so it cannot hold text.${same >= 0 ? ` The field with that name is #${same}.` : ''}` };
      }
      if (c.text.length > 4000) return { kind: 'refuse', why: 'Too long for one command. Split it.' };
      if (TERMINAL.test(x.processName)) { if (SHELL_DANGER.test(c.text)) return confirm(`Type this command: ${c.text.slice(0, 160)}`, 'can change or delete files and settings'); if (c.text.includes('\n')) return confirm(`Run this command: ${c.text.trim().slice(0, 160)}`, 'runs in a terminal'); }
      if (c.text.includes('\n') && MESSAGING.test(`${x.processName} ${x.windowTitle}`)) return confirm(`Type into ${x.windowTitle} and press Enter.`, 'may send a message');
      return allow;
    }
    case 'press': {
      const k = c.keys.split('+').map((s) => (s === 'return' ? 'enter' : s === 'control' ? 'ctrl' : s === 'delete' ? 'del' : ['cmd', 'super', 'meta'].includes(s) ? 'win' : s)), has = (...a: string[]) => a.length === k.length && a.every((s) => k.includes(s));
      if (has('shift', 'del')) return confirm('Press Shift+Delete.', 'deletes permanently, without the Recycle Bin');
      if (has('del') && (/^explorer$/i.test(x.processName) || MESSAGING.test(x.processName))) return confirm(`Press Delete in ${x.windowTitle}.`, 'may remove the selected items');
      if (x.private && (k.includes('win') || has('alt', 'tab') || has('alt', 'shift', 'tab') || has('alt', 'esc') || has('ctrl', 'esc') || has('ctrl', 'shift', 'esc'))) return { kind: 'refuse', why: ONE_APP };
      if (has('win', 'r') || has('win', 'x') || has('win', 'l') || has('ctrl', 'alt', 'del')) return { kind: 'refuse', why: 'That shortcut is not allowed. Use open "Name" for apps and settings.' };
      if (k.includes('enter')) {
        if (TERMINAL.test(x.processName)) return confirm('Press Enter in the terminal.', 'runs the typed command');
        const f = x.elements.find((e) => e.focused), r = f ? riskOf(f.name) : null;
        if (r && f && ['Button', 'Hyperlink', 'MenuItem', 'SplitButton'].includes(f.role)) return confirm(`Press Enter on “${f.name}”.`, r);
        if (MESSAGING.test(`${x.processName} ${x.windowTitle}`) && !/address|search|url/i.test(f?.name ?? '')) return confirm(`Press Enter in ${x.windowTitle}.`, 'may send a message');
        const d = dialogRisk(); if (d) return confirm('Press Enter.', d);
      }
      return allow;
    }
    case 'open':
      if (x.private) return { kind: 'refuse', why: ONE_APP };
      if (/^[a-z][\w+.-]*:/i.test(c.name) && !/^(?:https?|mailto|ms-settings):/i.test(c.name)) return { kind: 'refuse', why: 'Only apps by name, and web, mail or Settings addresses, can be opened.' };
      return allow;
    case 'focus': case 'scroll': case 'hold': case 'investigate': return allow;
    case 'rebuild': return confirm(`Start rebuilding ${c.target}.`, 'runs your coding agent, which writes code and uses your plan or credits');
  }
  return { kind: 'refuse', why: 'Unknown command.' };
}
/** "Open Notepad" and nothing more: the app's name. Such a request needs no planning. */
export function plainOpen(task: string): string | null {
  task = task.replace(/\s+/g, ' ').trim();
  const m = /^(?:(?:hey )?spidy[, ]+)?(?:(?:hey|hi|ok|okay)[,.!]? )?(?:please |can you |could you |hey )*(?:open|launch|start)(?: up)? (?:the )?([\p{L}\p{N}][\p{L}\p{N} .+&-]{1,40}?)(?: app| application)?(?: for me)?(?:,? please)?[.!?]*$/iu.exec(task.trim()) ?? (() => { const n = openTanglish(task); return n ? [n, n] : null; })();
  if (!m || /\b(?:and|then|in|on|with|to|from|a|an|new|my|this|that|it|file|folder|tab|menu|link|button|page|window|settings?|preferences|options|email|message|website)\b/i.test(m[1])) return null;
  return m[1].trim();
}
/** The control a "show me where" request names, when the model explained but forgot to point. */
export function namedControl(task: string, elements: UiElement[]): number {
  const words = (s: string) => ` ${s.toLowerCase().replace(/&/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `, t = words(task); let best = -1, score = 0;
  if (!/ (?:show me|where|point|highlight|circle|find) /.test(t)) return -1;
  elements.forEach((e, i) => {
    const n = words(e.name); if (n.trim().length < 3 || /^ (?:the|where|show|find|point|menu|button|circle|highlight) $/.test(n) || ['Text', 'Document', 'Pane', 'Window', 'Group', 'Image'].includes(e.role) || !t.includes(n)) return;
    const s = n.length + (t.includes(`${n}menu `) && /Menu/.test(e.role) ? 5 : 0) + (t.includes(`${n}button `) && e.role === 'Button' ? 5 : 0); if (s > score) { best = i; score = s; }
  });
  return best;
}
/** The smallest known control that contains a point: names a coordinate click so the gate can judge it. */
export function elementAt(elements: UiElement[], x: number, y: number): number {
  let best = -1, area = Infinity;
  elements.forEach((e, i) => { const [a, b, w, h] = e.rect; if (e.role !== 'Document' && x >= a && y >= b && x < a + w && y < b + h && w * h < area && (e.role !== 'Text' || best < 0)) { best = i; area = w * h; } });
  return best;
}
