import { contextBridge, ipcRenderer } from 'electron';
const view = new URLSearchParams(location.search).get('view') ?? '';
contextBridge.exposeInMainWorld('slip', {
  view,
  call: async (name: string, ...args: unknown[]) => { const r = await ipcRenderer.invoke('api', String(name), args); if (!r.ok) throw new Error(r.error); return r.value; },
  on: (name: string, cb: (v: unknown) => void) => { const f = (_e: unknown, v: unknown) => cb(v); ipcRenderer.on(`ev:${name}`, f); return () => ipcRenderer.removeListener(`ev:${name}`, f); },
});
// Only the hidden capture window gets the raw screen and microphone channels.
if (view === 'capture') contextBridge.exposeInMainWorld('cap', {
  on: (name: string, cb: (id: string, p: unknown) => void) => ipcRenderer.on(`capture:${name}`, (_e, id, p) => cb(id, p)),
  reply: (id: string, r: unknown) => ipcRenderer.send(`capture:${id}`, r),
  pcm: (b: ArrayBuffer) => ipcRenderer.send('mic:pcm', b), lost: (what: string) => ipcRenderer.send('capture:lost', what),
});
