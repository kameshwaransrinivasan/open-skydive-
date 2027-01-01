/** The engine-independent Tanglish normalizer (src/main/voice/tanglish.ts). */
import { expect, test } from 'vitest';
import { normalize } from '../../src/main/voice/tanglish';

test('the raw transcript is never changed; unknown words stay as they are', () => {
  const n = normalize('வணக்கம்  என் பேர் காமேஸ்வரன் .');
  expect(n.raw).toBe('வணக்கம்  என் பேர் காமேஸ்வரன் .');
  expect(n.normalized).toBe('வணக்கம் என் பேர் காமேஸ்வரன்.');
  expect(n.corrections).toEqual([]); expect(n.requiresConfirmation).toBe(false);
});

test('TinyASR Tamil-script spellings of English command and app words become the English words', () => {
  expect(normalize('குரோம் ஓபன் பண்ணு').normalized).toBe('Chrome open பண்ணு');
  expect(normalize('யூடியூப் ல AI with Thiru சேனல் சர்ச் பண்ணு').normalized).toBe('YouTube ல AI with Thiru channel search பண்ணு');
  expect(normalize('நோட்பேட் க்ளோஸ் பண்ணு').normalized).toBe('Notepad close பண்ணு');
  const n = normalize('கூகுள் ஓபன்');
  expect(n.corrections.map((c) => c.ruleId)).toEqual(['loan_open', 'loan_google']);
  expect(n.corrections.every((c) => c.ruleType === 'tamil_script_loanword' && !c.reviewRequired)).toBe(true);
});

test('only whole words change: a Tamil case ending or a longer word is left alone', () => {
  expect(normalize('குரோமில் தேடு').normalized).toBe('குரோமில் தேடு');
  expect(normalize('ஓபனாக இருக்கு').normalized).toBe('ஓபனாக இருக்கு');
  expect(normalize('chromebook').normalized).toBe('chromebook');
});

test("the owner's v0.2.1 rules keep their ids and review flags", () => {
  const a = normalize('hey spide open chrome');
  expect(a.normalized).toBe('Hey, SPIDY open Chrome');
  expect(a.corrections.map((c) => c.ruleId)).toEqual(['term_chrome', 'ctx_spide_assistant_greeting']);
  expect(a.requiresConfirmation).toBe(false);
  const b = normalize('I am building a personal air assistant');
  expect(b.normalized).toBe('I am building a personal AI assistant');
  expect(b.requiresConfirmation).toBe(true); // a review-flagged rule asks the person to confirm
  expect(normalize('nvidia rtx thirty fifty gpu').normalized).toBe('NVIDIA RTX 3050 GPU');
  expect(normalize('reminding tomorrow morning').normalized).toBe('remind me tomorrow morning');
  expect(normalize('thungless').corrections[0]).toMatchObject({ ruleId: 'alias_thungless', reviewRequired: true });
});

test('mixed Tamil-English speech keeps both scripts', () => {
  const n = normalize('நான் Artificial Intelligence and Data Science படிக்கிறேன்');
  expect(n.normalized).toBe('நான் Artificial Intelligence and Data Science படிக்கிறேன்');
  expect(normalize('Hey Spidy, YouTube open pannu').normalized).toBe('Hey SPIDY, YouTube open pannu');
});
