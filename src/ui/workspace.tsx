import { useEffect, useState, type ReactNode } from 'react';
import type { EngineStatus, Investigation, PanelState, Rebuild, Session, Settings } from '../shared/types';
import { slip, useBoot, useEvent } from './bridge';
import { SettingsView } from './settings';

const TABS = [['work', 'Work'], ['reverse', 'Reverse Engineer'], ['rebuild', 'Rebuild'], ['sessions', 'Sessions'], ['settings', 'Settings']] as const;
export function useAction() { const [error, setError] = useState(''), [busy, setBusy] = useState(false); const act = async <T,>(p: Promise<T>): Promise<T | undefined> => { setBusy(true); setError(''); try { return await p; } catch (e) { setError((e as Error).message); return undefined; } finally { setBusy(false); } }; return { error, busy, act, clear: () => setError('') }; }
const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const Problem = ({ text }: { text: string }) => (text ? <p className="problem" role="alert">{text}</p> : null);

export function Workspace() {
  const [boot] = useBoot(), [tab, setTab] = useState(''), [settings, setSettings] = useState<Settings | null>(null), [panel, setPanel] = useState<PanelState | null>(null), [engines, setEngines] = useState<EngineStatus | null>(null), [from, setFrom] = useState<Investigation | null>(null);
  useEffect(() => { if (boot) { setSettings(boot.settings); setPanel(boot.panel); setEngines(boot.engines); setTab(boot.tab); } }, [boot]); useEvent('settings', setSettings); useEvent('panel', (p) => setPanel({ ...p })); useEvent('engines', setEngines); useEvent('tab', setTab);
  if (!boot || !settings || !panel || !engines) return null; const [name, sub] = tab.split(':');
  return <div className="app" data-theme={settings.theme}>
    <nav><header className="brand">Slipstream</header>{TABS.map(([id, label]) => <button key={id} aria-current={name === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>)}
      <footer>{panel.captureActive && <span className="live">Screen is being read</span>}{panel.listening && <span className="live">Microphone is on</span>}<small>{boot.version}</small></footer></nav>
    <main className="page"><div className="titlebar" />
      {name === 'work' && <Work panel={panel} settings={settings} go={setTab} />}
      {name === 'reverse' && <Reverse engines={engines} settings={settings} onRebuild={(i) => { setFrom(i); setTab('rebuild'); }} go={setTab} />}
      {name === 'rebuild' && <RebuildView engines={engines} from={from} clearFrom={() => setFrom(null)} go={setTab} />}
      {name === 'sessions' && <Sessions />}
      {name === 'settings' && <SettingsView settings={settings} engines={engines} start={sub} />}
    </main></div>;
}

function Events({ s }: { s: Session }) { return <ol className="log">{s.events.map((e, i) => <li key={i} className={`${e.kind} ${e.ok === false ? 'bad' : ''}`}><time>{new Date(e.at).toLocaleTimeString()}</time><span>{e.text}</span></li>)}</ol>; }
const Usage = ({ s }: { s: Session }) => <small className="usage">{(s.usage.input + s.usage.output).toLocaleString()} tokens{s.usage.costUsd ? `, about $${s.usage.costUsd.toFixed(3)}` : s.usage.costUsd === null ? ', cost not reported by this provider' : ''}</small>;

function Work({ panel, settings, go }: { panel: PanelState; settings: Settings; go(t: string): void }) {
  const [s, set] = useState<Session | null>(null), [text, setText] = useState(''), a = useAction(); useEvent('session', (v) => set({ ...v }));
  useEffect(() => { if (panel.sessionId) void slip.call('sessions').then((l) => set(l.find((x) => x.id === panel.sessionId) ?? null)); else set(null); }, [panel.sessionId]);
  const busy = ['observing', 'thinking', 'acting', 'confirming', 'paused'].includes(panel.run), ready = panel.ready.model && panel.ready.consent;
  return <section><h1>Work</h1>
    {!ready && <div className="setup"><p>Two things are needed before Slipstream can work on this computer.</p><ol><li className={panel.ready.model ? 'ok' : ''}><button className="link" onClick={() => go('settings:models')}>Connect a model</button></li><li className={panel.ready.consent ? 'ok' : ''}><button className="link" onClick={() => go('settings:privacy')}>Allow it to see and control the screen</button></li></ol></div>}
    <form className="compose" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { void a.act(slip.call('instruct', text)); setText(''); } }}><input aria-label="Task" placeholder={busy ? 'Add to or change the current task' : 'What should be done?'} value={text} onChange={(e) => setText(e.target.value)} />{busy ? <><button>Send</button><button type="button" className="danger" onClick={() => slip.call('stop')}>Stop</button></> : <button className="primary" disabled={!ready}>Start</button>}</form><Problem text={a.error || panel.error} />
    {busy && <p className="status" role="status">{panel.status}</p>}
    {s ? <><div className="head"><h2>{s.title}</h2><Usage s={s} />{!busy && <button onClick={() => slip.call('newSession')}>New task</button>}</div><Events s={s} /></> : ready && <p className="empty">Press {settings.shortcut.replace('Control', 'Ctrl')} anywhere to open the panel, or start here. Each step appears on this page as it happens.</p>}
  </section>;
}

