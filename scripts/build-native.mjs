// Builds the native helper with the C# compiler included in Windows (.NET Framework 4.8), so no SDK is needed.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fw = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const out = join(root, 'resources', 'bin');
mkdirSync(out, { recursive: true });
// Release builds (npm run dist) leave out SPIDY_TEST_HOOKS, so the helper's test.* commands cannot be reached in a
// shipped helper whatever the environment says (Deep Audit F2).
const release = process.argv.includes('--release');
const defines = release ? [] : ['/define:SPIDY_TEST_HOOKS'];
const csc = (target, file, name, refs) =>
  execFileSync(join(fw, 'csc.exe'), ['/nologo', '/optimize+', '/platform:x64', '/warn:3', ...defines, `/target:${target}`, `/out:${join(out, name)}`, `/lib:${join(fw, 'WPF')}`, ...refs.map((r) => `/r:${r}`), join(root, 'native', file)], { stdio: 'inherit' });

// --out-suffix writes spidy-helper.release.exe beside the development helper (used by tests/integration/helper-test-hooks).
csc('exe', 'Helper.cs', release && process.argv.includes('--out-suffix') ? 'spidy-helper.release.exe' : 'spidy-helper.exe', ['System.Core.dll', 'Microsoft.CSharp.dll', 'System.Web.Extensions.dll', 'UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll']);
if (!release) csc('winexe', 'Fixture.cs', 'spidy-fixture.exe', ['System.Core.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Web.Extensions.dll']);
console.log(`native helper built (${release ? 'release: test hooks compiled out' : 'development: test hooks available with SPIDY_TEST_INPUT=1'})`);

// The speech engine: spidy-asr.exe (Rust, TinyASR + WASAPI), built with cargo from native/asr. The vendored TinyASR source
// is checked against native/asr/vendor/tinyasr/VENDOR.md by cargo's path dependency only; scripts/check-asr-vendor.mjs
// verifies the checksums. --skip-asr leaves an existing spidy-asr.exe in place (for machines without Rust).
if (!process.argv.includes('--skip-asr')) {
  const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
  const cargo = [join(cargoHome, 'bin', 'cargo.exe'), 'cargo'].find((c) => c === 'cargo' || existsSync(c));
  const asr = join(root, 'native', 'asr');
  execFileSync(cargo, ['build', '--release', '--locked'], { cwd: asr, stdio: 'inherit' });
  copyFileSync(join(asr, 'target', 'release', 'spidy-asr.exe'), join(out, 'spidy-asr.exe'));
  console.log('speech engine built (spidy-asr.exe, TinyASR)');
}
