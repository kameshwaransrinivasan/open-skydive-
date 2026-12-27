import { useEffect, useState } from 'react';
import type { EngineStatus, Investigation, PanelState, Rebuild, Session, Settings } from '../shared/types';
import { slip, useBoot, useEvent } from './bridge';
import { SettingsView } from './settings';
import { Problem, useAction } from './common';

// The Skydive-style product has one place to work. REA and Craft Anything are tools the agent uses inside Work, not pages of their own.
const TABS = [['work', 'Work'], ['sessions', 'Sessions'], ['settings', 'Settings']] as const;
const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function Workspace() {
  const [boot] = useBoot(), [tab, setTab] = useState(''), [settings, setSettings] = useState<Settings | null>(null), [panel, setPanel] = useState<PanelState | null>(null), [engines, setEngines] = useState<EngineStatus | null>(null);
  useEffect(() => { if (boot) { setSettings(boot.settings); setPanel(boot.panel); setEngines(boot.engines); setTab(boot.tab); } }, [boot]); useEvent('settings', setSettings); useEvent('panel', (p) => setPanel({ ...p })); useEvent('engines', setEngines); useEvent('tab', setTab);
  if (!boot || !settings || !panel || !engines) return null; const [first, sub] = tab.split(':'), name = TABS.some(([id]) => id === first) ? first : 'work';
  return <div className="app" data-theme={settings.theme}>
    <nav><header className="brand">SPIDY COMPUTER</header>{TABS.map(([id, label]) => <button key={id} aria-current={name === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>)}
      <footer>{panel.captureActive && <span className="live">Screen is being read</span>}{panel.listening && <span className="live">Microphone is on</span>}<small>{boot.version}</small></footer></nav>
    <main className="page"><div className="titlebar" />
      {name === 'work' && <Work panel={panel} settings={settings} go={setTab} />}
      {name === 'sessions' && <Sessions />}
      {name === 'settings' && <SettingsView settings={settings} engines={engines} start={sub} />}
    </main></div>;
}

function Events({ s }: { s: Session }) { return <ol className="log">{s.events.map((e, i) => <li key={i} className={`${e.kind} ${e.ok === false ? 'bad' : ''}`}><time>{new Date(e.at).toLocaleTimeString()}</time><span>{e.text}{e.pictures ? <small className="dim"> · {e.pictures} {e.pictures === 1 ? 'picture' : 'pictures'} attached</small> : null}{e.raw && <small className="raw" title="Raw Parakeet transcript, before the SPIDY normalizer"> heard: {e.raw}</small>}{e.via === 'spidy' && <small className="raw"> from SPIDY</small>}</span></li>)}</ol>; }
const Usage = ({ s }: { s: Session }) => <small className="usage">{(s.usage.input + s.usage.output).toLocaleString()} tokens{s.usage.costUsd ? `, about $${s.usage.costUsd.toFixed(3)}` : s.usage.costUsd === null ? ', cost not reported by this provider' : ''}</small>;

function Work({ panel, settings, go }: { panel: PanelState; settings: Settings; go(t: string): void }) {
  const [s, set] = useState<Session | null>(null), [text, setText] = useState(''), a = useAction(); useEvent('session', (v) => set({ ...v }));
  useEffect(() => { if (panel.sessionId) void slip.call('sessions').then((l) => set(l.find((x) => x.id === panel.sessionId) ?? null)); else set(null); }, [panel.sessionId]);
  const busy = ['observing', 'thinking', 'acting', 'confirming', 'paused'].includes(panel.run), ready = panel.ready.model && panel.ready.consent;
  return <section><h1>Work</h1>
    {!ready && <div className="setup"><p>Two things are needed before SPIDY COMPUTER can work on this computer.</p><ol><li className={panel.ready.model ? 'ok' : ''}><button className="link" onClick={() => go('settings:models')}>Connect a model</button></li><li className={panel.ready.consent ? 'ok' : ''}><button className="link" onClick={() => go('settings:privacy')}>Allow it to see and control the screen</button></li></ol></div>}
    <form className="compose" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { void a.act(slip.call('instruct', text)); setText(''); } }}><input aria-label="Task" placeholder={busy ? 'Add to or change the current task' : 'What should be done?'} value={text} onChange={(e) => setText(e.target.value)} />{busy ? <><button>Send</button><button type="button" className="danger" onClick={() => slip.call('stop')}>Stop</button></> : <button className="primary" disabled={!ready}>Start</button>}</form><Problem text={a.error || panel.error} />
    {busy && <p className="status" role="status">{panel.status}</p>}
    {s ? <><div className="head"><h2>{s.title}</h2><Usage s={s} />{!busy && <button onClick={() => slip.call('newSession')}>New task</button>}</div><EngineWork since={s.createdAt} /><Events s={s} /></> : ready && <p className="empty">Press {settings.shortcut.replace('Control', 'Ctrl')} anywhere to open the panel, or start here. Each step appears on this page as it happens.</p>}
  </section>;
}

