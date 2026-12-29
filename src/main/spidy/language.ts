/**
 * Tamil, Tanglish (romanised Tamil) and English phrases for the fast local decisions: stop, show-me, open, and the
 * sensitive-action review. Typed text often has Tamil words in Tamil script and English words in Latin script, often in the
 * same sentence ("mail check பண்ணி"), so every rule accepts both scripts. JavaScript's \b only knows ASCII letters, so
 * Tamil-script stems are matched with explicit (?<![\u0B80-\u0BFF]) boundaries instead.
 */
const TA = '\\u0B80-\\u0BFF';
const ta = (stems: string) => new RegExp(`(?<![${TA}])(?:${stems})`, 'u');

// ---------------------------------------------------------------- stop
// Only explicit stop words stop everything. "vendam", "illai", "wait" and "no" are corrections: they take back one step
// ("YouTube vendam"), and a segment boundary can leave the word alone, so on their own they must never stop the whole task.
const STOP_EN = /^(?:(?:ok(?:ay)?|no|hey|please|spidy|hey spidy|slipstream)[,\s]+)*(?:stop|cancel|abort|halt|quit it|stop it|stop that|stop now|stop everything|never ?mind)(?:\s+(?:that|it|now|please|everything|right there|spidy))?[.!\s]*$/i;
const STOP_TANGLISH = /^(?:(?:hey|dei|dey|spidy|hey spidy|please|ellaam|ellam|ellaathaiyum|ellathaiyum|ellaathayum)[,\s]+)*(?:niruthu|nirutthu|niruthunga|nirutthunga|podhum|pothum|nillu|nillunga|stop pannu|stop pannunga|cancel pannu|cancel pannunga)(?:\s+(?:spidy|ippo|ellaam|ellam|da|pa))?[.!\s]*$/i;
const STOP_TA = /^(?:(?:ஹே|ஏய்|டேய்|spidy|hey spidy|ஸ்பைடி|எல்லாம்|எல்லாத்தையும்|எல்லாவற்றையும்)[,\s]+)*(?:நிறுத்து|நிறுத்துங்க|நிறுத்துங்கள்|போதும்|நில்லு|நில்லுங்க|ஸ்டாப்|stop பண்ணு|stop பண்ணுங்க|cancel பண்ணு)(?:\s+(?:spidy|ஸ்பைடி|இப்போ|எல்லாம்))?[.!\s]*$/u;
export const isStopPhrase = (t: string) => { const s = t.trim().replace(/[.!?,]+$/, ''); return STOP_EN.test(s) || STOP_TANGLISH.test(s) || STOP_TA.test(s); };

// ---------------------------------------------------------------- words for the incremental intent rules (src/main/voice/intent.ts)
/** Taking something back: "YouTube vendam", "illai, vera video", "no, not Notepad", "actually Edge", "வேண்டாம்". */
export const CORRECTION_WORDS = ['vendam', 'vendaam', 'venaam', 'venam', 'vendaame', 'illai', 'illa', 'ille', 'no', 'not', 'actually', 'instead', 'வேண்டாம்', 'வேணாம்', 'இல்லை', 'இல்ல'];
/** Tanglish and Tamil verb endings that close a command ("Chrome open pannu", "news podu", "கூகுள் திற"). */
export const CLOSING_VERBS = ['pannu', 'pannunga', 'pannidu', 'pannu da', 'pannu pa', 'panniru', 'panni kudu', 'podu', 'pottu vidu', 'podunga', 'kudu', 'kaattu', 'kaatu', 'po', 'poo', 'paaru', 'open', 'close', 'play', 'start', 'launch', 'on', 'off', 'ஓபன்', 'ப்ளே', 'பிளே', 'க்ளோஸ்', 'ஸ்டார்ட்', 'திற', 'திறந்து விடு', 'பண்ணு', 'பண்ணுங்க', 'பண்ணிடு', 'போடு', 'காட்டு', 'மூடு', 'போ'];
/** Verb forms that mean "…and then": the step before them is complete ("Excel open panni sheet create pannu"). */
export const CONTINUING_VERBS = ['panni', 'pannitu', 'pannittu', 'pannittu', 'pottu', 'பண்ணி', 'பண்ணிட்டு', 'திறந்து', 'போட்டு'];
/** Words between steps: "Chrome open pannu, apram YouTube open pannu". */
export const THEN_WORDS = ['then', 'and then', 'after that', 'apram', 'appuram', 'aprom', 'apparam', 'aprm', 'piragu', 'அப்புறம்', 'பிறகு', 'அப்பறம்'];
/** Pointing back at something already in the task: "adha open pannu", "adhukku pakkathula". */
export const REFERRING_WORDS = ['adha', 'adhai', 'adhu', 'adhula', 'adhukku', 'adhoda', 'idha', 'idhai', 'idhu', 'idhula', 'anga', 'inga', 'andha', 'indha', 'it', 'that', 'this', 'there', 'அதை', 'அது', 'அதுல', 'அதுக்கு', 'இதை', 'இது', 'இதுல', 'அங்க', 'இங்க', 'அந்த', 'இந்த'];
/** Starting over on purpose. */
export const NEW_TASK = /(?:^|\s)(?:new task|pudhu task|puthu task|vera task|புது task|புதிய வேலை|start over)(?=$|[\s,.!?])/iu;

