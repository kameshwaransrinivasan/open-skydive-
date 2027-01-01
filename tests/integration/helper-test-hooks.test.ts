/**
 * Deep Audit F2: a release-built helper must refuse every test.* command whatever the environment says.
 * Needs the release helper built into resources/bin/spidy-helper.release.exe (scripts/build-native.mjs --release --out-suffix).
 * Reads only: it calls test.lastTag, which touches no window and no input.
 * Also Deep Audit F6 (no Credential Manager commands) and F9 (64-bit CSPRNG tags), checked on the real helpers.
 */
import { afterAll, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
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
  expect(await h.call('test.lastTag')).toMatch(/^[0-9a-f]{16}$/);
});
test.skipIf(!existsSync(dev))('development helper refuses test.* without the variable', async () => {
  const h = new Helper(dev, {}); helpers.push(h); h.start();
  await expect(h.call('test.lastTag')).rejects.toMatchObject({ code: 'refused' });
});

test.skipIf(!existsSync(release))('F6: the helper no longer offers any Credential Manager command', async () => {
  const h = new Helper(release, {}); helpers.push(h); h.start();
  for (const m of ['vault.get', 'vault.has', 'vault.set', 'vault.delete']) {
    await expect(h.call(m, { name: 'gemini', secret: 'x' }), m).rejects.toMatchObject({ code: 'unknown_method' });
  }
});
test.skipIf(!existsSync(release))('F6: the shipped helper binary has no Credential Manager imports', () => {
  const bin = readFileSync(release).toString('latin1');
  for (const s of ['CredReadW', 'CredWriteW', 'CredDeleteW', 'CredFree', 'vault.get']) expect(bin.includes(s), s).toBe(false);
});
test.skipIf(!existsSync(dev))('F9: tags are 64-bit, carry 56 random bits and do not repeat', async () => {
  const h = new Helper(dev, { SPIDY_TEST_INPUT: '1' }); helpers.push(h); h.start();
  const tags = await h.call<string[]>('test.tags', { n: 2000 });
  expect(tags).toHaveLength(2000);
  for (const t of tags) expect(t).toMatch(/^53[0-9a-f]{14}$/);
  expect(new Set(tags).size).toBe(2000);
  // Every one of the 56 random bit positions is set in roughly half the tags (the old 24-bit tags left 32 bits always 0).
  const low = tags.map((t) => BigInt(`0x${t}`) & ((1n << 56n) - 1n));
  for (let bit = 0n; bit < 56n; bit++) {
    const ones = low.filter((x) => (x >> bit) & 1n).length;
    expect(ones, `bit ${bit}`).toBeGreaterThan(850); expect(ones, `bit ${bit}`).toBeLessThan(1150);
  }
});
