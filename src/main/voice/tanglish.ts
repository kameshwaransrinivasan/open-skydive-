/**
 * SPIDY Tanglish normalizer: engine-independent, in the app (no Python, nothing loaded from outside the install).
 *
 * The rules are a port of the owner's SPIDY Tanglish Normalizer v0.2.1 (STT repository, scripts/spidy_normalizer: the
 * custom vocabulary, the safe Tanglish aliases and the phrase rules, same ids and review flags) plus one new group for
 * the TinyASR engine, which writes Tamil in Tamil script: Tamil-script spellings of English command and app words
 * ("குரோம் ஓபன் பண்ணு" -> "Chrome open பண்ணு"), so the intent rules see the same words whatever the engine wrote.
 *
 * Same contract as the original: conservative and rule-based; the raw transcript is never changed (it is returned
 * beside the normalized text); unknown words are left alone; every change is recorded with its rule; nothing is
 * translated and no confidence is invented. A change from a rule marked for review asks the person to confirm.
 */

export interface Correction { original: string; replacement: string; ruleId: string; ruleType: 'custom_vocabulary' | 'tanglish_alias' | 'context_aware_correction' | 'tamil_script_loanword'; reason: string; reviewRequired: boolean }
export interface Normalized { raw: string; cleaned: string; normalized: string; corrections: Correction[]; requiresConfirmation: boolean; version: string }
interface Rule { id: string; re: RegExp; to: string; type: Correction['ruleType']; reason: string; review: boolean }

export const NORMALIZER_VERSION = 'spidy-tanglish-0.3.0 (rules from spidy_normalizer 0.2.1 + Tamil-script loanwords)';

