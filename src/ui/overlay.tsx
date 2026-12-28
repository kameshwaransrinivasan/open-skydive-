import { useEffect, useRef, useState } from 'react';
import type { Events } from '../shared/api';
import type { Drawing } from '../shared/types';
import { slip, useEvent } from './bridge';

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** A drawing's own colours override the settings style for that drawing only; anything that is not a hex colour is ignored. */
const own = (d: Drawing) => { const v: Record<string, string> = {}; if (d.color && HEX.test(d.color)) v['--mark'] = d.color; if (d.textColor && HEX.test(d.textColor)) v['--ink'] = d.textColor; if (d.background && HEX.test(d.background)) v['--fill'] = d.background; return v as React.CSSProperties; };

/** Drawings arrive in physical desktop pixels; each overlay covers one display and converts them to its own space. */
export function Overlay() {
  const [u, set] = useState<Events['overlay'] | null>(null), [, tick] = useState(0); const born = useRef(new Map<string, number>()), over = useRef(false);
  useEvent('overlay', (v) => { for (const d of v.drawings ?? []) if (!born.current.has(d.id)) born.current.set(d.id, Date.now()); set(v); });
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    const move = (e: MouseEvent) => { const el = (e.target as Element).closest?.('.mark,.kill') ?? null; document.querySelectorAll('.mark.near').forEach((m) => m !== el && m.classList.remove('near')); for (const m of document.querySelectorAll<HTMLElement>('.mark')) { const r = m.getBoundingClientRect(); m.classList.toggle('near', e.clientX > r.left - 14 && e.clientX < r.right + 14 && e.clientY > r.top - 14 && e.clientY < r.bottom + 14); } const hit = !!(e.target as Element).closest?.('.kill'); if (hit !== over.current) { over.current = hit; void slip.call('overlayHit', hit); } };
    addEventListener('mousemove', move); return () => { clearInterval(t); removeEventListener('mousemove', move); };
  }, []);
  if (!u?.origin || !u.scale) return null; const [ox, oy, ow, oh] = u.origin, k = u.scale, X = (x: number) => (x - ox) / k, Y = (y: number) => (y - oy) / k; const inside = (x: number, y: number) => x >= ox && y >= oy && x < ox + ow && y < oy + oh;
  const remove = (d: Drawing) => { void slip.call('removeDrawing', d.id); void slip.call('overlayHit', false); over.current = false; };
  const now = Date.now(), show = (u.drawings ?? []).filter((d) => !d.ttl || now - (born.current.get(d.id) ?? now) < d.ttl); const c = u.cursor, st = u.style;
  const tag = (d: Drawing, x: number, y: number, text?: string) => text ? <span className="tag" style={{ left: Math.max(6, Math.min(x, ow / k - 240)), top: Math.max(6, y) }}>{text}</span> : null;
  return <div className="overlay" style={{ '--ink': st?.text, '--fill': st?.background, '--mark': st?.accent, '--size': `${st?.fontSize ?? 15}px` } as React.CSSProperties}>
    <svg className="lines" width="100%" height="100%">{show.map((d) => {
      if (d.kind === 'arrow') { const [x1, y1, x2, y2] = [X(d.from[0]), Y(d.from[1]), X(d.to[0]), Y(d.to[1])], a = Math.atan2(y2 - y1, x2 - x1), tx = x2 - Math.cos(a) * 6, ty = y2 - Math.sin(a) * 6, bend = Math.min(40, Math.hypot(x2 - x1, y2 - y1) * 0.18), mx = (x1 + tx) / 2 - Math.sin(a) * bend, my = (y1 + ty) / 2 + Math.cos(a) * bend, h = Math.atan2(ty - my, tx - mx); const p = (o: number) => `${tx - Math.cos(h + o) * 15} ${ty - Math.sin(h + o) * 15}`; return <g key={d.id} className="ink" style={own(d)}><path pathLength={1} className="draw" d={`M${x1} ${y1} Q${mx} ${my} ${tx} ${ty}`} /><path className="head" d={`M${p(0.45)} L${tx} ${ty} L${p(-0.45)}`} /></g>; }
      if (d.kind === 'line') return <polyline key={d.id} className="ink" style={own(d)} points={d.points.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')} />; return null; })}</svg>
    {show.map((d) => {
      const kill = <button className="kill" aria-label="Remove drawing" onClick={() => remove(d)}>×</button>;
      if (d.kind === 'box' || d.kind === 'circle') { const [x, y, w, h] = d.rect; if (!inside(x + w / 2, y + h / 2)) return null; const pad = d.kind === 'circle' ? 10 : 5; return <div key={d.id} style={own(d)}><div className={`mark ${d.kind}`} style={{ left: X(x) - pad, top: Y(y) - pad, width: w / k + pad * 2, height: h / k + pad * 2 }}>{kill}</div>{tag(d, X(x), Y(y + h) + pad + 6 > oh / k - 40 ? Y(y) - pad - 36 : Y(y + h) + pad + 6, d.label)}</div>; }
      if (d.kind === 'arrow') return inside(...d.to) ? <div key={d.id} style={own(d)}><div className="mark spot" style={{ left: X(d.from[0]) - 12, top: Y(d.from[1]) - 12, width: 24, height: 24 }}>{kill}</div>{tag(d, X(d.from[0]) - 20, d.from[1] < d.to[1] ? Y(d.from[1]) - 38 : Y(d.from[1]) + 8, d.label)}</div> : null;
      if (d.kind === 'step') return inside(...d.at) ? <div key={d.id} className="mark badge" style={{ ...own(d), left: X(d.at[0]) - 14, top: Y(d.at[1]) - 14 }}><b>{d.n}</b>{d.label && <span>{d.label}</span>}{kill}</div> : null;
      if (d.kind === 'pointer') {
        // A pointer, not an arrow: a cursor-shaped hand whose tip rests on the spot, with a pulse round the tip.
        if (!inside(...d.at)) return null; const x = X(d.at[0]), y = Y(d.at[1]), fill = { fill: 'var(--mark)' }, ring = { stroke: 'var(--mark)' };
        return <div key={d.id} style={own(d)}><div className="mark pointer" style={{ left: x - 4, top: y - 2, width: 30, height: 38 }}>
          <svg width="30" height="38" viewBox="0 0 30 38" overflow="visible" style={{ filter: 'drop-shadow(0 2px 4px #0008)' }} aria-hidden="true">
            <circle cx="4" cy="2" r="5" fill="none" strokeWidth="3" style={ring}><animate attributeName="r" values="4;16;4" dur="1.4s" repeatCount="indefinite" /><animate attributeName="opacity" values="0.9;0;0.9" dur="1.4s" repeatCount="indefinite" /></circle>
            <path d="M4 2 L4 30 L11 23.5 L15.5 34 L20.5 32 L16 21.5 L25 21.5 Z" stroke="#fff" strokeWidth="2" strokeLinejoin="round" style={fill} />
          </svg>{kill}</div>{tag(d, x + 24, y + 34 > oh / k - 40 ? y - 40 : y + 34, d.label)}</div>;
      }
      if (d.kind === 'label') return inside(...d.at) ? <div key={d.id} className="mark tag" style={{ ...own(d), left: X(d.at[0]), top: Y(d.at[1]) }}>{d.label}{kill}</div> : null; return null; })}
    {c?.visible && inside(c.x, c.y) && <div className="buddy" style={{ transform: `translate(${X(c.x)}px, ${Y(c.y)}px)`, transitionDuration: `${c.ms}ms` }}><i key={`${c.x},${c.y},${c.click ?? 0}`} className={c.click ? 'tap' : ''} style={{ animationDelay: `${c.ms}ms` }} /></div>}
  </div>;
}
