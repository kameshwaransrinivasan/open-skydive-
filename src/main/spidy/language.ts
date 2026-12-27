/**
 * Tamil, Tanglish (romanised Tamil) and English phrases for the fast local decisions: stop, show-me, open, and the
 * sensitive-action review. Typed text often has Tamil words in Tamil script and English words in Latin script, often in the
 * same sentence ("mail check பண்ணி"), so every rule accepts both scripts. JavaScript's \b only knows ASCII letters, so
 * Tamil-script stems are matched with explicit (?<![\u0B80-\u0BFF]) boundaries instead.
 */
const TA = '\\u0B80-\\u0BFF';
const ta = (stems: string) => new RegExp(`(?<![${TA}])(?:${stems})`, 'u');

// ---------------------------------------------------------------- stop
const STOP_EN = /^(?:(?:ok(?:ay)?|no|hey|please|spidy|hey spidy|slipstream)[,\s]+)*(?:stop|cancel|abort|halt|quit it|stop it|stop that|stop now|never ?mind)(?:\s+(?:that|it|now|please|everything|right there|spidy))?[.!\s]*$/i;
const STOP_TANGLISH = /^(?:(?:hey|dei|dey|spidy|hey spidy|please)[,\s]+)*(?:niruthu|nirutthu|niruthunga|nirutthunga|podhum|pothum|nillu|nillunga|vendaam|vendam|stop pannu|stop pannunga|cancel pannu|cancel pannunga)(?:\s+(?:spidy|ippo|ellaam|ellam|da|pa))?[.!\s]*$/i;
const STOP_TA = /^(?:(?:ஹே|ஏய்|டேய்|spidy|hey spidy|ஸ்பைடி)[,\s]+)*(?:நிறுத்து|நிறுத்துங்க|நிறுத்துங்கள்|போதும்|நில்லு|நில்லுங்க|வேண்டாம்|ஸ்டாப்|stop பண்ணு|stop பண்ணுங்க|cancel பண்ணு)(?:\s+(?:spidy|ஸ்பைடி|இப்போ|எல்லாம்))?[.!\s]*$/u;
export const isStopPhrase = (t: string) => { const s = t.trim().replace(/[.!?,]+$/, ''); return STOP_EN.test(s) || STOP_TANGLISH.test(s) || STOP_TA.test(s); };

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
// "Hey Spidy, open Chrome" said in one breath: the wake word engine has already fired, so the phrase is dropped from the
// instruction. "Spidy" is written many ways in both scripts; only those spellings are removed, never other words.
const WAKE_PREFIX = /^\s*(?:(?:hey|hi|hai|ஹே|ஹேய்|ஹாய்)[,\s]*)?(?:spidy|spidey|spidi|spydy|spadey|spady|spadi|ஸ்பைடி|ஸ்பைடீ|ஸ்பிடி|ஸ்வரிடி|ஸ்விடி|ஸ்பாடி)(?![\p{L}\p{N}])[,.!\s]*/iu;
export const stripWake = (t: string) => t.replace(WAKE_PREFIX, '').trim();
