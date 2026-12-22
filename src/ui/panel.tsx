import { useEffect, useRef, useState } from 'react';
import type { PanelState } from '../shared/types';
import { slip, useBoot, useEvent } from './bridge';

const Mic = () => <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden><rect x="7.2" y="2.6" width="5.6" height="9.4" rx="2.8" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M4.4 9.6a5.6 5.6 0 0 0 11.2 0M10 15.2v2.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
const Wave = ({ level }: { level: number }) => <span className="wave" aria-hidden>{[0.55, 1, 0.8, 0.45].map((k, i) => <i key={i} style={{ height: `${3 + Math.min(1, level * k * 1.6) * 13}px` }} />)}</span>;
const pretty = (s: string) => s.replace('Control', 'Ctrl').replace('CommandOrControl', 'Ctrl');

export function Panel() {
  const [boot] = useBoot(); const [s, set] = useState<PanelState | null>(null), [text, setText] = useState(''), [focus, setFocus] = useState(false), [more, setMore] = useState(false); const input = useRef<HTMLInputElement>(null), over = useRef(false), drag = useRef(0), entered = useRef(false);
  useEffect(() => { if (boot) set(boot.panel); }, [boot]); useEvent('panel', (v) => set({ ...v })); useEvent('focusInput', () => input.current?.focus());
  // The window is larger than the pill; everywhere outside the visible parts the mouse goes through to the app below.
  useEffect(() => {
    const move = (e: MouseEvent) => { const hit = !!(e.target as Element).closest?.('.hit') || drag.current > 0; if (hit !== over.current) { over.current = hit; void slip.call('panelHit', hit); } if (drag.current) { drag.current++; void slip.call('dragPanel', 'move'); } };
    const up = () => { if (drag.current) { const moved = drag.current > 4; drag.current = 0; void slip.call('dragPanel', 'end'); if (!moved) input.current?.focus(); } }, leave = () => { if (!drag.current && over.current) { over.current = false; void slip.call('panelHit', false); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (document.activeElement === input.current && input.current?.value) { setText(''); void slip.call('draft', false); } else void slip.call('hidePanel'); } };
    addEventListener('mousemove', move); addEventListener('mouseup', up); document.addEventListener('mouseleave', leave); addEventListener('keydown', key); return () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); document.removeEventListener('mouseleave', leave); removeEventListener('keydown', key); };
  }, []);
  if (!s) return null;
  const busy = ['observing', 'thinking', 'acting', 'confirming', 'paused'].includes(s.run), live = s.listening || focus || !!text, small = s.listening && !busy && !text && !focus;
  const typing = (v: string) => { setText(v); if (!!v !== !!text) void slip.call('draft', !!v); };
  const go = () => { const t = text.trim(); if (!t) return; setText(''); void slip.call('draft', false); void slip.call('instruct', t); };
  const line = s.partial || (busy ? s.status : '');
  return <main className="panel" data-theme={s.theme}>
    <div className={`pill hit ${live || busy ? 'blue' : ''} ${small ? 'small' : ''} ${s.captureActive ? 'seeing' : ''}`} onMouseDown={(e) => { if ((e.target as Element).closest('input,button')) return; drag.current = 1; void slip.call('dragPanel', 'start'); }} onMouseEnter={() => (entered.current = true)}>
      <button className="x" title="Hide" aria-label="Hide Slipstream" onClick={() => slip.call('hidePanel')}>×</button>
      {line && !text && <span key={line} className={`line ${busy && !s.partial ? 'shimmer' : ''}`} role="status">{line}</span>}
      <input ref={input} value={text} aria-label="Tell Slipstream what to do" placeholder={line ? '' : small ? 'Listening' : live ? 'Talk or type' : 'Control computer'} onChange={(e) => typing(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) go(); }} spellCheck={false} />
      <button className="mic" title={s.listening ? 'Stop listening' : 'Talk'} aria-label={s.listening ? 'Stop listening' : 'Talk'} aria-pressed={s.listening} onClick={() => slip.call('toggleVoice', !s.listening)}>{s.listening ? <Wave level={s.micLevel} /> : <Mic />}</button>
      {busy && <button className="stop" title="Stop (Esc twice)" aria-label="Stop" onClick={() => slip.call('stop')}><i /></button>}
    </div>
    {s.confirmation && <section className="card hit ask" role="alertdialog" aria-label={s.confirmation.title}><b>{s.confirmation.title}</b><p>{s.confirmation.detail}</p><div className="row"><button onClick={() => slip.call('answerConfirmation', s.confirmation!.id, false)}>Don’t</button><button className="go" onClick={() => slip.call('answerConfirmation', s.confirmation!.id, true)}>Allow</button></div></section>}
    {!s.confirmation && (s.answer || s.error) && <section className={`card hit ${s.error ? 'bad' : ''}`} role="status"><button className="x in" aria-label="Dismiss" onClick={() => slip.call('dismissAnswer')}>×</button><p className={more ? 'full' : ''}>{s.error || s.answer}</p>{(s.error || s.answer).length > 330 && <button className="link" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>}{s.error && <button className="link" onClick={() => slip.call('openWorkspace', 'settings')}>Open settings</button>}</section>}
    {focus && !text && !busy && !s.answer && !s.error && !s.confirmation && <div className="hint hit"><button onClick={() => slip.call('newSession')} onMouseDown={(e) => e.preventDefault()}>New task</button><button onMouseDown={(e) => e.preventDefault()} onClick={() => slip.call('openWorkspace', 'work')}>Workspace</button><span>{pretty(s.shortcut)}</span></div>}
  </main>;
}
