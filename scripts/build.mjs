import { build } from 'esbuild'; import { copyFileSync, existsSync, mkdirSync } from 'node:fs'; import { icon } from './icon.mjs';
process.chdir(new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1').replace(/%20/g, ' ')); mkdirSync('dist', { recursive: true }); mkdirSync('resources', { recursive: true });
const common = { bundle: true, logLevel: 'warning', legalComments: 'linked', minify: process.argv.includes('--release'), sourcemap: !process.argv.includes('--release') };
await Promise.all([
  build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs', platform: 'node', format: 'cjs', target: 'node24', external: ['electron'] }),
  build({ ...common, entryPoints: ['src/preload.ts'], outfile: 'dist/preload.cjs', platform: 'node', format: 'cjs', external: ['electron'], sourcemap: false }),
  build({ ...common, entryPoints: { ui: 'src/ui/index.tsx' }, outdir: 'dist', platform: 'browser', format: 'iife', target: 'chrome140', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } }),
  build({ ...common, entryPoints: ['src/ui/ui.css'], outdir: 'dist', sourcemap: false }),
]);
for (const f of ['index.html', 'mic-worklet.js']) copyFileSync(`src/ui/${f}`, `dist/${f}`); if (!existsSync('resources/icon.png')) icon('resources/icon.png'); copyFileSync('resources/icon.png', 'dist/icon.png'); console.log('built');
