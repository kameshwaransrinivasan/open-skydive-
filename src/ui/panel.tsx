import { useEffect, useRef, useState } from 'react';
import type { Attachment, PanelState } from '../shared/types';
import { slip, useBoot, useEvent } from './bridge';

const Mic = () => <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden><rect x="7.2" y="2.6" width="5.6" height="9.4" rx="2.8" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M4.4 9.6a5.6 5.6 0 0 0 11.2 0M10 15.2v2.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
const MicOff = () => <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden><rect x="7.2" y="2.6" width="5.6" height="9.4" rx="2.8" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M4.4 9.6a5.6 5.6 0 0 0 11.2 0M10 15.2v2.4M3 3l14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
const Wave = ({ level }: { level: number }) => <span className="wave" aria-hidden>{[0.55, 1, 0.8, 0.45].map((k, i) => <i key={i} style={{ height: `${3 + Math.min(1, level * k * 1.6) * 13}px` }} />)}</span>;
type Pic = Attachment & { url: string };
/** A picture becomes a JPEG of at most 1600 px on its longest side, drawn on a canvas: smaller to send, and photo metadata (place, camera) is dropped. */
const toPic = (f: File): Promise<Pic> => new Promise((ok, no) => {
  if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(f.type)) return no(new Error('Only pictures can be attached.')); if (f.size > 25_000_000) return no(new Error('That picture is too large.'));
  const r = new FileReader(); r.onerror = () => no(new Error('That picture could not be read.'));
  r.onload = () => { const img = new Image(); img.onerror = () => no(new Error('That picture could not be opened.')); img.onload = () => { const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); const url = c.toDataURL('image/jpeg', 0.85); ok({ mediaType: 'image/jpeg', base64: url.slice(url.indexOf(',') + 1), name: f.name.slice(0, 80), url }); }; img.src = String(r.result); };
  r.readAsDataURL(f);
});
const Clip = () => <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden><path d="M13.5 6.5 8 12a1.8 1.8 0 0 0 2.5 2.5L16 9a3.5 3.5 0 0 0-5-5L5.3 9.7a5.2 5.2 0 0 0 7.4 7.4L17 12.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>;
const pretty = (s: string) => s.replace('Control', 'Ctrl').replace('CommandOrControl', 'Ctrl');

