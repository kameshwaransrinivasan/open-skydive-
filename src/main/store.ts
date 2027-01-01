import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelConfig, Session, Settings } from '../shared/types';

/** The one runtime model. Its tag can be another qwen3.5:2b quantization; nothing else is accepted (see providers/index.ts). */
export const QWEN_MODEL: ModelConfig = { id: 'qwen35-2b', label: 'Qwen3.5-2B', kind: 'ollama', model: 'qwen3.5:2b-q4_K_M', hasKey: false, coords: 'auto' };
const isQwen = (m: any) => m?.kind === 'ollama' && typeof m.model === 'string' && /^qwen3\.5:2b(?:-[\w.]+)?$/i.test(m.model.trim()) && !/cloud/i.test(m.model) && (!m.baseUrl || /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/i.test(m.baseUrl));

export const defaults = (documents: string): Settings => ({
  shortcut: 'Control+Shift+Space', stopShortcut: 'Control+Alt+Backspace', cursorSpeed: 1, pace: 'balanced',
  keepFocus: false, autoResume: true, resumeAfterMs: 1500,
  overlay: { text: '#ffffff', background: '#2f4f74', accent: '#4d9dff', fontSize: 15, companion: true },
  panelPosition: 'center', theme: 'system', wakeWord: true, micMuted: false,
  capture: 'display', captureApp: '', displayId: null, sendScreenshots: true, keepHistory: true, customInstructions: '', memory: { enabled: true },
  models: [QWEN_MODEL], plannerId: QWEN_MODEL.id,
  consent: { screen: false, microphone: false, control: false },
  spidy: { bridge: true },
  voice: { device: 'Realtek', endOfSpeechMs: 550, earlyStart: true, pauseForMedia: true },
});
export interface Removed { id: string; label: string; kind: string; model: string; hasKey: boolean }
/**
 * Settings from earlier versions. Qwen3.5-2B is the only runtime model, so every other model entry (Gemini, LM Studio,
 * other Ollama models) is dropped and listed in `removed`; their saved keys stay in Windows Credential Manager untouched.
 * Speech-to-text, fallback and second-model fields go. The person's other choices are kept as they were.
 */
export function migrate(s: any): { settings: Partial<Settings>; removed: Removed[] } {
  const removed: Removed[] = [];
  if (Array.isArray(s.models)) s.models = s.models.filter((m: any) => (isQwen(m) ? true : (removed.push({ id: m.id, label: m.label, kind: m.kind, model: m.model, hasKey: !!m.hasKey }), false)));
  if (s.models && !s.models.length) s.models = [QWEN_MODEL];
  if (s.models && !s.models.some((m: any) => m.id === s.plannerId)) s.plannerId = s.models[0].id;
  for (const k of ['deciderId', 'fallbackId', 'modelSpeed', 'listenOnOpen', 'microphoneId', 'noiseCancel', 'speech', 'speechLanguage', 'speechConfigId', 'speechModel']) delete s[k];
  // The separate wake-word engine (C:\\SPIDY-WakeWord) is gone: the wake phrase is spotted in the speech engine's transcripts.
  if (s.spidy) { delete s.spidy.sttRoot; delete s.spidy.wakeRoot; }
  // The Python Parakeet engine folder setting is gone (audit F3): the engine ships with the app and no setting picks a folder.
  if (s.voice) delete s.voice.sttRoot;
  return { settings: s, removed };
}
/** First start of SPIDY COMPUTER: copy (never move) Slipstream's settings and history, so nothing is lost. */
export function adoptOld(from: string, to: string) { if (existsSync(join(to, 'settings.json')) || !existsSync(join(from, 'settings.json'))) return false; mkdirSync(to, { recursive: true }); for (const f of ['settings.json', 'sessions', 'investigations', 'rebuilds']) if (existsSync(join(from, f))) cpSync(join(from, f), join(to, f), { recursive: true, errorOnExist: false }); return true; }

/**
 * At-rest protection for what the person said and did (chat sessions, memory): Windows DPAPI through Electron's
 * safeStorage, bound to this Windows user (Deep Audit #10). Set once at start-up by main.ts when DPAPI is available.
 * Protected files start with PROTECTED; plain JSON from older versions is still read and is protected when next saved.
 */
export interface Protector { encrypt(text: string): Buffer; decrypt(data: Buffer): string }
const PROTECTED = 'SPIDY-DPAPI-1\n';
let protector: Protector | null = null;
export function setProtector(p: Protector | null) { protector = p; }
export function writeJson(file: string, value: unknown, opts: { protect?: boolean } = {}) {
  const text = JSON.stringify(value, null, 2), tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, opts.protect && protector ? Buffer.concat([Buffer.from(PROTECTED), Buffer.from(protector.encrypt(text).toString('base64'))]) : text);
  renameSync(tmp, file);
}
export function readJson<T>(file: string): T | null {
  try {
    const raw = readFileSync(file, 'utf8');
    if (!raw.startsWith(PROTECTED)) return JSON.parse(raw) as T;
    if (!protector) return null; // protected by DPAPI and no way to open it here: treated as absent, never overwritten blindly
    return JSON.parse(protector.decrypt(Buffer.from(raw.slice(PROTECTED.length), 'base64'))) as T;
  } catch { return null; }
}

export class Store {
  settings: Settings; removed: Removed[] = [];
  /** Sessions kept in memory only, while history is off. */
  private volatile = new Map<string, Session>();
  constructor(readonly dir: string, documents: string) {
    mkdirSync(join(dir, 'sessions'), { recursive: true });
    const d = defaults(documents), m = migrate(readJson<any>(join(dir, 'settings.json')) ?? {}), s = m.settings; this.removed = m.removed;
    // A settings file that exists but cannot be read is kept aside, never silently replaced.
    if (existsSync(join(dir, 'settings.json')) && !Object.keys(s).length) renameSync(join(dir, 'settings.json'), join(dir, `settings.unreadable-${Date.now()}.json`));
    this.settings = { ...d, ...s, overlay: { ...d.overlay, ...s.overlay }, consent: { ...d.consent, ...s.consent }, memory: { ...d.memory, ...s.memory }, spidy: { ...d.spidy, ...s.spidy }, voice: (({ keepAudio: _, ...v }: Record<string, unknown>) => ({ ...d.voice, ...v }))(s.voice ?? {}) };
    if (this.removed.length) writeJson(join(dir, 'settings.json'), this.settings);
  }
  update(patch: Partial<Settings>) { this.settings = { ...this.settings, ...patch }; writeJson(join(this.dir, 'settings.json'), this.settings); return this.settings; }
  private file(id: string) { if (!/^[\w-]+$/.test(id)) throw new Error('Bad session id'); return join(this.dir, 'sessions', `${id}.json`); }
  saveSession(s: Session) { if (this.settings.keepHistory) writeJson(this.file(s.id), s, { protect: true }); else { this.file(s.id); this.volatile.set(s.id, s); } }
  session(id: string) { return this.volatile.get(id) ?? readJson<Session>(this.file(id)); }
  sessions(): Session[] {
    const disk = readdirSync(join(this.dir, 'sessions')).filter((f) => f.endsWith('.json')).map((f) => readJson<Session>(join(this.dir, 'sessions', f))).filter((s): s is Session => !!s && !this.volatile.has(s.id));
    return [...this.volatile.values(), ...disk].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  deleteSession(id: string) { this.volatile.delete(id); rmSync(this.file(id), { force: true }); }
}