function Sessions() {
  const [list, set] = useState<Session[] | null>(null), [open, setOpen] = useState<string | null>(null), a = useAction(); useEffect(() => { void slip.call('sessions').then(set); }, []); const s = list?.find((x) => x.id === open);
  return <section><h1>Sessions</h1><Problem text={a.error} />{list && !list.length && <p className="empty">Tasks you give Slipstream are kept here, on this computer only.</p>}
    <div className="split"><ul className="list">{list?.map((x) => <li key={x.id}><button aria-current={open === x.id} onClick={() => setOpen(x.id)}><b>{x.title}</b><small>{when(x.updatedAt)} · {x.state}</small></button></li>)}</ul>
      {s && <article><div className="head"><h2>{s.title}</h2><Usage s={s} /><button onClick={() => a.act(slip.call('continueSession', s.id))}>Continue</button><button className="danger" onClick={() => a.act(slip.call('deleteSession', s.id)).then((l) => { if (l) { set(l); setOpen(null); } })}>Delete</button></div><Events s={s} /></article>}</div></section>;
}

const NeedEngine = ({ which, go }: { which: string; go(t: string): void }) => <div className="setup"><p>{which} is not installed yet.</p><button className="primary" onClick={() => go('settings:engines')}>Install it in Settings</button></div>;
const Target = ({ value, set, placeholder }: { value: string; set(v: string): void; placeholder: string }) => <label className="field">Target<div className="join"><input value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} /><button type="button" onClick={() => slip.call('pickTarget', false).then((p) => p && set(p))}>File…</button><button type="button" onClick={() => slip.call('pickTarget', true).then((p) => p && set(p))}>Folder…</button></div></label>;