// Word edges that also work for Tamil letters and their vowel signs (JavaScript's \b only knows ASCII letters).
const L = '(?<![\\p{L}\\p{M}\\p{N}])', R = '(?![\\p{L}\\p{M}\\p{N}])';
const rule = (id: string, pattern: string, to: string, type: Correction['ruleType'], reason: string, review = false): Rule =>
  ({ id, re: new RegExp(pattern.replace(/\\b/g, (_m, off: number) => (off === 0 || /[\s(|]$/.test(pattern.slice(0, off)) ? L : R)), 'giu'), to, type, reason, review });

/** custom_vocabulary.json canonical_terms (spidy_normalizer 0.2.1). */
const VOCABULARY: Rule[] = [
  rule('brand_spidy', '\\bSPIDY\\b', 'SPIDY', 'custom_vocabulary', 'Official assistant brand spelling'),
  rule('term_chrome', '\\bchrome\\b', 'Chrome', 'custom_vocabulary', 'Product name casing'),
  rule('term_nvidia', '\\bnvidia\\b', 'NVIDIA', 'custom_vocabulary', 'Product name casing'),
  rule('term_rtx', '\\brtx\\b', 'RTX', 'custom_vocabulary', 'Product name casing'),
  rule('term_gpu', '\\bgpu\\b', 'GPU', 'custom_vocabulary', 'Acronym casing'),
  rule('term_gb', '\\bgb\\b', 'GB', 'custom_vocabulary', 'Unit casing'),
  rule('term_ram', '\\bram\\b', 'RAM', 'custom_vocabulary', 'Acronym casing'),
  rule('term_windows', '\\bwindows\\b', 'Windows', 'custom_vocabulary', 'Product name casing'),
  rule('term_artificial_intelligence', '\\bartificial intelligence\\b', 'Artificial Intelligence', 'custom_vocabulary', 'Term casing'),
  rule('term_data_science', '\\bdata science\\b', 'Data Science', 'custom_vocabulary', 'Term casing'),
];
/** tanglish_dictionary.json safe_aliases (spidy_normalizer 0.2.1). */
const ALIASES: Rule[] = [
  rule('alias_spidey_brand', '\\bspidey\\b', 'SPIDY', 'tanglish_alias', 'Common spelling of the assistant name'),
  rule('alias_spidy_brand', '\\bspidy\\b', 'SPIDY', 'tanglish_alias', 'Assistant name casing'),
  rule('alias_thungless', '\\bthungless\\b', 'Tanglish', 'tanglish_alias', 'Observed ASR confusion for Tanglish', true),
  rule('alias_tanglish_case', '\\btanglish\\b', 'Tanglish', 'tanglish_alias', 'Term casing'),
  rule('alias_tumglish', '\\btumglish\\b', 'Tanglish', 'tanglish_alias', 'Observed ASR confusion for Tanglish', true),
  rule('alias_tumblish', '\\btumblish\\b', 'Tanglish', 'tanglish_alias', 'Observed ASR confusion for Tanglish', true),
];
/** context_rules.json phrase_rules (spidy_normalizer 0.2.1). */
const PHRASES: Rule[] = [
  rule('ctx_spide_assistant_greeting', '\\bhey\\s*,?\\s*spide\\b', 'Hey, SPIDY', 'context_aware_correction', "In this project 'Hey Spide' addresses the SPIDY assistant"),
  rule('ctx_spy_assistant_greeting', '\\bhey\\s*,?\\s*spy\\b', 'Hey, SPIDY', 'context_aware_correction', "Only after 'Hey', treat 'spy' as the assistant name alias"),
  rule('ctx_reminder_remainder_set', '\\bremainder(?=\\s+set\\b)', 'reminder', 'context_aware_correction', "'remainder set' is a configured ASR confusion in reminder context", true),
  rule('ctx_reminding_tomorrow', '\\breminding\\s+(tomorrow morning)\\b', 'remind me $1', 'context_aware_correction', 'Phrase-level correction for a reminder request', true),
  rule('ctx_open_crome_fused_command', '\\bOpenCrome\\b', 'Open Chrome', 'context_aware_correction', 'Observed fused ASR output', true),
  rule('ctx_npda_rtx_hardware', '\\bNPDA\\s+RTX\\b', 'NVIDIA RTX', 'context_aware_correction', 'Observed hardware-name confusion', true),
  rule('ctx_rtx_thirty_fifty_gpu', '\\bRTX\\s+thirty\\s+fifty\\s+GPU\\b', 'RTX 3050 GPU', 'context_aware_correction', 'Spoken model number', true),
  rule('ctx_gpu_and_agp_ram_hardware', '\\bGPU\\s+and\\s+AGP\\s+RAM\\b', 'GPU and 8 GB RAM', 'context_aware_correction', 'Observed hardware-phrase confusion', true),
  rule('ctx_nvdr_npda_rtx_hardware', '\\b(?:NVDR|NPDA)\\s+RTX\\b', 'NVIDIA RTX', 'context_aware_correction', 'Observed hardware-name confusion', true),
  rule('ctx_rtx_thirty_fifty_model', '\\bRTX\\s+thirty\\s+fifty\\b', 'RTX 3050', 'context_aware_correction', 'Spoken model number', true),
  rule('ctx_nvidia_rtx3050_agp_ram', '\\bNVIDIA\\s+RTX\\s+3050\\s+and\\s+AGP\\s+RAM\\b', 'NVIDIA RTX 3050 and 8 GB RAM', 'context_aware_correction', 'Observed hardware-phrase confusion', true),
  rule('ctx_personal_air_assistant', '\\bpersonal\\s+air\\s+assistant\\b', 'personal AI assistant', 'context_aware_correction', "Observed 'AI' -> 'air' confusion", true),
];
/**
 * English command and app words as TinyASR writes them in Tamil script. Whole words only (a Tamil case ending such as
 * "குரோமில்" is left alone). Each spelling was either seen in TinyASR output on the owner's recordings or is the
 * standard Tamil spelling of the word. The wake name is left to the wake rules (src/main/spidy/language.ts).
 */
const LOANWORDS: [string, string[]][] = [
  ['open', ['ஓபன்', 'ஓப்பன்']], ['close', ['க்ளோஸ்', 'குளோஸ்', 'கிளோஸ்']], ['play', ['ப்ளே', 'பிளே']], ['pause', ['பாஸ்', 'பாஸ்ஸ்']],
  ['search', ['சர்ச்', 'செர்ச்', 'சேர்ச்']], ['type', ['டைப்']], ['click', ['க்ளிக்', 'கிளிக்']], ['stop', ['ஸ்டாப்']], ['start', ['ஸ்டார்ட்']],
  ['save', ['சேவ்']], ['delete', ['டெலீட்', 'டிலீட்']], ['send', ['சென்ட்', 'செண்ட்']], ['scroll', ['ஸ்க்ரோல்', 'ஸ்குரோல்']], ['copy', ['காப்பி']], ['paste', ['பேஸ்ட்']],
  ['new tab', ['நியூ டேப்']], ['tab', ['டேப்']], ['channel', ['சேனல்', 'சானல்']], ['video', ['வீடியோ']], ['latest', ['லேட்டஸ்ட்']], ['file', ['ஃபைல்', 'பைல்']], ['folder', ['ஃபோல்டர்', 'போல்டர்']],
  ['mail', ['மெயில்', 'மெயில']], ['check', ['செக்']], ['update', ['அப்டேட்']],
  ['settings', ['செட்டிங்ஸ்', 'செட்டிங்']], ['Chrome', ['குரோம்', 'க்ரோம்']], ['YouTube', ['யூடியூப்', 'யூட்யூப்', 'யூடியூப்']], ['Google', ['கூகுள்', 'கூகிள்']],
  ['Notepad', ['நோட்பேட்', 'நோட் பேட்']], ['Paint', ['பெயிண்ட்', 'பெயின்ட்']], ['Calculator', ['கால்குலேட்டர்']], ['Edge', ['எட்ஜ்']], ['Explorer', ['எக்ஸ்ப்ளோரர்']],
  ['WhatsApp', ['வாட்ஸ்அப்', 'வாட்ஸ் அப்', 'வாட்சப்']], ['Word', ['வேர்ட்']], ['Excel', ['எக்செல்', 'எக்ஸல்']], ['Gmail', ['ஜிமெயில்']], ['Spotify', ['ஸ்பாட்டிஃபை']],
];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LOANWORD_RULES: Rule[] = LOANWORDS.map(([to, forms]) => ({
  id: `loan_${to.toLowerCase().replace(/\s+/g, '_')}`, re: new RegExp(`${L}(?:${forms.map(esc).join('|')})${R}`, 'gu'), to, type: 'tamil_script_loanword' as const,
  reason: `Tamil-script spelling of the English word “${to}”`, review: false,
}));

const RULES: Rule[] = [...VOCABULARY, ...ALIASES, ...PHRASES, ...LOANWORD_RULES];

/** Trims whitespace and the space before punctuation (raw text is kept separately). */
export function clean(text: string): string {
  return text.normalize('NFC').replace(/[\t\r\n]+/g, ' ').replace(/ {2,}/g, ' ').trim().replace(/\s+([,.;!?])/g, '$1');
}

export function normalize(raw: string): Normalized {
  const cleaned = clean(String(raw ?? ''));
  let text = cleaned; const corrections: Correction[] = [];
  for (const r of RULES) {
    text = text.replace(r.re, (...m: any[]) => {
      const original = m[0] as string, groups = m.slice(1, -2) as string[];
      const replacement = r.to.replace(/\$(\d)/g, (_x, i: string) => groups[Number(i) - 1] ?? '');
      if (original !== replacement) corrections.push({ original, replacement, ruleId: r.id, ruleType: r.type, reason: r.reason, reviewRequired: r.review });
      return replacement;
    });
  }
  return { raw, cleaned, normalized: text, corrections, requiresConfirmation: corrections.some((c) => c.reviewRequired), version: NORMALIZER_VERSION };
}
