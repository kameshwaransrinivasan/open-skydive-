import { useState, type ReactNode } from 'react';

/** Small pieces shared by the workspace pages. */
export function useAction() { const [error, setError] = useState(''), [busy, setBusy] = useState(false); const act = async <T,>(p: Promise<T>): Promise<T | undefined> => { setBusy(true); setError(''); try { return await p; } catch (e) { setError((e as Error).message); return undefined; } finally { setBusy(false); } }; return { error, busy, act, clear: () => setError('') }; }
export const Problem = ({ text }: { text: string }) => (text ? <p className="problem" role="alert">{text}</p> : null);
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <div className="fieldset"><label className="field">{label}{children}</label>{hint && <small>{hint}</small>}</div>;
