import { useEffect, useState } from 'react';
import type { PanelState, Session, Settings } from '../shared/types';
import { slip, useBoot, useEvent } from './bridge';
import { SettingsView } from './settings';
import { Problem, useAction } from './common';
import { searchSessions } from '../shared/session-search';

// The Skydive-style product has one place to work: Work, Sessions and Settings.
const TABS = [['work', 'Work'], ['sessions', 'Sessions'], ['settings', 'Settings']] as const;
const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function Workspace() {
  const [boot] = useBoot(), [tab, setTab] = useState(''), [settings, setSettings] = useState<Settings | null>(null), [panel, setPanel] = useState<PanelState | null>(null);
  useEffect(() => { if (boot) { setSettings(boot.settings); setPanel(boot.panel); setTab(boot.tab); } }, [boot]); useEvent('settings', setSettings); useEvent('panel', (p) => setPanel({ ...p })); useEvent('tab', setTab);
  if (!boot || !settings || !panel) return null; const [first, sub] = tab.split(':'), name = TABS.some(([id]) => id === first) ? first : 'work';
  return <div className="app" data-theme={settings.theme}>
    <nav><header className="brand">SPIDY COMPUTER</header>{TABS.map(([id, label]) => <button key={id} aria-current={name === id ? 'page' : undefined} onClick={() => setTab(id)}>{label}</button>)}
      <footer>{panel.captureActive && <span className="live">Screen is being read</span>}{(panel.wake === 'LISTENING' && !panel.muted) && <span className="live">Wake word is listening</span>}<small>{boot.version}</small></footer></nav>
    <main className="page"><div className="titlebar" />
      {name === 'work' && <Work panel={panel} settings={settings} go={setTab} />}
      {name === 'sessions' && <Sessions />}
      {name === 'settings' && <SettingsView settings={settings} start={sub} />}
    </main></div>;
}

function Events({ s }: { s: Session }) { return <ol className="log">{s.events.map((e, i) => <li key={i} className={`${e.kind} ${e.ok === false ? 'bad' : ''}`}><time>{new Date(e.at).toLocaleTimeString()}</time><span>{e.text}{e.pictures ? <small className="dim"> · {e.pictures} {e.pictures === 1 ? 'picture' : 'pictures'} attached</small> : null}{e.raw && <small className="raw" title="Recorded by an earlier version, which had speech recognition"> heard: {e.raw}</small>}{e.via === 'spidy' && <small className="raw"> from SPIDY</small>}</span></li>)}</ol>; }
const Usage = ({ s }: { s: Session }) => <small className="usage">{(s.usage.input + s.usage.output).toLocaleString()} tokens{s.usage.costUsd ? `, about $${s.usage.costUsd.toFixed(3)}` : s.usage.costUsd === null ? ', cost not reported by this provider' : ''}</small>;

function Work({ panel, settings, go }: { panel: PanelState; settings: Settings; go(t: string): void }) {
  const [s, set] = useState<Session | null>(null), [text, setText] = useState(''), a = useAction(); useEvent('session', (v) => set({ ...v }));
  useEffect(() => { if (panel.sessionId) void slip.call('sessions').then((l) => set(l.find((x) => x.id === panel.sessionId) ?? null)); else set(null); }, [panel.sessionId]);
  const busy = ['observing', 'thinking', 'acting', 'confirming', 'paused'].includes(panel.run), ready = panel.ready.model && panel.ready.consent;
  return <section><h1>Work</h1>
    {!ready && <div className="setup"><p>Two things are needed before SPIDY COMPUTER can work on this computer.</p><ol><li className={panel.ready.model ? 'ok' : ''}><button className="link" onClick={() => go('settings:models')}>Connect a model</button></li><li className={panel.ready.consent ? 'ok' : ''}><button className="link" onClick={() => go('settings:privacy')}>Allow it to see and control the screen</button></li></ol></div>}
    <form className="compose" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { void a.act(slip.call('instruct', text)); setText(''); } }}><input aria-label="Task" placeholder={busy ? 'Add to or change the current task' : 'What should be done?'} value={text} onChange={(e) => setText(e.target.value)} />{busy ? <><button>Send</button><button type="button" className="danger" onClick={() => slip.call('stop')}>Stop</button></> : <button className="primary" disabled={!ready}>Start</button>}</form><Problem text={a.error || panel.error} />
    {busy && <p className="status" role="status">{panel.status}</p>}
    {s ? <><div className="head"><h2>{s.title}</h2><Usage s={s} />{!busy && <button onClick={() => slip.call('newSession')}>New task</button>}</div><Events s={s} /></> : ready && <p className="empty">Press {settings.shortcut.replace('Control', 'Ctrl')} anywhere to open the panel and speak, or start here. Each step appears on this page as it happens.</p>}
  </section>;
}

function Sessions() {
  const [list, set] = useState<Session[] | null>(null), [open, setOpen] = useState<string | null>(null), [q, setQ] = useState(''), a = useAction(); useEffect(() => { void slip.call('sessions').then(set); }, []); const s = list?.find((x) => x.id === open);
  const shown = list ? searchSessions(list, q) : null;
  return <section><h1>Sessions</h1><Problem text={a.error} />{list && !list.length && <p className="empty">Tasks you give SPIDY COMPUTER are kept here, on this computer only.</p>}
    {!!list?.length && <input className="search" type="search" aria-label="Search tasks" placeholder="Search: words, a date (2026-12-31, 31 dec, today) or done, failed, interrupted" value={q} onChange={(e) => setQ(e.target.value)} />}
    {!!list?.length && shown && !shown.length && <p className="empty">No task matches “{q}”.</p>}
    <div className="split"><ul className="list">{shown?.map((x) => <li key={x.id}><button aria-current={open === x.id} onClick={() => setOpen(x.id)}><b>{x.title}</b><small>{when(x.updatedAt)} · {x.state}</small></button></li>)}</ul>
      {s && <article><div className="head"><h2>{s.title}</h2><Usage s={s} /><button onClick={() => a.act(slip.call('continueSession', s.id))}>Continue</button><button className="danger" onClick={() => a.act(slip.call('deleteSession', s.id)).then((l) => { if (l) { set(l); setOpen(null); } })}>Delete</button></div><Events s={s} /></article>}</div></section>;
}