/**
 * App and site names people say in Tamil script, with the Latin name the rest of SPIDY knows. A Tamil-script name is still
 * the person's own word: "யூடியூப் ஓபன் பண்ணு" names youtube.com as much as "YouTube open pannu" does.
 */
export const TAMIL_NAMES: Record<string, string> = { 'யூடியூப்': 'youtube', 'யுடியூப்': 'youtube', 'கூகுள்': 'google', 'கூகிள்': 'google', 'குரோம்': 'chrome',
  'நோட்பேட்': 'notepad', 'ஜிமெயில்': 'gmail', 'விக்கிபீடியா': 'wikipedia', 'கிட்ஹப்': 'github', 'ஸ்பாட்டிஃபை': 'spotify', 'எக்செல்': 'excel', 'வேர்ட்': 'word' };
/** The Latin names of the Tamil-script app and site names in `t` ("யூடியூப் ஓபன் பண்ணு" → ["youtube"]). */
export const latinNames = (t: string): string[] => Object.entries(TAMIL_NAMES).filter(([ta]) => t.normalize('NFC').includes(ta)).map(([, en]) => en);

// ---------------------------------------------------------------- show me / where is (guide mode: draw, never click)
const GUIDE_TANGLISH = /\b(?:enga(?:\s+)?(?:irukku|iruku|irukkum|irukkuthu)|eppadi\s+(?:pannanum|panradhu|pannuvathu|use pannanum)|kaattu|kaatu|kaminga|kaamichu|show pannu|point pannu|highlight pannu|enna\s+(?:idhu|ithu|panum|pannum))\b/i;
const GUIDE_TA = ta('எங்க(?:ே)?\\s*(?:இருக்கு|இருக்கும்|இருக்கிறது)|எப்படி|காட்டு|காமி|காண்பி|என்ன\\s*(?:இது|பண்ணும்)');
export const isGuidePhrase = (t: string) => GUIDE_TANGLISH.test(t) || GUIDE_TA.test(t);

// ---------------------------------------------------------------- "Chrome open pannu"
const OPEN_TANGLISH = /^(?:(?:hey\s+)?spidy[,\s]+)?(?:please\s+)?([\p{L}\p{N}][\p{L}\p{N} .+&-]{1,40}?)(?:-?(?:a|ah|ai|ae|ya|va))?\s+(?:open|launch|start)\s+(?:pannu|pannunga|panni\s+kudu|pannidu|pannu\s+da|pannu\s+pa)[.!?]*$/iu;
const OPEN_TA = /^(?:(?:hey\s+)?(?:spidy|ஸ்பைடி)[,\s]+)?([\p{L}\p{N}][\p{L}\p{N} .+&-]{1,40}?)(?:-?(?:ஐ|அ|ஆ|வை))?\s*(?:open|திற|திறந்து)\s*(?:பண்ணு|பண்ணுங்க|பண்ணிடு|பண்ணி\s*கொடு|விடு)?[.!?]*$/u;
export function openTanglish(t: string): string | null { const m = OPEN_TANGLISH.exec(t.trim()) ?? OPEN_TA.exec(t.trim()); return m ? m[1].trim() : null; }

