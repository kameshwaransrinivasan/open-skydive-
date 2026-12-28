/**
 * Bounded generation for Qwen3.5-2B, whose model card warns it is "more prone to entering thinking loops".
 *
 * - Thinking text never reaches the command parser: anything inside <think>…</think> (or an unclosed <think>) is dropped,
 *   so a command the model only *considered* can never run.
 * - A </think> with no <think> before it means the model has lost the format (measured: it then repeated its whole answer),
 *   so the stream ends there.
 * - Loops end the stream: the same line three times, a line that never ends, or more text than the answer may hold.
 * The guard stops reading; the caller aborts the request, so the GPU is released at once.
 */
export interface GuardLimits { maxChars: number; maxLine: number; repeats: number }
export const GUARD_DEFAULTS: GuardLimits = { maxChars: 6000, maxLine: 1200, repeats: 3 };
export type GuardStop = 'repeat' | 'long_line' | 'too_long' | 'stray_think' | 'truncated';
/**
 * Stops that end the reply in the middle of a line (the guard's own text limits, or Ollama's num_predict cap: done_reason
 * "length"). The unfinished last line must be thrown away, never parsed: `click #12` cut after `click #1` is a valid,
 * wrong command (LineParser.cut()).
 */
export const CUTS_LINE: ReadonlySet<string> = new Set<GuardStop>(['long_line', 'too_long', 'truncated']);

export class StreamGuard {
  private inThink = false; private pending = ''; private line = ''; private total = 0; private seen = new Map<string, number>();
  stopped: GuardStop | null = null; dropped = 0;
  constructor(private lim: GuardLimits = GUARD_DEFAULTS) {}
  /** Returns the visible text of this chunk (thinking removed), or '' once the guard has stopped. */
  push(chunk: string): string {
    if (this.stopped) return '';
    let s = this.pending + chunk, out = ''; this.pending = '';
    for (;;) {
      if (this.inThink) { const e = s.search(/<\/think>/i); if (e < 0) { this.dropped += s.length; const keep = partialTag(s, '</think>'); this.pending = s.slice(s.length - keep); return this.emit(out); } this.dropped += e; s = s.slice(e + 8); this.inThink = false; continue; }
      const c = s.search(/<\/think>/i), b = s.search(/<think>/i);
      if (c >= 0 && (b < 0 || c < b)) { out += s.slice(0, c); this.pending = ''; const r = this.emit(out); this.stopped = this.stopped ?? 'stray_think'; return r; }
      if (b >= 0) { out += s.slice(0, b); s = s.slice(b + 7); this.inThink = true; continue; }
      const keep = Math.max(partialTag(s, '<think>'), partialTag(s, '</think>')); out += s.slice(0, s.length - keep); this.pending = s.slice(s.length - keep); return this.emit(out);
    }
  }
  end(): string { const p = this.inThink ? '' : this.pending; this.pending = ''; return this.emit(p); }
  private emit(text: string): string {
    let ok = '';
    for (const ch of text) {
      if (this.stopped) break;
      this.total++; if (this.total > this.lim.maxChars) { this.stopped = 'too_long'; break; }
      ok += ch;
      if (ch === '\n') { const l = this.line.trim(); this.line = ''; if (l) { const n = (this.seen.get(l) ?? 0) + 1; this.seen.set(l, n); if (n >= this.lim.repeats) { this.stopped = 'repeat'; break; } } }
      else { this.line += ch; if (this.line.length > this.lim.maxLine) { this.stopped = 'long_line'; break; } }
    }
    return ok;
  }
}
/** How many characters at the end of `s` could be the start of `tag`. */
function partialTag(s: string, tag: string) { for (let n = Math.min(tag.length - 1, s.length); n > 0; n--) if (tag.toLowerCase().startsWith(s.slice(-n).toLowerCase())) return n; return 0; }
