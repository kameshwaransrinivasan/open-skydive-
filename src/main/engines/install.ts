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
   * Craft Anything builds with Qwen3.5-2B on this computer, through Ollama's OpenAI-compatible endpoint: SPIDY COMPUTER has
   * no other model. In SPIDY's private Craft settings (never the person's own) that backend is added and chosen as the
   * builder, and every other backend (cloud agents such as Claude Code, Codex or Gemini) is turned off, not deleted.
   */
  static readonly BUILDER = 'SPIDY Qwen3.5-2B';
  /** The saved Qwen3.5-2B tag and Ollama address; set by main.ts so Craft builds with the same model SPIDY uses. */
  builderModel: () => { model: string; baseUrl?: string } = () => ({ model: 'qwen3.5:2b-q4_K_M' });
  async ensureBuilder(model = this.builderModel().model, base = `${(this.builderModel().baseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '')}/v1`): Promise<string | null> {
    const list: any[] = (await this.craftAi('list')) ?? [], name = Engines.BUILDER;
    const mine = list.find((b) => b.name === name);
    if (!mine || mine.model !== model || (mine.base_url ?? mine.baseUrl) !== base) { if (mine) await this.craftAi('remove', name); await this.craftAi('add', name, '--kind', 'openai_compatible', '--model', model, '--base-url', base); }
    for (const b of list) if (b.name !== name && b.enabled !== false) await this.craftAi('off', b.name);
    await this.craftAi('on', name); await this.craftAi('builder', name);
    const now: any[] = (await this.craftAi('list')) ?? []; return now.some((b) => b.name === name && b.enabled !== false) ? name : null;
  }
  private async builder(): Promise<string> {
    if (!existsSync(this.craftCli)) return '';
    try { const n = await this.ensureBuilder(); return n ? `${n} (local, through Ollama)` : 'Craft Anything did not accept the local Qwen3.5-2B builder.'; } catch (e) { return `Craft Anything builder: ${(e as Error).message}`; }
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