export function Panel() {
  const [boot] = useBoot(); const [s, set] = useState<PanelState | null>(null), [text, setText] = useState(''), [focus, setFocus] = useState(false), [more, setMore] = useState(false), [pics, setPics] = useState<Pic[]>([]), [picError, setPicError] = useState(''), file = useRef<HTMLInputElement>(null); const input = useRef<HTMLInputElement>(null), over = useRef(false), drag = useRef(0), entered = useRef(false);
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
  const go = () => { const t = text.trim() || (pics.length ? 'Look at the attached picture.' : ''); if (!t) return; setText(''); void slip.call('draft', false); void slip.call('instruct', t, pics.map(({ mediaType, base64, name }) => ({ mediaType, base64, name }))); setPics([]); };
  const add = async (files: File[]) => { setPicError(''); try { const got = await Promise.all(files.filter((f) => f.type.startsWith('image/')).map(toPic)); if (!got.length) return; setPics((p) => { const n = [...p, ...got]; if (n.length > 3) setPicError('Up to 3 pictures.'); return n.slice(0, 3); }); input.current?.focus(); } catch (e) { setPicError((e as Error).message); } };
  const line = s.partial || (busy ? s.status : ''), paused = s.run === 'paused' && /Resume/.test(s.status), wakeOn = ['LISTENING', 'COOLDOWN', 'REARMING', 'WAKE_DETECTED'].includes(s.wake);
  return <main className="panel" data-theme={s.theme}>
    <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add([...e.dataTransfer.files]); }} onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); void add(f); } }} className={`pill hit ${live || busy ? 'blue' : ''} ${small ? 'small' : ''} ${s.captureActive ? 'seeing' : ''}`} onMouseDown={(e) => { if ((e.target as Element).closest('input,button')) return; drag.current = 1; void slip.call('dragPanel', 'start'); }} onMouseEnter={() => (entered.current = true)}>
      <button className="x" title="Minimize (the shortcut reopens it)" aria-label="Minimize SPIDY COMPUTER" onClick={() => slip.call('minimizePanel')}>×</button>
      {wakeOn && !s.muted && <i className="wake" title="Listening for “Spidy” or “Hey Spidy”" aria-label="Wake word on" />}
      {line && !text && <span key={line} className={`line ${busy && !s.partial ? 'shimmer' : ''}`} role="status" title={s.raw && s.raw !== s.partial ? `Heard: ${s.raw}` : undefined}>{line}</span>}
      {pics.map((p, i) => <button key={i} className="pic" title={`${p.name ?? 'Picture'}: click to remove`} aria-label={`Remove picture ${i + 1}`} onClick={() => setPics((x) => x.filter((_, j) => j !== i))}><img src={p.url} alt="" /></button>)}
      <input ref={input} value={text} aria-label="Tell SPIDY COMPUTER what to do" placeholder={line ? '' : s.muted ? 'Microphone muted' : small ? 'Listening' : live ? 'Talk or type' : s.speech === 'loading' ? 'Loading speech…' : 'Control computer'} onChange={(e) => typing(e.target.value)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) go(); }} spellCheck={false} />
      <button className="attach" title="Attach a picture (or paste or drop one)" aria-label="Attach a picture" onClick={() => file.current?.click()}><Clip /></button><input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ''; }} />
      <button className="mic" title={s.listening ? 'Stop listening' : 'Talk'} aria-label={s.listening ? 'Stop listening' : 'Talk'} aria-pressed={s.listening} onClick={() => slip.call('toggleVoice', !s.listening)}>{s.listening ? <Wave level={s.micLevel} /> : <Mic />}</button>
      {(s.listening || wakeOn || s.muted) && <button className={`mute ${s.muted ? 'on' : ''}`} title={s.muted ? 'Unmute the microphone' : 'Mute the microphone'} aria-label={s.muted ? 'Unmute' : 'Mute'} aria-pressed={s.muted} onClick={() => slip.call('setMute', !s.muted)}><MicOff /></button>}
      {paused && <button className="resume" title="Resume" aria-label="Resume" onClick={() => slip.call('resumeTask')}>▶</button>}
      {busy && <button className="stop" title="Stop (Esc twice)" aria-label="Stop" onClick={() => slip.call('stop')}><i /></button>}
    </div>
    {picError && <section className="card hit bad" role="alert"><button className="x in" aria-label="Dismiss" onClick={() => setPicError('')}>×</button><p>{picError}</p></section>}
    {s.confirmation && <section className="card hit ask" role="alertdialog" aria-label={s.confirmation.title}><b>{s.confirmation.title}</b><p>{s.confirmation.detail}</p><div className="row"><button onClick={() => slip.call('answerConfirmation', s.confirmation!.id, false)}>Don’t</button><button className="go" onClick={() => slip.call('answerConfirmation', s.confirmation!.id, true)}>Allow</button></div></section>}
    {!s.confirmation && (s.answer || s.error) && <section className={`card hit ${s.error ? 'bad' : ''}`} role="status"><button className="x in" aria-label="Dismiss" onClick={() => slip.call('dismissAnswer')}>×</button><p className={more ? 'full' : ''}>{s.error || s.answer}</p>{(s.error || s.answer).length > 330 && <button className="link" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>}{s.error && <button className="link" onClick={() => slip.call('openWorkspace', 'settings')}>Open settings</button>}</section>}
    {focus && !text && !busy && !s.answer && !s.error && !s.confirmation && <div className="hint hit"><button onClick={() => slip.call('newSession')} onMouseDown={(e) => e.preventDefault()}>New task</button><button onMouseDown={(e) => e.preventDefault()} onClick={() => slip.call('openWorkspace', 'work')}>Workspace</button><button onMouseDown={(e) => e.preventDefault()} onClick={() => slip.call('clearOverlay', 'all')} title="Clear drawings, pointers and notes">Clear</button><button onMouseDown={(e) => e.preventDefault()} onClick={() => slip.call('endSession')} title="Stop, stop listening, clear the screen and close">End</button><span title="Active model">{s.modelLabel || 'No model'}</span><span>{pretty(s.shortcut)}</span></div>}
  </main>;
}
