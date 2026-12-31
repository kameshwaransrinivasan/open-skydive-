import type { Session } from './types';

/**
 * Round 11 (GB-36): searching past tasks. Skydive's history can be searched by date or by item (REA string scan). SPIDY's
 * Sessions page filters the same way, on this computer only:
 * - words: every word must appear in the title or in any event's text (case and accents ignored);
 * - a date: `2026-12-31`, `31/12/2026`, `31 dec`, `today` or `yesterday` keeps tasks last changed on that day;
 * - a state word (`done`, `failed`, `stopped`, `paused`, `interrupted`) keeps tasks in that state.
 */
const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const STATES = new Set(['done', 'failed', 'stopped', 'paused', 'interrupted']);

/** The calendar day a date term names, as [year, month 0-11, day], or null. */
export function dayOf(term: string, now: Date): [number, number, number] | null {
  const t = term.toLowerCase();
  if (t === 'today') return [now.getFullYear(), now.getMonth(), now.getDate()];
  if (t === 'yesterday') { const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1); return [y.getFullYear(), y.getMonth(), y.getDate()]; }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t); if (m) return [+m[1], +m[2] - 1, +m[3]];
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(t); if (m) return [+m[3], +m[2] - 1, +m[1]];
  return null;
}

export function searchSessions(list: Session[], query: string, now = new Date()): Session[] {
  const words = fold(query).split(/\s+/).filter(Boolean); if (!words.length) return list;
  const days: [number, number, number][] = [], states: string[] = [], text: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i], d = dayOf(w, now);
    // "31 dec" / "dec 31": a day number and a month name next to each other.
    const mi = MONTHS.indexOf(words[i + 1]?.slice(0, 3) ?? ''), mj = MONTHS.indexOf(w.slice(0, 3));
    if (d) days.push(d);
    else if (/^\d{1,2}$/.test(w) && mi >= 0 && words[i + 1].length >= 3) { days.push([now.getFullYear(), mi, +w]); i++; }
    else if (mj >= 0 && w.length >= 3 && /^\d{1,2}$/.test(words[i + 1] ?? '')) { days.push([now.getFullYear(), mj, +words[i + 1]]); i++; }
    else if (STATES.has(w)) states.push(w);
    else text.push(w);
  }
  return list.filter((s) => {
    const u = new Date(s.updatedAt);
    if (days.length && !days.some(([y, m, d]) => u.getFullYear() === y && u.getMonth() === m && u.getDate() === d)) return false;
    const interrupted = s.state === 'paused' && s.events.at(-1)?.kind === 'state' && /closed while this task was running/.test(s.events.at(-1)!.text);
    if (states.length && !states.some((x) => (x === 'interrupted' ? interrupted : s.state === x))) return false;
    if (!text.length) return true;
    const hay = fold([s.title, ...s.events.map((e) => e.text)].join('\n'));
    return text.every((w) => hay.includes(w));
  });
}
