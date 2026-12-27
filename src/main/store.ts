import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session, Settings } from '../shared/types';

export const defaults = (documents: string): Settings => ({
  shortcut: 'Control+Shift+Space', stopShortcut: 'Control+Alt+Backspace', listenOnOpen: false, cursorSpeed: 1, pace: 'balanced',
  modelSpeed: 'default', keepFocus: false, autoResume: true, resumeAfterMs: 1500,
  overlay: { text: '#ffffff', background: '#2f4f74', accent: '#4d9dff', fontSize: 15, companion: true },
  panelPosition: 'center', theme: 'system', microphoneId: '', noiseCancel: false, wakeWord: true, micMuted: false,
  capture: 'display', captureApp: '', sendScreenshots: true, customInstructions: '', memory: { enabled: true }, models: [], plannerId: '', deciderId: '', fallbackId: '',
  consent: { screen: false, microphone: false, control: false }, projectsDir: join(documents, 'SPIDY COMPUTER Projects'),
  spidy: { sttRoot: 'C:\\SPIDY-STT', wakeRoot: 'C:\\SPIDY-WakeWord', bridge: true },
});
const KINDS = new Set(['gemini', 'ollama', 'lmstudio']);
/** Settings written by Slipstream 0.1.x: unsupported providers are dropped (they are listed in `removed`), old speech fields go. */
export function migrate(s: any): { settings: Partial<Settings>; removed: { id: string; label: string; kind: string; hasKey: boolean }[] } {
  const removed: { id: string; label: string; kind: string; hasKey: boolean }[] = [];
  if (Array.isArray(s.models)) s.models = s.models.map((m: any) => (m.kind === 'compatible' && /:(1234)\b/.test(m.baseUrl ?? '') ? { ...m, kind: 'lmstudio' } : m)).filter((m: any) => (KINDS.has(m.kind) ? true : (removed.push({ id: m.id, label: m.label, kind: m.kind, hasKey: !!m.hasKey }), false)));
  for (const k of ['plannerId', 'deciderId', 'fallbackId']) if (s[k] && !s.models?.some((m: any) => m.id === s[k])) s[k] = '';
  for (const k of ['speech', 'speechLanguage', 'speechConfigId', 'speechModel']) delete s[k];
  if (typeof s.microphoneId === 'string' && /^[0-9a-f]{32,}$/.test(s.microphoneId)) s.microphoneId = ''; // a browser device id means nothing to WASAPI
  if (typeof s.projectsDir === 'string' && /Slipstream Projects$/.test(s.projectsDir)) { /* keep the person's existing folder */ }
  return { settings: s, removed };
}
/** First start of SPIDY COMPUTER: copy (never move) Slipstream's settings and history, so nothing is lost. */
export function adoptOld(from: string, to: string) { if (existsSync(join(to, 'settings.json')) || !existsSync(join(from, 'settings.json'))) return false; mkdirSync(to, { recursive: true }); for (const f of ['settings.json', 'sessions', 'investigations', 'rebuilds']) if (existsSync(join(from, f))) cpSync(join(from, f), join(to, f), { recursive: true, errorOnExist: false });
  // Slipstream's test runs left "Send pictures" off. The owner asked for screenshot understanding with Gemini (23 Dec 2026), so it starts on.
  const file = join(to, 'settings.json'), s = readJson<any>(file); if (s) writeJson(file, { ...s, sendScreenshots: true }); return true; }

export function writeJson(file: string, value: unknown) { const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, JSON.stringify(value, null, 2)); renameSync(tmp, file); }
export function readJson<T>(file: string): T | null { try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return null; } }

export class Store {
  settings: Settings; removed: { id: string; label: string; kind: string; hasKey: boolean }[] = [];
  constructor(readonly dir: string, documents: string) {
    mkdirSync(join(dir, 'sessions'), { recursive: true });
    const d = defaults(documents), m = migrate(readJson<any>(join(dir, 'settings.json')) ?? {}), s = m.settings; this.removed = m.removed;
    // A settings file that exists but cannot be read is kept aside, never silently replaced.
    if (existsSync(join(dir, 'settings.json')) && !Object.keys(s).length) renameSync(join(dir, 'settings.json'), join(dir, `settings.unreadable-${Date.now()}.json`));
    this.settings = { ...d, ...s, overlay: { ...d.overlay, ...s.overlay }, consent: { ...d.consent, ...s.consent }, memory: { ...d.memory, ...s.memory }, spidy: { ...d.spidy, ...s.spidy } };
  }
  update(patch: Partial<Settings>) { this.settings = { ...this.settings, ...patch }; writeJson(join(this.dir, 'settings.json'), this.settings); return this.settings; }
  private file(id: string) { if (!/^[\w-]+$/.test(id)) throw new Error('Bad session id'); return join(this.dir, 'sessions', `${id}.json`); }
  saveSession(s: Session) { writeJson(this.file(s.id), s); }
  session(id: string) { return readJson<Session>(this.file(id)); }
  sessions(): Session[] { return readdirSync(join(this.dir, 'sessions')).filter((f) => f.endsWith('.json')).map((f) => readJson<Session>(join(this.dir, 'sessions', f))).filter((s): s is Session => !!s).sort((a, b) => b.updatedAt - a.updatedAt); }
  deleteSession(id: string) { rmSync(this.file(id), { force: true }); }
}