// ---------------------------------------------------------------- sensitive actions
export const RISK_MULTI: [RegExp, string][] = [
  [/\b(?:anuppu|anuppunga|anupu|anuppidu|send\s+pannu|send\s+pannunga|forward\s+pannu|reply\s+pannu|post\s+pannu|share\s+pannu|pagir|publish\s+pannu|submit\s+pannu|upload\s+pannu)\b/i, 'sends or publishes something other people can see'],
  [ta('அனுப்ப|அனுப்பு|பகிர்|வெளியிடு|சமர்ப்பி|பதிவேற்று|send\\s*பண்ண|post\\s*பண்ண|share\\s*பண்ண|submit\\s*பண்ண|forward\\s*பண்ண'), 'sends or publishes something other people can see'],
  [/\b(?:azhi|azhichidu|neekku|neekkidu|delete\s+pannu|delete\s+pannunga|remove\s+pannu|thookku|thookidu|format\s+pannu|uninstall\s+pannu|empty\s+pannu)\b/i, 'may permanently remove something'],
  [ta('அழி|நீக்கு|நீக்க|தூக்கு|delete\\s*பண்ண|remove\\s*பண்ண|டெலீட்'), 'may permanently remove something'],
  [/\b(?:pay\s+pannu|panam\s+anuppu|panam\s+kattu|kaasu\s+anuppu|kaasu\s+kattu|vaangu|vaangidu|order\s+pannu|book\s+pannu|recharge\s+pannu|transfer\s+pannu|gpay\s+pannu)\b/i, 'spends or moves money'],
  [ta('பணம்|காசு|செலுத்து|கட்டணம்|வாங்கு|pay\\s*பண்ண|order\\s*பண்ண|book\\s*பண்ண|transfer\\s*பண்ண'), 'spends or moves money'],
  [/\b(?:password\s+(?:podu|maathu|change\s+pannu)|login\s+pannu|sign\s*in\s+pannu|logout\s+pannu|account\s+(?:close|delete)\s+pannu)\b/i, 'changes account access or an agreement'],
  [ta('கடவுச்சொல்|உள்நுழை|வெளியேறு|login\\s*பண்ண'), 'changes account access or an agreement'],
];
export const riskMulti = (text: string): string | null => RISK_MULTI.find(([r]) => r.test(text))?.[1] ?? null;

// ---------------------------------------------------------------- wake phrase at the start of an instruction
// "Hey Spidy, open Chrome" said in one breath: the wake phrase is dropped from the instruction. "Spidy" is written many ways
// in both scripts; only those spellings are removed, never other words.
/** Spellings of "Spidy" the Parakeet engine writes (measured), Latin and Tamil script. */
export const SPIDY_NAMES = ['spidy', 'spidey', 'spidi', 'spydy', 'spadey', 'spady', 'spadi', 'ஸ்பைடி', 'ஸ்பைடீ', 'ஸ்பிடி', 'ஸ்வரிடி', 'ஸ்விடி', 'ஸ்பாடி'];
const NAMES = SPIDY_NAMES.join('|');
/** A hum or filler sound before the wake phrase (a noise burst before "Hey Spidy" was measured to come out as "ம்."). */
const LEAD_FILLER = '(?:(?:(?:ம்)+|(?:ஹ்ம்)+|hm+|um+|uh+|ah+|aa+)[\\s,.!?…]+)*';
const WAKE_PREFIX = new RegExp(`^\\s*${LEAD_FILLER}(?:(?:hey|hi|hai|ey|ஹே|ஹேய்|ஹாய்|ஏய்)[,\\s]*)?(?:${NAMES})(?![\\p{L}\\p{N}])[,.!\\s]*`, 'iu');
export const stripWake = (t: string) => t.replace(WAKE_PREFIX, '').trim();

// ---------------------------------------------------------------- wake phrase that opens a voice session (wake mode)
// Approved wake phrases ONLY: "Spidy" and "Hey Spidy". The engine writes "Hey" as hey/hay/ஹே/ஹேய்/ஏய். Nothing else wakes
// ("hi Spidy", "dey Spidy", "ok Spidy" do not), and the phrase must begin the utterance. A hum or filler sound before it is
// allowed: a noise burst before "Hey Spidy" was measured to come out as "ம்.".
const WAKE_OPEN = new RegExp(`^[\\s,.!?…"'“”-]*${LEAD_FILLER}(?:(?:hey|hay|ஹே|ஹேய்|ஏய்)[,.!\\s]*)?(?:${NAMES})(?![\\p{L}\\p{N}\\p{M}])[,.!?\\s]*`, 'iu');
/** The utterance begins with an approved wake phrase ("Spidy", "Hey Spidy"). */
export const startsWithWake = (t: string) => WAKE_OPEN.test(t.normalize('NFC'));
/** The words after the wake phrase ("Hey Spidy, Chrome open pannu" → "Chrome open pannu"); null when there is no wake phrase. */
export const afterWake = (t: string): string | null => { const n = t.normalize('NFC'), m = WAKE_OPEN.exec(n); return m ? n.slice(m[0].length).trim() : null; };
// "ஏய் Spidy" is an approved spelling of "Hey Spidy", but the engine also writes the start of "டேய் Spidy" (Dey Spidy, never a
// wake phrase) that way in an early partial, before the final transcript corrects it. Measured on the owner's recording
// SPIDY_LIVE_20261210_201719: partial "ஏய், spidey இன்னைக்கு." at 1.9 s, final "டேய், ஸ்பைடி, இன்னைக்கு …". This wake form
// therefore waits for the utterance's final transcript; every other approved form may still open the session from a partial.
const WAKE_AMBIGUOUS = new RegExp(`^[\\s,.!?…"'“”-]*${LEAD_FILLER}ஏய்[,.!\\s]*(?:${NAMES})(?![\\p{L}\\p{N}\\p{M}])`, 'iu');
/** The wake phrase is "ஏய் Spidy", which a partial can show for "டேய் Spidy": only the final transcript may confirm it. */
export const wakeNeedsFinal = (t: string) => WAKE_AMBIGUOUS.test(t.normalize('NFC'));

