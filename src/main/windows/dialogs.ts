// Universal popup / dialog reading (Phase 5.2). Facts come from Windows (handle, owner, process, class) and from UI
// Automation (the text and controls the dialog itself exposes). Nothing here guesses: a message that cannot be read is
// reported as unreadable, and the category is "unknown" unless the dialog's own words name it.
import type { Rect, UiElement, WindowInfo } from '../../shared/types';

export type DialogCategory = 'activation' | 'error' | 'update' | 'login' | 'permission' | 'save-changes' | 'file-dialog' | 'missing-dependency'
  | 'install-repair' | 'security' | 'browser-notification' | 'first-run' | 'crash' | 'unknown';
export const CATEGORY_LABEL: Record<DialogCategory, string> = {
  activation: 'activation or licensing warning', error: 'application error', update: 'update notification', login: 'login or authentication prompt',
  permission: 'permission request', 'save-changes': 'save-changes confirmation', 'file-dialog': 'file Open/Save dialog', 'missing-dependency': 'missing dependency',
  'install-repair': 'installation or repair prompt', security: 'security warning', 'browser-notification': 'browser notification', 'first-run': 'first-time setup',
  crash: 'crash report', unknown: 'unfamiliar dialog',
};
/** safe: changes nothing important. decision: the person's choice. destructive: can lose work or data. sensitive: grants, sends, signs in, licenses or pays. */
export type ButtonRisk = 'safe' | 'decision' | 'destructive' | 'sensitive';
/** `index` = position in the elements the dialog was read from; `id`/`rect` = that element (UI Automation id, screen rect). */
export interface DialogButton { name: string; meaning: string; risk: ButtonRisk; index: number; id?: string; rect?: Rect }
export interface DialogInfo {
  hwnd: number; pid: number; process: string; app: string; title: string; className: string;
  /** The dialog's own visible text, as UI Automation exposes it ('' = nothing readable). */ message: string;
  category: DialogCategory; categoryLabel: string; evidence: string[];
  owner: { hwnd: number; title: string; process: string } | null;
  buttons: DialogButton[]; inputs: { name: string; password: boolean }[];
  needsUser: boolean; recommended: string; confidence: 'high' | 'medium' | 'low';
  /** Same dialog, same words: used so one popup is explained once. */ key: string;
}

const FRIENDLY: Record<string, string> = { powerpnt: 'PowerPoint', winword: 'Word', excel: 'Excel', notepad: 'Notepad', explorer: 'File Explorer', chrome: 'Google Chrome', msedge: 'Microsoft Edge', mspaint: 'Paint', onenote: 'OneNote', outlook: 'Outlook', werfault: 'Windows Error Reporting', consent: 'User Account Control' };
export const appName = (process: string, title = '') => FRIENDLY[process.toLowerCase().replace(/\.exe$/, '')] ?? (/ - ([^-]+)$/.exec(title)?.[1]?.trim() || title.trim() || process);