function Reverse({ engines, settings, onRebuild, go }: { engines: EngineStatus; settings: Settings; onRebuild(i: Investigation): void; go(t: string): void }) {
  const [list, set] = useState<Investigation[]>([]), [open, setOpen] = useState<string | null>(null), [target, setTarget] = useState(''), [q, setQ] = useState(''), [done, setDone] = useState(''), a = useAction();
  useEffect(() => { void slip.call('investigations').then((l) => { set(l); setOpen((o) => o ?? l[0]?.id ?? null); }); }, []); useEvent('investigation', (i) => { set((l) => (l.some((x) => x.id === i.id) ? l.map((x) => (x.id === i.id ? i : x)) : [i, ...l])); setOpen((o) => (o && i.status !== 'running' ? o : i.id)); }); const i = list.find((x) => x.id === open);
  if (!engines.rea.installed) return <section><h1>Reverse Engineer</h1><NeedEngine which="REA" go={go} /></section>;
  return <section><h1>Reverse Engineer</h1>
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void a.act(slip.call('startInvestigation', target, q)).then((x) => x && setOpen(x.id)); }}><Target value={target} set={setTarget} placeholder="A program, an app folder or a web address" /><label className="field">What do you want to know?<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="How does it import files?" /></label><div className="row"><button className="primary" disabled={!target.trim() || !q.trim() || a.busy}>Investigate</button>{!settings.plannerId && <small>Without a model you get REA’s raw findings, not an explanation.</small>}</div><Problem text={a.error} /></form>
    <div className="split"><ul className="list">{list.map((x) => <li key={x.id}><button aria-current={open === x.id} onClick={() => setOpen(x.id)}><b>{x.question}</b><small>{x.target.split(/[\\/]/).pop() || x.target} · {x.status}</small></button></li>)}</ul>
      {i && <article><div className="head"><h2>{i.question}</h2>{i.status === 'running' ? <button className="danger" onClick={() => slip.call('stopInvestigation', i.id)}>Stop</button> : <><button onClick={() => a.act(slip.call('exportInvestigation', i.id)).then((p) => p && setDone(`Saved to ${p}`))}>Export</button><button disabled={!engines.craft.installed} onClick={() => onRebuild(i)}>Rebuild from this</button></>}</div>{done && <p className="status">{done}</p>}
        <p className="mono">{i.target}{i.targetHash ? `\nSHA-256 ${i.targetHash}` : ''}</p><Problem text={i.error ?? ''} />{i.status === 'running' && <p className="status" role="status">REA is working. {i.steps.length} tools finished.</p>}{i.answer && <p className="answer">{i.answer}</p>}
        {i.findings.map((f, n) => <div key={n} className="finding"><h3>{f.title} <em className={f.confidence}>{f.confidence}</em></h3><p>{f.detail}</p>{f.evidence.map((e) => <code key={e} title={e}>{e.slice(0, 15)}</code>)}</div>)}
        {!!i.steps.length && <details><summary>Tools run ({i.steps.length})</summary><table><tbody>{i.steps.map((s, n) => <tr key={n} className={s.ok ? '' : 'bad'}><td>{s.tool}</td><td>{s.summary}</td><td>{s.ms} ms</td></tr>)}</tbody></table></details>}</article>}</div></section>;
}

