/**
 * Early action (VOI-04): the first safe step of a spoken request starts before the person has finished speaking.
 * Only one kind of step qualifies: opening an app the person named, and only once the words for it are *stable*
 * (two successive partial decodes agree on them) and a continuation follows ("open Chrome and…", "Excel open panni…"),
 * which proves the app's name is complete. Opening an app sends, deletes and pays for nothing. Everything else waits
 * for the final transcript and goes through planning and the safety gate as usual.
 */
const NOT_APP = /\b(?:file|folder|tab|menu|link|button|page|window|settings?|email|mail|message|website|new|my|this|that|it|a|an|the)\b/i;
const EN = /^(?:please\s+|can you\s+|could you\s+)?(?:open|launch|start)\s+(?:up\s+)?(?:the\s+)?([\p{L}\p{N}][\p{L}\p{N}.+&-]*(?:\s[\p{L}\p{N}][\p{L}\p{N}.+&-]*){0,2}?)(?:\s+app)?(?:\s*,|\s+(?:and|then)\b)/iu;
const TANGLISH = /^(?:please\s+)?([\p{L}\p{N}][\p{L}\p{N}.+&-]*(?:\s[\p{L}\p{N}][\p{L}\p{N}.+&-]*){0,2}?)(?:-?(?:a|ah|ai|va|ஐ|அ|ஆ))?\s+(?:open|திற)\s*(?:panni|pannitu|pannittu|panniட்டு|பண்ணி|பண்ணிட்டு|பண்ணிட்டு)(?=\s|$|[,.])/iu;
export function earlyOpen(stable: string): string | null {
  const t = stable.trim(); if (!t) return null; const m = EN.exec(t) ?? TANGLISH.exec(t); if (!m) return null;
  const name = m[1].trim(); return name.length >= 2 && !NOT_APP.test(name) ? name : null;
}
