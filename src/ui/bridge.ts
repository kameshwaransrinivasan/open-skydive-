import { useEffect, useState } from 'react';
import type { Bridge, Events } from '../shared/api';
declare global { interface Window { slip: Bridge } }
export const slip = window.slip;
export function useEvent<K extends keyof Events>(name: K, cb: (v: Events[K]) => void) { useEffect(() => slip.on(name, cb), []); }
export function useBoot() { const [b, set] = useState<Awaited<ReturnType<Bridge['call']>> extends never ? never : ReturnType<import('../shared/api').Api['boot']> | null>(null); useEffect(() => { void slip.call('boot').then(set); }, []); return [b, set] as const; }
