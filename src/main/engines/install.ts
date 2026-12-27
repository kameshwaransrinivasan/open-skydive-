import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import type { EngineStatus } from '../../shared/types';
const run = promisify(execFile);

/**
 * The two engines are installed unmodified from their official releases into a private folder. Versions and SHA-256
 * values are pinned; REA needs a newer Node than many computers have, so it gets its own copy and the system one is left alone.
 */
export const PINS = {
  node: { version: 'v24.24.0', url: 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip', sha256: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc', dir: 'node-v24.24.0-win-x64' },
  craft: { version: '0.7.0', url: 'https://github.com/storytold/craft-anything/releases/download/v0.7.0/craft-anything-0.7.0-windows-x64-portable.zip', sha256: 'f42ee5bd9b52049579d666de43592305c8a1978a7155a8ea653c0d745f038bf8', dir: 'craft-anything-0.7.0-windows-x64-portable' },
  rea: { version: '7.2.0', pkg: 'rea-agents@7.2.0' },
};

export class Engines {
  busy: string | null = null;
  constructor(readonly root: string, private changed: () => void = () => {}) { mkdirSync(root, { recursive: true }); }
  get node() { return join(this.root, 'node', PINS.node.dir, 'node.exe'); }
  get reaEntry() { return join(this.root, 'rea', 'node_modules', 'rea-agents', 'scripts', 'rea.mjs'); }
  get craftCli() { return join(this.root, 'craft', PINS.craft.dir, 'craft-anything-cli.exe'); }
  get craftConfig() { return join(this.root, 'craft-config'); }

  async status(): Promise<EngineStatus> {
    let rv = ''; try { rv = JSON.parse(readFileSync(join(this.root, 'rea', 'node_modules', 'rea-agents', 'package.json'), 'utf8')).version; } catch { /* not installed */ }
    const rea = existsSync(this.node) && existsSync(this.reaEntry), craft = existsSync(this.craftCli), builder = await this.builder();
    return { busy: this.busy, rea: { installed: rea, version: rv, detail: rea ? 'Ready. Built-in readers work without extra tools; native decompiling needs Ghidra or IDA.' : 'Not installed' }, craft: { installed: craft, version: craft ? PINS.craft.version : '', detail: craft ? 'Ready' : 'Not installed', builder } };
  }
  get craftEnv() { mkdirSync(this.craftConfig, { recursive: true }); return { ...process.env, CRAFT_ANYTHING_CONFIG_DIR: this.craftConfig }; }
  private async craftAi(...args: string[]): Promise<any> { const r = await run(this.craftCli, ['ai', ...args], { env: this.craftEnv, windowsHide: true, timeout: 30_000, maxBuffer: 1e7 }); try { return JSON.parse(r.stdout); } catch { return null; } }
  /**
   * Craft Anything builds with a coding agent already on the computer. Its own detection finds one, and it is registered
   * in SPIDY COMPUTER's private Craft settings, never in the person's own. Paid API services are never picked by themselves.
   */
  async ensureBuilder(): Promise<string | null> {
    const have = ((await this.craftAi('list')) ?? []).find((b: any) => b.enabled !== false && b.kind === 'agent_cli'); if (have) return have.name;
    const found = ((await this.craftAi('detect')) ?? []).map((d: any) => d.suggestion).filter((x: any) => x?.kind === 'agent_cli'), rank = ['claude-code', 'codex', 'gemini'];
    const best = found.sort((x: any, y: any) => ((rank.indexOf(x.model) + 9) % 9) - ((rank.indexOf(y.model) + 9) % 9))[0]; if (!best) return null;
    await this.craftAi('add', best.name, '--kind', 'agent_cli', '--model', best.model); return best.name;
  }
  private async builder(): Promise<string> {
    if (!existsSync(this.craftCli)) return ''; const none = 'No coding agent found. Install one, such as Claude Code, and sign in to it.';
    try { const n = await this.ensureBuilder(); if (!n) return none; if (n !== 'Claude Code') return n; const r = await run('claude', ['auth', 'status'], { windowsHide: true, timeout: 15_000, shell: true }).catch(() => null); return !r || JSON.parse(r.stdout).loggedIn ? n : 'Claude Code is not signed in. Run: claude auth login'; } catch { return none; }
  }

  private set(s: string | null) { this.busy = s; this.changed(); }
  private async download(name: string, url: string, sha256: string, dest: string) {
    const tmp = join(this.root, `${name}.zip`), res = await fetch(url); if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}): ${url}`);
    const total = Number(res.headers.get('content-length')) || 0; let got = 0, shown = -1; const hash = createHash('sha256');
    const src = Readable.fromWeb(res.body as any); src.on('data', (c: Buffer) => { got += c.length; hash.update(c); const p = total ? Math.floor((got / total) * 20) * 5 : 0; if (p !== shown) { shown = p; this.set(`Downloading ${name} ${p}%`); } });
    await pipeline(src, createWriteStream(tmp));
    if (hash.digest('hex') !== sha256) { rmSync(tmp, { force: true }); throw new Error(`The ${name} download did not match its published checksum, so it was discarded.`); }
    this.set(`Unpacking ${name}`); mkdirSync(dest, { recursive: true });
    await run(join(process.env.WINDIR ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', tmp, '-C', dest], { windowsHide: true, maxBuffer: 1e8 }); rmSync(tmp, { force: true });
  }
  async install(which: 'rea' | 'craft') {
    if (this.busy) throw new Error('An installation is already running.');
    try {
      if (which === 'craft') { if (!existsSync(this.craftCli)) await this.download('Craft Anything', PINS.craft.url, PINS.craft.sha256, join(this.root, 'craft')); return; }
      if (!existsSync(this.node)) await this.download('Node.js', PINS.node.url, PINS.node.sha256, join(this.root, 'node'));
      if (!existsSync(this.reaEntry)) {
        this.set('Installing REA (a few minutes)'); const dir = join(this.root, 'rea'), npm = join(this.root, 'node', PINS.node.dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'); mkdirSync(dir, { recursive: true });
        await new Promise<void>((ok, no) => { let err = ''; const c = spawn(this.node, [npm, 'install', '--prefix', dir, PINS.rea.pkg, '--no-audit', '--no-fund'], { cwd: dir, windowsHide: true, env: { ...process.env, PATH: `${join(this.root, 'node', PINS.node.dir)};${process.env.PATH}` } }); c.stderr.on('data', (d) => (err = (err + d).slice(-800))); c.on('error', no); c.on('exit', (code) => (code === 0 ? ok() : no(new Error(`npm could not install REA: ${err}`)))); });
      }
    } finally { this.set(null); }
  }
}
export async function sha256File(path: string) { const h = createHash('sha256'); await pipeline(createReadStream(path), h); return h.digest('hex'); }
export const listDir = (p: string) => { try { return readdirSync(p); } catch { return []; } };