// ---------------------------------------------------------------- the name said ABOUT SPIDY is not the name said TO it
// The owner's recordings in which he talks about the assistant ("Spidey should understand my command correctly", "I am
// developing | Spidey using Python") woke it, because a pause made the name begin an utterance. A wake is a vocative: the
// name is followed by a pause, the end of the utterance, or an instruction. A name that is the subject of a statement is
// followed directly by a finite verb. So, for the bare name only ("Hey Spidy" is always a call):
//   - followed directly (no comma or pause mark) by an auxiliary or modal verb (a closed English word class), or by an -ing
//     participle, it is a mention. "can/could/will/would you …" stays a call: that is a request.
//   - followed by a suffix ("Spidy-ன்னு", "Spidey's") it is a mention.
//   - the engine's early renderings of "should" (shoot, shooter, sho; measured in its partials) count as "should".
//   - with nothing after it yet in a partial or a commit, the next event decides; a final that is the name alone opens the
//     session, and the NEXT utterance decides whether it was a call (voice/session.ts).
const STATEMENT_WORD = /^(?:should|shall|must|will|would|can|could|may|might|is|was|are|were|be|been|being|has|have|had|does|did|do|doesn't|didn't|isn't|wasn't|won't|can't|shouldn't|sho|shoot|shooter|shud|shoud|shold|shoul)$/i;
const MODAL_ASK = /^(?:can|could|will|would)$/i;
/** The words begin a statement (an auxiliary or modal, or an -ing participle), not an instruction. */
export const continuesStatement = (rest: string): boolean => {
  const w = rest.normalize('NFC').replace(/[’]/g, "'").trim().split(/[\s,.!?…"“”]+/).filter(Boolean);
  if (!w.length) return false;
  if (MODAL_ASK.test(w[0]) && /^you$/i.test(w[1] ?? '')) return false;
  return STATEMENT_WORD.test(w[0]) || /^[a-z]{2,}ing$/i.test(w[0]);
};
const WAKE_HEY = new RegExp(`^[\\s,.!?…"'“”-]*${LEAD_FILLER}(?:hey|hay|ஹே|ஹேய்|ஏய்)[,.!\\s]*(?:${NAMES})(?![\\p{L}\\p{N}\\p{M}])`, 'iu');
const WAKE_BARE = new RegExp(`^[\\s,.!?…"'“”-]*${LEAD_FILLER}(?:${NAMES})(?![\\p{L}\\p{N}\\p{M}])([,.!?…\\s]*)`, 'iu');
export type WakeDecision = { decision: 'open'; nameOnly: boolean } | { decision: 'wait' } | { decision: 'mention' } | { decision: 'none' };
/** Wake mode: what this transcript (a partial, the committed text, or the final) means for opening a voice session. */
export function wakeDecision(t: string, final: boolean): WakeDecision {
  const n = t.normalize('NFC');
  if (!startsWithWake(n)) return { decision: 'none' };
  if (WAKE_HEY.test(n)) return !final && wakeNeedsFinal(n) ? { decision: 'wait' } : { decision: 'open', nameOnly: false };
  const m = WAKE_BARE.exec(n); if (!m) return { decision: 'open', nameOnly: false };
  const after = n.slice(m.index + m[0].length - m[1].length), rest = after.slice(m[1].length);
  if (/^[-'’]/.test(rest)) return { decision: 'mention' };
  if (!rest.trim()) return final ? { decision: 'open', nameOnly: true } : { decision: 'wait' };
  if (!/[,.!?…]/.test(m[1]) && continuesStatement(rest)) return { decision: 'mention' };
  return { decision: 'open', nameOnly: false };
}