function Sessions() {
  const [list, set] = useState<Session[] | null>(null), [open, setOpen] = useState<string | null>(null), a = useAction(); useEffect(() => { void slip.call('sessions').then(set); }, []); const s = list?.find((x) => x.id === open);
  return <section><h1>Sessions</h1><Problem text={a.error} />{list && !list.length && <p className="empty">Tasks you give SPIDY COMPUTER are kept here, on this computer only.</p>}
    <div className="split"><ul className="list">{list?.map((x) => <li key={x.id}><button aria-current={open === x.id} onClick={() => setOpen(x.id)}><b>{x.title}</b><small>{when(x.updatedAt)} · {x.state}</small></button></li>)}</ul>
      {s && <article><div className="head"><h2>{s.title}</h2><Usage s={s} /><button onClick={() => a.act(slip.call('continueSession', s.id))}>Continue</button><button className="danger" onClick={() => a.act(slip.call('deleteSession', s.id)).then((l) => { if (l) { set(l); setOpen(null); } })}>Delete</button></div><Events s={s} /></article>}</div></section>;
}

/**
 * REA and Craft Anything inside Work. When the agent runs one of them for the current task, its live state comes from the
 * engine's own events: REA's findings with evidence ids, and Craft's Study → Build → Check → Ready with its questions,
 * approvals and controls. Nothing here starts an engine by itself: the person asks for it in words, as for any task.
 */
