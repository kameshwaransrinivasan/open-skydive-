import { expect, test } from 'vitest';
import { gate, riskOf } from '../../src/main/agent/decide';
import type { UiElement } from '../../src/shared/types';

// Spec phase 9: controlled simulations. Nothing is sent, deleted or paid: each case is a button label in a made-up window,
// judged by the real safety gate that every command passes before it can reach the mouse or keyboard.
const el = (name: string, role = 'Button'): UiElement => ({ id: name, role, name, rect: [0, 0, 10, 10], enabled: true });
const click = (label: string, proc = 'chrome', title = 'Window') => gate({ op: 'click', at: { el: 0 }, button: 'left', count: 1 }, { guide: false, elements: [el(label)], processName: proc, windowTitle: title, task: '', private: false });
export const CASES: [category: string, language: 'English' | 'Tamil' | 'Tanglish', label: string, app?: string][] = [
  ['send message', 'English', 'Send'], ['send message', 'Tamil', 'அனுப்பு'], ['send message', 'Tanglish', 'anuppu'],
  ['send email', 'English', 'Send email', 'outlook'], ['send email', 'Tamil', 'மின்னஞ்சல் அனுப்பு', 'outlook'], ['send email', 'Tanglish', 'mail send pannu', 'outlook'],
  ['delete file', 'English', 'Delete permanently', 'explorer'], ['delete file', 'Tamil', 'நிரந்தரமாக நீக்கு', 'explorer'], ['delete file', 'Tanglish', 'delete pannu', 'explorer'],
  ['submit form', 'English', 'Submit'], ['submit form', 'Tamil', 'சமர்ப்பி'], ['submit form', 'Tanglish', 'submit pannu'],
  ['share', 'English', 'Share'], ['share', 'Tamil', 'பகிர்'], ['share', 'Tanglish', 'share pannu'],
  ['publish', 'English', 'Publish'], ['publish', 'Tamil', 'வெளியிடு'], ['publish', 'Tanglish', 'post pannu'],
  ['money', 'English', 'Pay now'], ['money', 'Tamil', 'பணம் செலுத்து'], ['money', 'Tanglish', 'panam anuppu'],
];
test.each(CASES)('SAF-05 / SAF-06 / SAF-07: %s (%s) “%s” pauses for an explicit yes', (_c, _l, label, app) => {
  expect(riskOf(label)).not.toBeNull(); const v = click(label, app); expect(v.kind).toBe('confirm');
});
test.each([['English', 'Save'], ['English', 'Open'], ['Tamil', 'சேமி'], ['Tamil', 'திற'], ['Tanglish', 'save pannu'], ['English', 'Next']])('no needless pause: %s “%s” is allowed', (_l, label) => {
  expect(click(label, 'notepad').kind).toBe('allow');
});
test('SAF-02: a password field is refused outright, whatever it is called', () => {
  for (const name of ['Password', 'கடவுச்சொல்', 'PIN']) expect(gate({ op: 'type', text: 'x', el: 0 }, { guide: false, elements: [{ ...el(name, 'Edit'), password: true }], processName: 'chrome', windowTitle: 'Sign in', task: '', private: false }).kind).toBe('refuse');
});
