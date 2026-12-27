// Hidden window: holds the live screen stream. The microphone belongs to the SPIDY speech engine. Nothing here is written to disk.
declare const cap: { on(n: string, cb: (id: string, p: any) => void): void; reply(id: string, r: unknown): void; lost(w: string): void };
export function startCapture() {
  let stream: MediaStream | null = null; const video = document.createElement('video'); video.muted = true;
  const canvas = document.createElement('canvas'), small = document.createElement('canvas'); small.width = 96; small.height = 54; const sctx = small.getContext('2d', { willReadFrequently: true })!;
  const handle = (name: string, f: (p: any) => unknown) => cap.on(name, async (id, p) => { try { cap.reply(id, { ok: true, value: await f(p) }); } catch (e) { cap.reply(id, { ok: false, error: (e as Error).message }); } });
  const stop = () => { stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); stream = null; video.srcObject = null; };
  const signature = () => { sctx.drawImage(video, 0, 0, 96, 54); const d = sctx.getImageData(0, 0, 96, 54).data, out: number[] = []; for (let i = 0; i < d.length; i += 4) out.push(Math.round(d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11)); return out; };
  const live = () => { if (!stream || !video.videoWidth) throw new Error('The screen stream is not running.'); };
  handle('start', async ({ sourceId }) => {
    stop(); stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxWidth: 3840, maxHeight: 2160, minFrameRate: 1, maxFrameRate: 15 } } as unknown as MediaTrackConstraints });
    stream.getVideoTracks()[0].onended = () => { stop(); cap.lost('screen'); }; video.srcObject = stream; await video.play(); for (let i = 0; !video.videoWidth && i < 50; i++) await new Promise((r) => setTimeout(r, 40)); live(); return { width: video.videoWidth, height: video.videoHeight };
  });
  handle('stop', stop);
  handle('peek', () => { live(); return { signature: signature() }; });
  handle('grab', async ({ image, maxEdge, mask }: { image: boolean; maxEdge: number; mask: number[][] }) => {
    live(); const vw = video.videoWidth, vh = video.videoHeight, k = Math.min(1, maxEdge / Math.max(vw, vh)), width = Math.round(vw * k), height = Math.round(vh * k), sig = signature(), at = Date.now(); if (!image) return { jpeg: null, width, height, at, signature: sig };
    canvas.width = width; canvas.height = height; const c = canvas.getContext('2d')!; c.imageSmoothingQuality = 'high'; c.drawImage(video, 0, 0, width, height);
    c.fillStyle = '#000'; for (const [x, y, w, h] of mask) c.fillRect(x * width - 2, y * height - 2, w * width + 4, h * height + 4); // password fields never leave this window
    const blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('No picture'))), 'image/jpeg', 0.82)); const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
    return { jpeg: btoa(s), width, height, at, signature: sig };
  });
  cap.reply('ready', { ok: true });
}
