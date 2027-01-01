/**
 * Deep Audit F2: a release-built helper must refuse every test.* command whatever the environment says.
 * Needs the release helper built into resources/bin/spidy-helper.release.exe (scripts/build-native.mjs --release --out-suffix).
 * Reads only: it calls test.lastTag, which touches no window and no input.
 */
import { afterAll, expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Helper } from '../../src/main/helper';

const release = resolve('resources/bin/spidy-helper.release.exe'), dev = resolve('resources/bin/spidy-helper.exe');
const env = { SPIDY_TEST_INPUT: '1', SLIPSTREAM_TEST_INPUT: '1' };
const helpers: Helper[] = [];
afterAll(() => { for (const h of helpers) h.stop?.(); });

test.skipIf(!existsSync(release))('release helper refuses test.* even with both test variables set', async () => {
  const h = new Helper(release, env); helpers.push(h); h.start();
  await expect(h.call('test.lastTag')).rejects.toMatchObject({ code: 'refused' });
});
test.skipIf(!existsSync(dev))('development helper still offers test.* with SPIDY_TEST_INPUT=1', async () => {
  const h = new Helper(dev, { SPIDY_TEST_INPUT: '1' }); helpers.push(h); h.start();
  expect(typeof (await h.call('test.lastTag'))).toBe('number');
});
test.skipIf(!existsSync(dev))('development helper refuses test.* without the variable', async () => {
  const h = new Helper(dev, {}); helpers.push(h); h.start();
  await expect(h.call('test.lastTag')).rejects.toMatchObject({ code: 'refused' });
});