/** Window classes that are dialogs by construction: the standard dialog, Office's dialogs (NUIDialog, bosa_sdm_*), WPF/XAML message boxes. */
export const DIALOG_CLASSES = /^(?:#32770|NUIDialog|bosa_sdm_\w+|MsoSplash)$/;
const TITLE_BAR = /^(?:Close|Minimi[sz]e|Maximi[sz]e|Restore|System|System Menu)$/i;
/**
 * A window is a dialog when Windows says so (the standard dialog class #32770, the crash reporter), or when it is owned by
 * another window and smaller than it (modal and modeless popups: Office's NUIDialog, the Activation Wizard, Save prompts).
 */
export function isDialogWindow(w: WindowInfo, all: WindowInfo[] = []): boolean {
  if (w.menu) return false;
  if (DIALOG_CLASSES.test(w.className) || /^werfault$/i.test(w.process)) return true;
  if (!w.owner) return false;
  const o = all.find((x) => x.hwnd === w.owner);
  return !o || w.rect[2] * w.rect[3] < o.rect[2] * o.rect[3];
}
/** The popup the person is facing: the foreground dialog, else a dialog owned by (or sharing the process of) the active window. */
export function findPopup(all: WindowInfo[], active: WindowInfo | null): WindowInfo | null {
  const dialogs = all.filter((w) => !w.minimized && isDialogWindow(w, all));
  return dialogs.find((w) => w.foreground) ?? (active ? dialogs.find((w) => w.owner === active.hwnd) ?? dialogs.find((w) => w.pid === active.pid && w.hwnd !== active.hwnd) ?? null : null) ?? (active && isDialogWindow(active, all) ? active : null);
}

const RULES: [DialogCategory, RegExp][] = [
  ['crash', /stopped working|has stopped|closed unexpectedly|not responding|crash(?:ed)?\b|a problem caused the program|check online for a solution/i],
  ['activation', /\bactivat|product key|\blicen[cs]|unlicensed|subscription (?:has )?expired|genuine|corporate network/i],
  ['save-changes', /save (?:your )?changes|want to save|unsaved|don.?t save/i],
  ['file-dialog', /^(?:save as|open|save|browse|select (?:a )?file|choose (?:a )?file)\b|\bfile name:?/i],
  ['login', /\bsign in\b|\blog ?in\b|\bpassword\b|\busername\b|\bcredential|enter your (?:email|account)/i],
  ['browser-notification', /show notifications|wants to send you notifications|notification/i],
  ['permission', /\ballow\b|\bpermission|access to your|wants to (?:use|access)|\bcamera\b|\bmicrophone\b|\blocation\b|user account control|make changes to your device/i],
  ['security', /security|unsafe|malware|virus|unknown publisher|smartscreen|certificate|protected view|potentially harmful|untrusted|blocked/i],
  ['update', /\bupdate|new version|upgrade|restart to (?:finish|apply)/i],
  ['missing-dependency', /missing|\.dll\b|is required|requires|could not (?:be )?find|was not found|runtime/i],
  ['install-repair', /\binstall|\brepair|\bsetup\b|uninstall|configur/i],
  ['first-run', /welcome|get started|first time|what.s new|take a tour|let.s get/i],
  ['error', /\berror\b|failed|cannot|can.t|couldn.t|unable to|invalid|exception|unexpected/i],
];
export function classify(title: string, message: string, buttons: string[], process: string): { category: DialogCategory; evidence: string[] } {
  if (/^werfault$/i.test(process)) return { category: 'crash', evidence: ['Windows Error Reporting window'] };
  const text = `${title}\n${message}\n${buttons.join('\n')}`;
  for (const [cat, re] of RULES) {
    const hits = [...text.matchAll(new RegExp(re.source, 'gi'))].map((m) => m[0]);
    if (hits.length) return { category: cat, evidence: [...new Set(hits.map((h) => h.toLowerCase()))].slice(0, 5) };
  }
  return { category: 'unknown', evidence: [] };
}

const MEANINGS: [RegExp, string, ButtonRisk][] = [
  [/^don.?t save$|^discard|^delete\b|^remove\b|^erase|^overwrite|^replace\b/i, 'closes or proceeds without keeping the changes or data; they are lost', 'destructive'],
  [/^save( as)?$|^save\b/i, 'saves the changes (or the file) first', 'decision'],
  [/^keep (?:it )?(?:disabled|blocked|off)|^stay (?:safe|protected)|^don.?t (?:run|open|enable)/i, 'keeps it blocked; nothing runs', 'safe'],
  [/^enable (?:content|macros|editing|all)/i, 'enables the blocked content (macros or code in it can run)', 'sensitive'],
  [/^close (?:the )?program|^end (?:task|now)|^close (?:the )?app/i, 'closes the app; unsaved work in it may be lost', 'destructive'],
  [/^cancel$|^go back$|^back$/i, 'goes back; nothing changes', 'safe'],
  [/^close$|^x$/i, 'closes this window without making a choice in it', 'safe'],
  [/change product key|enter (?:a )?(?:product )?key|activate/i, 'asks for a product key or starts activation: needs a genuine key from your license', 'sensitive'],
  [/^allow|^grant|^accept$|^agree|^yes, allow|^always allow|^trust/i, 'gives the permission or accepts what it asks', 'sensitive'],
  [/^(?:deny|block|don.?t allow|decline|never)\b/i, 'refuses what it asks', 'decision'],
  [/^sign in|^log ?in|^connect$|^continue with/i, 'signs in with an account', 'sensitive'],
  [/^send|^report|^submit|^share|^publish|^pay|^buy|^purchase|^subscribe/i, 'sends, submits or pays: information leaves this computer', 'sensitive'],
  [/^(?:update|install|repair|upgrade|restart)\b|now$/i, 'starts the update, installation, repair or restart', 'decision'],
  [/later|remind me|not now|skip|dismiss|no thanks/i, 'puts it off; nothing changes now', 'safe'],
  [/^retry|^try again/i, 'tries the same thing again', 'decision'],
  [/^ignore|^continue|^proceed|^run anyway|^open anyway|^keep/i, 'goes ahead despite the warning', 'decision'],
  [/^(?:ok|okay|got it)$/i, 'acknowledges the message and closes it', 'decision'],
  [/^yes$/i, 'answers yes to the question shown', 'decision'],
  [/^no$/i, 'answers no to the question shown', 'decision'],
  [/^help$|learn more|more info|details|what.s this/i, 'shows more information', 'safe'],
];
export function buttonMeaning(name: string): { meaning: string; risk: ButtonRisk } {
  const n = name.trim(); for (const [re, meaning, risk] of MEANINGS) if (re.test(n)) return { meaning, risk };
  return { meaning: 'unknown: its effect is not clear from its name', risk: 'decision' };
}

const NEXT: Record<DialogCategory, string> = {
  activation: 'Office/the app is not activated. If a college or organisation gave the license, check the activation details with their IT administrator; for a personal license, verify the edition and license are genuine. SPIDY never enters product keys or works around activation.',
  'save-changes': 'Decide whether to keep the changes: Save keeps them, Don\'t Save discards them, Cancel goes back. SPIDY waits for your choice and never discards work by itself.',
  'file-dialog': 'Choose the folder and file name (or cancel). SPIDY can fill them in when you say which.',
  login: 'This asks for sign-in. SPIDY never types credentials; sign in yourself if you trust it, or cancel.',
  permission: 'Decide whether this app should get that permission. SPIDY never grants a permission without your answer.',
  security: 'Read the warning carefully; continue only if you trust the source. SPIDY will not bypass it by itself.',
  update: 'Update now or later. Updating may restart the app.',
  'missing-dependency': 'A required component seems missing. Reinstall or repair the app, or install the component from its official source.',
  'install-repair': 'Decide whether to run the installation or repair; it can change installed software.',
  'browser-notification': 'Decide whether this site may show notifications (Block is the cautious choice).',
  'first-run': 'A first-time setup screen: go through it or close it.',
  crash: 'The app stopped or crashed. Unsaved work may be lost or offered for recovery when it restarts; SPIDY will not restart it or discard recovery data by itself.',
  error: 'Read the error; note what you were doing. Retrying or closing the dialog are the usual options.',
  unknown: 'SPIDY does not recognise this dialog. Read it and tell SPIDY what to do; it will not click anything on it by itself.',
};

/** Reads a dialog from its own UI Automation elements (`elements` = the dialog window's controls). */
export function readDialog(w: WindowInfo, elements: UiElement[], all: WindowInfo[] = [], ownerInfo?: WindowInfo | null): DialogInfo {
  // The owner may be a hidden window (not in the list): it is then described by handle (ownerInfo).
  const ownerW = w.owner ? all.find((x) => x.hwnd === w.owner) ?? ownerInfo ?? null : null;
  const title = w.title.trim();
  const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
  const texts: string[] = [];
  for (const e of elements) {
    if (e.password) continue;
    if (e.role === 'Text' || ((e.role === 'Document' || e.role === 'Edit') && e.value && !e.enabled)) { const t = clean(e.role === 'Text' ? e.name : e.value ?? ''); if (t && t !== title && !texts.includes(t)) texts.push(t); }
  }
  const buttons: DialogButton[] = [];
  elements.forEach((e, index) => {
    if ((e.role !== 'Button' && e.role !== 'Hyperlink' && e.role !== 'SplitButton') || !e.name.trim()) return;
    const name = clean(e.name); if (TITLE_BAR.test(name) && name.toLowerCase() !== 'close') return;
    if (buttons.some((b) => b.name === name)) return;
    buttons.push({ name, index, id: e.id, rect: e.rect, ...buttonMeaning(name) });
  });
  const inputs = elements.filter((e) => (e.role === 'Edit' || e.role === 'ComboBox') && (e.enabled || e.password)).map((e) => ({ name: clean(e.name) || (e.password ? 'password field' : 'text box'), password: !!e.password }));
  const message = texts.join(' ').slice(0, 1200);
  const { category, evidence } = classify(title, message, buttons.map((b) => b.name), w.process);
  const choice = buttons.some((b) => b.risk !== 'safe' && !/^(?:ok|okay|close)$/i.test(b.name));
  const needsUser = choice || inputs.length > 0 || ['activation', 'save-changes', 'permission', 'login', 'security', 'crash'].includes(category);
  const confidence: DialogInfo['confidence'] = !message ? 'low' : category === 'unknown' ? 'low' : evidence.length >= 2 ? 'high' : 'medium';
  return {
    hwnd: w.hwnd, pid: w.pid, process: w.process, app: appName(ownerW?.process ?? w.process, ownerW?.title || w.title), title, className: w.className,
    message, category, categoryLabel: CATEGORY_LABEL[category], evidence,
    owner: ownerW ? { hwnd: ownerW.hwnd, title: ownerW.title, process: ownerW.process } : null,
    buttons, inputs, needsUser, recommended: NEXT[category], confidence,
    key: `${w.hwnd}|${title}|${message.slice(0, 200)}`,
  };
}

/** Plain lines for the planner's turn message: what the popup is, what it says, what each button does. */
export function popupLines(d: DialogInfo, numbered = true): string {
  const lines = [`A popup is on screen: "${d.title || '(untitled)'}" from ${d.app}${d.owner ? ` (owned by "${d.owner.title.slice(0, 60)}")` : ''}. Kind: ${d.categoryLabel} (confidence ${d.confidence}).`];
  lines.push(d.message ? `It says: "${d.message.slice(0, 500)}"` : 'Its text could not be read; do not guess what it says.');
  if (d.buttons.length) lines.push(`Its buttons: ${d.buttons.map((b) => `${numbered ? `#${b.index} ` : ''}"${b.name}" (${b.meaning})`).join('; ')}.`);
  if (d.inputs.length) lines.push(`Its fields: ${d.inputs.map((i) => (i.password ? 'a password field (never type into it)' : `"${i.name}"`)).join(', ')}.`);
  lines.push(`Suggested next step: ${d.recommended}`);
  lines.push(d.needsUser ? 'This popup needs the person\'s decision: do not press its buttons unless the person told you which one; ask them.' : 'This popup is informational.');
  return lines.join('\n');
}

const TANGLISH = /\b(?:pannu|pannunga|panna|aagala|aaguthu|venum|venaam|vendam|enna|sollu|illa|irukku|podu|paaru|da|pa|machan|thirandhu|open pannu|close pannu|nu|la)\b/i;
export const isTanglish = (s: string) => TANGLISH.test(s);
const FORBIDDEN = /counterfeit|pirat|\bcrack|\bfake\b|illegal|activator|\bkms\b|keygen|[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}/i;
/**
 * Checks Qwen's explanation against the dialog it explains: it must say something, ask the person, never accuse the
 * software of being counterfeit or suggest keys/activators/bypasses, and not name an app the dialog is not from.
 */
const HINDI = /\b(?:hai|hain|ka|ki|ke|mein|nahi|karna|karega|jiska|matlab|aur|gaya|chahta|chahiye|kya|yeh|woh|iske|isme|apka|aapko)\b/gi;
const STOP = new Set(['there', 'their', 'these', 'those', 'which', 'would', 'could', 'should', 'about', 'after', 'before', 'because', 'cannot', 'please', 'click', 'button', 'window', 'popup']);
export function checkExplanation(text: string, d: DialogInfo, o: { tanglish?: boolean } = {}): { ok: boolean; problems: string[] } {
  const p: string[] = [], t = text.trim();
  if (o.tanglish && (t.match(HINDI)?.length ?? 0) >= 2) p.push('Hindi words instead of Tamil');
  if (t.length < 20) p.push('empty or too short');
  if (FORBIDDEN.test(t)) p.push('mentions counterfeit/piracy/keys/activators');
  if (!/\?\s*$/.test(t) && !/\?/.test(t.slice(-200))) p.push('does not ask the person what to do');
  const appWords = [d.app, d.process, ...d.title.split(/\s+/)].map((s) => s.toLowerCase()).filter((s) => s.length > 3);
  if (!appWords.some((w) => t.toLowerCase().includes(w))) p.push('does not name the app or the popup');
  // Grounded: it says something the popup itself says (a word of its message, past the app's name, or a button's name).
  const lower = t.toLowerCase(), facts = (d.message.toLowerCase().match(/[\p{L}\d][\p{L}\d.-]{4,}/gu) ?? []).filter((w) => !STOP.has(w) && !appWords.some((a) => a.includes(w)));
  if (facts.length && !facts.some((w) => lower.includes(w)) && !d.buttons.some((x) => x.name.length > 3 && !/^close$/i.test(x.name) && lower.includes(x.name.toLowerCase()))) p.push('does not say what the popup says');
  return { ok: p.length === 0, problems: p };
}
/** The words SPIDY says when Qwen's explanation fails the check: built only from the dialog's own text (labelled as such in logs). */
export function plainExplanation(d: DialogInfo, tanglish: boolean): string {
  const said = d.message ? ` It says: "${d.message.slice(0, 300)}"` : ' I could not read its text.';
  const btn = d.buttons.length ? ` Buttons: ${d.buttons.map((b) => `${b.name} (${b.meaning})`).join('; ')}.` : '';
  return tanglish
    ? `${d.app}-la oru popup vandhirukku: "${d.title}".${said}${btn} ${d.recommended} Enna pannanum-nu sollunga?`
    : `${d.app} is showing a popup: "${d.title}".${said}${btn} ${d.recommended} What would you like me to do?`;
}

/**
 * The popup part of one look, shared by the app (LiveDesktop.observe) and the live tests: finds the popup the person
 * faces and reads it from its own controls (the active window's read is reused when the popup is the active window).
 */
export async function observePopup(all: WindowInfo[], active: WindowInfo | null, activeElements: UiElement[] | null, read: (hwnd: number) => Promise<UiElement[] | null>, describe?: (hwnd: number) => Promise<WindowInfo | null>): Promise<DialogInfo | null> {
  const w = findPopup(all, active); if (!w) return null;
  const els = w.hwnd === active?.hwnd && activeElements ? activeElements : (await read(w.hwnd).catch(() => null)) ?? [];
  const owner = w.owner && !all.some((x) => x.hwnd === w.owner) && describe ? await describe(w.owner).catch(() => null) : null;
  return readDialog(w, els, all, owner);
}

/** Buttons SPIDY never presses, even when asked: they lead to typing a product key (the person does that themselves). */
export const NEVER_PRESS = /product key|enter (?:a )?key|activate by phone|purchase|buy\b/i;
const FILLER = /\b(?:pannu|pannunga|pannu da|click|press|tap|choose|select|button|the|on|it|that|please|pls|plz|just|ok(?:ay)?|seri|da|popup|pop-up|dialog|dialogue|wizard|window|box|la|le|ah|a|and|then|spidy|close|cancel|moodu)\b/g;
/**
 * The popup button the person's words choose, or null. A button named in their words (longest name wins); "close the
 * popup" / "popup close pannu" picks Close (else Cancel). `only` = their words say nothing besides that choice, so the
 * reply is complete once the button is pressed.
 */
export function chosenButton(words: string, d: DialogInfo): { button: DialogButton; only: boolean } | null {
  const w = words.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim(), esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const named = d.buttons.filter((b) => b.name.length > 1 && new RegExp(`\\b${esc(b.name.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').trim())}\\b`, 'u').test(w)).sort((a, b) => b.name.length - a.name.length);
  let button: DialogButton | null = named[0] ?? null;
  if (!button && /\b(?:close|moodu|cancel)\b/.test(w) && /\b(?:popup|pop-up|dialog|dialogue|wizard|window|box)\b/.test(w)) button = d.buttons.find((b) => /^close$/i.test(b.name)) ?? d.buttons.find((b) => /^cancel$/i.test(b.name)) ?? null;
  if (!button) return null;
  const rest = w.replace(new RegExp(esc(button.name.toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').trim()), 'gu'), ' ').replace(FILLER, ' ').trim();
  return { button, only: !rest };
}