const STAGES = [['study', 'Study'], ['build', 'Build'], ['check', 'Check'], ['ready', 'Ready']] as const;
function RebuildView({ engines, from, clearFrom, go }: { engines: EngineStatus; from: Investigation | null; clearFrom(): void; go(t: string): void }) {
  const [list, set] = useState<Rebuild[]>([]), [open, setOpen] = useState<string | null>(null), [target, setTarget] = useState(from?.target ?? ''), [req, setReq] = useState(from ? `Recreate this: ${from.question}` : ''), [rounds, setRounds] = useState(3), [note, setNote] = useState(''), a = useAction();
  useEffect(() => { void slip.call('rebuilds').then((l) => { set(l); setOpen((o) => o ?? l[0]?.id ?? null); }); }, []); useEvent('rebuild', (r) => set((l) => (l.some((x) => x.id === r.id) ? l.map((x) => (x.id === r.id ? r : x)) : [r, ...l]))); const r = list.find((x) => x.id === open); const ctl = (k: Parameters<import('../shared/api').Api['controlRebuild']>[1]) => a.act(slip.call('controlRebuild', r!.id, k));
  const check = r?.check as { passed?: boolean; similarity?: number | null; note?: string; round?: number } | undefined, at = r ? STAGES.findIndex(([k]) => k === r.stage) : -1;
  if (!engines.craft.installed) return <section><h1>Rebuild</h1><NeedEngine which="Craft Anything" go={go} /></section>;
  return <section><h1>Rebuild</h1>
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void a.act(slip.call('startRebuild', { target: target.trim() || '-', request: req, rounds, investigationId: from?.id })).then((x) => { if (x) { setOpen(x.id); clearFrom(); } }); }}>{from && <p className="note">Uses the REA findings from “{from.question}”. <button type="button" className="link" onClick={clearFrom}>Remove</button></p>}<Target value={target} set={setTarget} placeholder="A web address, an app or a file. Leave empty to start fresh." /><label className="field">What should be made?<textarea rows={2} value={req} onChange={(e) => setReq(e.target.value)} placeholder="Recreate the file import screen" /></label><label className="field narrow">Rounds of checking and fixing<input type="number" min={0} max={10} value={rounds} onChange={(e) => setRounds(+e.target.value)} /></label><div className="row"><button className="primary" disabled={!req.trim() || a.busy}>Start</button><small>{engines.craft.builder}</small></div><Problem text={a.error} /></form>
    <div className="split"><ul className="list">{list.map((x) => <li key={x.id}><button aria-current={open === x.id} onClick={() => setOpen(x.id)}><b>{x.request.split('\n')[0]}</b><small>{x.status}</small></button></li>)}</ul>
      {r && <article><div className="head"><h2>{r.request.split('\n')[0]}</h2></div><ol className="stages">{STAGES.map(([k, l], n) => <li key={k} className={n < at || r.stage === 'ready' ? 'past' : n === at ? 'now' : ''}>{l}</li>)}</ol><p className="status" role="status">{r.note?.startsWith(r.status) ? r.note : `${r.status}${r.note ? `. ${r.note}` : ''}`}</p><Problem text={r.error ?? ''} />
        <div className="row">{r.running ? <><button onClick={() => ctl('pause')}>Pause</button><button className="danger" onClick={() => ctl('stop')}>Stop</button></> : r.folder && r.stage !== 'ready' && <button className="primary" onClick={() => ctl('resume')}>Resume</button>}{r.folder && <><button onClick={() => ctl('recheck')}>Recheck</button>{check && <button onClick={() => ctl('refineMissing')}>Fix what is missing</button>}{check && <button onClick={() => ctl('preview')}>Preview</button>}{check && <button onClick={() => ctl('inspect')}>Inspect with REA</button>}<button onClick={() => ctl('openProject')}>Open project</button><button onClick={() => ctl('openOutput')}>Open output folder</button></>}</div>
        {r.waiting.map((w) => <div key={w.id} className="finding"><h3>{w.kind === 'approval' ? 'Craft Anything asks for approval' : 'Craft Anything has a question'}</h3><p>{w.text}</p><div className="row">{w.kind === 'approval' ? <><button onClick={() => a.act(slip.call('answerRebuild', r.id, w.id, { allow: false }))}>Don’t allow</button><button className="primary" onClick={() => a.act(slip.call('answerRebuild', r.id, w.id, { allow: true }))}>Allow once</button></> : w.choices.map((c) => <button key={c} onClick={() => a.act(slip.call('answerRebuild', r.id, w.id, { choice: c }))}>{c}</button>)}</div></div>)}
        {check && <div className="finding"><h3>Last check <em className={check.passed ? 'observed' : 'unknown'}>{check.passed ? 'works' : 'failed'}</em></h3><p>{check.similarity != null ? `${Math.round(check.similarity)}% alike. ` : ''}{check.note}</p></div>}
        {r.folder && <form className="compose" onSubmit={(e) => { e.preventDefault(); if (note.trim()) { void a.act(slip.call('refineRebuild', r.id, note)); setNote(''); } }}><input aria-label="Refine" value={note} onChange={(e) => setNote(e.target.value)} placeholder={r.running ? 'Tell the builder something now' : 'Refine: what should change?'} /><button>{r.running ? 'Send' : 'Refine'}</button></form>}
        {!!r.activity.length && <pre className="feed">{r.activity.slice(-60).join('\n')}</pre>}</article>}</div></section>;
}
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="fieldset"><label className="field">{label}{children}</label>{hint && <small>{hint}</small>}</div>;
