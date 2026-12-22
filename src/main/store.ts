import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session, Settings } from '../shared/types';

export const defaults = (documents: string): Settings => ({
  shortcut: 'Control+Shift+Space', listenOnOpen: false, cursorSpeed: 1, pace: 'balanced',
  overlay: { text: '#ffffff', background: '#2f4f74', accent: '#4d9dff', fontSize: 15, companion: true },
  panelPosition: 'center', theme: 'system', microphoneId: 'default', speech: 'windows', speechLanguage: 'en-US', speechConfigId: '', speechModel: '',
  capture: 'display', captureApp: '', sendScreenshots: true, customInstructions: '', models: [], plannerId: '', deciderId: '', fallbackId: '',
  consent: { screen: false, microphone: false, control: false }, projectsDir: join(documents, 'Slipstream Projects'),
});

export function writeJson(file: string, value: unknown) { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(value, null, 2)); renameSync(tmp, file); }
export function readJson<T>(file: string): T | null { try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return null; } }

export class Store {
  settings: Settings;
  constructor(readonly dir: string, documents: string) {
    mkdirSync(join(dir, 'sessions'), { recursive: true });
    const d = defaults(documents), s = readJson<Partial<Settings>>(join(dir, 'settings.json')) ?? {};
    // A settings file that exists but cannot be read is kept aside, never silently replaced.
    if (existsSync(join(dir, 'settings.json')) && !Object.keys(s).length) renameSync(join(dir, 'settings.json'), join(dir, `settings.unreadable-${Date.now()}.json`));
    this.settings = { ...d, ...s, overlay: { ...d.overlay, ...s.overlay }, consent: { ...d.consent, ...s.consent } };
  }
  update(patch: Partial<Settings>) { this.settings = { ...this.settings, ...patch }; writeJson(join(this.dir, 'settings.json'), this.settings); return this.settings; }
  private file(id: string) { if (!/^[\w-]+$/.test(id)) throw new Error('Bad session id'); return join(this.dir, 'sessions', `${id}.json`); }
  saveSession(s: Session) { writeJson(this.file(s.id), s); }
  session(id: string) { return readJson<Session>(this.file(id)); }
  sessions(): Session[] { return readdirSync(join(this.dir, 'sessions')).filter((f) => f.endsWith('.json')).map((f) => readJson<Session>(join(this.dir, 'sessions', f))).filter((s): s is Session => !!s).sort((a, b) => b.updatedAt - a.updatedAt); }
  deleteSession(id: string) { rmSync(this.file(id), { force: true }); }
}
