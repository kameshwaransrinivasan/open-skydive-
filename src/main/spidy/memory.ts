import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readJson, writeJson } from '../store';

import type { MemoryItem } from '../../shared/types';
export type { MemoryItem };

/** Text that must never be kept: secrets, one-time codes, card and account numbers. Memory holds preferences, not data. */
const SECRET = /\b(?:password|passcode|pass ?word|otp|one[- ]time|pin|cvv|api[ _-]?key|secret|token|கடவுச்சொல்)\b|\b(?:\d[ -]?){12,19}\b|\bsk-[\w-]{10,}|\bAIza[\w-]{10,}/i;
export const isSecret = (t: string) => SECRET.test(t);

/**
 * SPIDY COMPUTER's memory: short text facts and preferences the person wants kept between sessions. Never audio, never
 * screen images, never secrets. When SPIDY Brain is connected it owns memory and this store is not used (see adapter).
 */
export class MemoryStore {
  private items: MemoryItem[];
  constructor(private dir: string) { this.items = readJson<MemoryItem[]>(this.file) ?? []; }
  private get file() { return join(this.dir, 'memory.json'); }
  private save() { writeJson(this.file, this.items); return this.list(); }
  list(): MemoryItem[] { return [...this.items].sort((a, b) => b.updatedAt - a.updatedAt); }
  add(text: string, source: MemoryItem['source']): MemoryItem[] {
    const t = String(text).trim().replace(/\s+/g, ' ').slice(0, 500); if (!t) throw new Error('Nothing to remember.');
    if (isSecret(t)) throw new Error('That looks like a password, code or account number. SPIDY COMPUTER does not keep those in memory.');
    const same = this.items.find((m) => m.text.toLowerCase() === t.toLowerCase()); if (same) { same.updatedAt = Date.now(); return this.save(); }
    this.items.push({ id: randomUUID().slice(0, 12), text: t, source, createdAt: Date.now(), updatedAt: Date.now() }); if (this.items.length > 200) this.items.sort((a, b) => b.updatedAt - a.updatedAt).splice(200); return this.save();
  }
  edit(id: string, text: string): MemoryItem[] { const m = this.items.find((x) => x.id === id); if (!m) throw new Error('That memory was not found.'); const t = String(text).trim().slice(0, 500); if (!t) return this.remove(id); if (isSecret(t)) throw new Error('That looks like a secret. It was not saved.'); m.text = t; m.updatedAt = Date.now(); return this.save(); }
  remove(id: string): MemoryItem[] { this.items = this.items.filter((m) => m.id !== id); return this.save(); }
  reset(): MemoryItem[] { this.items = []; return this.save(); }
  /** What the planner sees: the newest facts, bounded. */
  forPrompt(max = 20): string { return this.list().slice(0, max).map((m) => `- ${m.text}`).join('\n'); }
}
