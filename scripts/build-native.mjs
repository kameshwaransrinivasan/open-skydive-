// Builds the native helper with the C# compiler included in Windows (.NET Framework 4.8), so no SDK is needed.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fw = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const out = join(root, 'resources', 'bin');
mkdirSync(out, { recursive: true });
const csc = (target, file, name, refs) =>
  execFileSync(join(fw, 'csc.exe'), ['/nologo', '/optimize+', '/platform:x64', '/warn:3', `/target:${target}`, `/out:${join(out, name)}`, `/lib:${join(fw, 'WPF')}`, ...refs.map((r) => `/r:${r}`), join(root, 'native', file)], { stdio: 'inherit' });

csc('exe', 'Helper.cs', 'slipstream-helper.exe', ['System.Core.dll', 'Microsoft.CSharp.dll', 'System.Web.Extensions.dll', 'System.Speech.dll', 'UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll']);
if (!process.argv.includes('--release')) csc('winexe', 'Fixture.cs', 'slipstream-fixture.exe', ['System.Core.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', 'System.Web.Extensions.dll']);
console.log('native helper built');
