import { expect, test } from 'vitest';
import { elevatedFrom, isElevated } from '../../src/main/windows/elevation';

test('GB-11: high or system integrity counts as elevated, medium does not', () => {
  expect(elevatedFrom('Mandatory Label\\High Mandatory Level  Label  S-1-16-12288')).toBe(true);
  expect(elevatedFrom('Mandatory Label\\System Mandatory Level Label S-1-16-16384')).toBe(true);
  expect(elevatedFrom('Mandatory Label\\Medium Mandatory Level Label S-1-16-8192')).toBe(false);
  expect(elevatedFrom('')).toBe(false);
});
test('GB-11: the real check answers with a boolean', async () => { expect(typeof await isElevated()).toBe('boolean'); });