function EngineWork({ since }: { since: number }) {
  const [inv, setInv] = useState<Investigation | null>(null), [reb, setReb] = useState<Rebuild | null>(null), [note, setNote] = useState(''), [done, setDone] = useState(''), a = useAction();
  useEffect(() => { setInv(null); setReb(null); void slip.call('investigations').then((l) => setInv(l.find((x) => x.createdAt >= since) ?? null)); void slip.call('rebuilds').then((l) => setReb(l.find((x) => x.createdAt >= since) ?? null)); }, [since]);
  useEvent('investigation', (i) => { if (i.createdAt >= since) setInv({ ...i }); }); useEvent('rebuild', (r) => { if (r.createdAt >= since) setReb({ ...r }); });
  const ctl = (k: Parameters<import('../shared/api').Api['controlRebuild']>[1]) => a.act(slip.call('controlRebuild', reb!.id, k)), check = reb?.check as { passed?: boolean; similarity?: number | null; note?: string } | undefined, at = reb ? STAGES.findIndex(([k]) => k === reb.stage) : -1;
  if (!inv && !reb) return null;
  return <div className="engine">
    {inv && <article><div className="head"><h3>REA · {inv.question}</h3>{inv.status === 'running' ? <button className="danger" onClick={() => slip.call('stopInvestigation', inv.id)}>Stop REA</button> : <button onClick={() => a.act(slip.call('exportInvestigation', inv.id)).then((p) => p && setDone(`Saved to ${p}`))}>Export report</button>}</div>{done && <p className="status">{done}</p>}
      <p className="mono">{inv.target}{inv.targetHash ? `\nSHA-256 ${inv.targetHash}` : ''}</p><Problem text={inv.error ?? ''} />{inv.status === 'running' && <p className="status" role="status">REA is working. {inv.steps.length} tools finished.</p>}{inv.answer && <p className="answer">{inv.answer}</p>}
      {inv.findings.map((f, n) => <div key={n} className="finding"><h3>{f.title} <em className={f.confidence}>{f.confidence}</em></h3><p>{f.detail}</p>{f.evidence.map((e) => <code key={e} title={e}>{e.slice(0, 15)}</code>)}</div>)}
      {!!inv.steps.length && <details><summary>Tools run ({inv.steps.length})</summary><table><tbody>{inv.steps.map((x, n) => <tr key={n} className={x.ok ? '' : 'bad'}><td>{x.tool}</td><td>{x.summary}</td><td>{x.ms} ms</td></tr>)}</tbody></table></details>}</article>}
    {reb && <article><div className="head"><h3>Craft Anything · {reb.request.split('\n')[0]}</h3></div><ol className="stages">{STAGES.map(([k, l], n) => <li key={k} className={n < at || reb.stage === 'ready' ? 'past' : n === at ? 'now' : ''}>{l}</li>)}</ol><p className="status" role="status">{reb.note?.startsWith(reb.status) ? reb.note : `${reb.status}${reb.note ? `. ${reb.note}` : ''}`}</p><Problem text={reb.error ?? a.error} />
      {reb.waiting.map((w) => <div key={w.id} className="finding"><h3>{w.kind === 'approval' ? 'Craft Anything asks for approval' : 'Craft Anything has a question'}</h3><p>{w.text}</p><div className="row">{w.kind === 'approval' ? <><button onClick={() => a.act(slip.call('answerRebuild', reb.id, w.id, { allow: false }))}>Don’t allow</button><button className="primary" onClick={() => a.act(slip.call('answerRebuild', reb.id, w.id, { allow: true }))}>Allow once</button></> : w.choices.map((c) => <button key={c} onClick={() => a.act(slip.call('answerRebuild', reb.id, w.id, { choice: c }))}>{c}</button>)}</div></div>)}
      <div className="row">{reb.running ? <><button onClick={() => ctl('pause')}>Pause</button><button className="danger" onClick={() => ctl('stop')}>Stop build</button></> : reb.folder && reb.stage !== 'ready' && <button className="primary" onClick={() => ctl('resume')}>Resume</button>}{reb.folder && <>{check && <button onClick={() => ctl('refineMissing')}>Fix what is missing</button>}{check && <button onClick={() => ctl('preview')}>Preview</button>}<button onClick={() => ctl('openProject')}>Open project</button></>}</div>
      {check && <div className="finding"><h3>Last check <em className={check.passed ? 'observed' : 'unknown'}>{check.passed ? 'works' : 'failed'}</em></h3><p>{check.similarity != null ? `${Math.round(check.similarity)}% alike. ` : ''}{check.note}</p></div>}
      {reb.folder && <form className="compose" onSubmit={(e) => { e.preventDefault(); if (note.trim()) { void a.act(slip.call('refineRebuild', reb.id, note)); setNote(''); } }}><input aria-label="Refine the build" value={note} onChange={(e) => setNote(e.target.value)} placeholder={reb.running ? 'Tell the builder something now' : 'What should change?'} /><button>{reb.running ? 'Send' : 'Refine'}</button></form>}
      {!!reb.activity.length && <details><summary>Builder activity</summary><pre className="feed">{reb.activity.slice(-60).join('\n')}</pre></details>}</article>}
  </div>;
}
const STAGES = [['study', 'Study'], ['build', 'Build'], ['check', 'Check'], ['ready', 'Ready']] as const;
