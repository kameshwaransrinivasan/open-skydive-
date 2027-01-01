// Hidden window: holds the live screen stream. The microphone belongs to the SPIDY speech engine. Nothing here is written to disk, except a screen recording the person asked for (main writes it).
declare const cap: { on(n: string, cb: (id: string, p: any) => void): void; reply(id: string, r: unknown): void; lost(w: string): void };
export function startCapture() {
  let stream: MediaStream | null = null; const video = document.createElement('video'); video.muted = true;
  const canvas = document.createElement('canvas'), small = document.createElement('canvas'); small.width = 96; small.height = 54; const sctx = small.getContext('2d', { willReadFrequently: true })!;
  const handle = (name: string, f: (p: any) => unknown) => cap.on(name, async (id, p) => { try { cap.reply(id, { ok: true, value: await f(p) }); } catch (e) { cap.reply(id, { ok: false, error: (e as Error).message }); } });
  const stop = () => { stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); stream = null; video.srcObject = null; };
  // area: [u, v, w, h] as fractions of the frame, for a close look at one region (a canvas): 96×54 cells over it.
  const signature = (area?: number[]) => { if (area && area.length === 4 && area[2] > 0 && area[3] > 0) sctx.drawImage(video, area[0] * video.videoWidth, area[1] * video.videoHeight, area[2] * video.videoWidth, area[3] * video.videoHeight, 0, 0, 96, 54); else sctx.drawImage(video, 0, 0, 96, 54); const d = sctx.getImageData(0, 0, 96, 54).data, out: number[] = []; for (let i = 0; i < d.length; i += 4) out.push(Math.round(d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11)); return out; };
  const live = () => { if (!stream || !video.videoWidth) throw new Error('The screen stream is not running.'); };
  handle('start', async ({ sourceId }) => {
    stop(); stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxWidth: 3840, maxHeight: 2160, minFrameRate: 1, maxFrameRate: 15 } } as unknown as MediaTrackConstraints });
    stream.getVideoTracks()[0].onended = () => { stop(); cap.lost('screen'); }; video.srcObject = stream; await video.play(); for (let i = 0; !video.videoWidth && i < 50; i++) await new Promise((r) => setTimeout(r, 40)); live(); return { width: video.videoWidth, height: video.videoHeight };
  });
  handle('stop', stop);
  handle('peek', (p?: { area?: number[] }) => { live(); return { signature: signature(p?.area) }; });
  handle('grab', async ({ image, maxEdge, mask, marks = [] }: { image: boolean; maxEdge: number; mask: number[][]; marks?: { n: number; r: number[] }[] }) => {
    live(); const vw = video.videoWidth, vh = video.videoHeight, k = Math.min(1, maxEdge / Math.max(vw, vh)), width = Math.round(vw * k), height = Math.round(vh * k), sig = signature(), at = Date.now(); if (!image) return { jpeg: null, width, height, at, signature: sig };
    canvas.width = width; canvas.height = height; const c = canvas.getContext('2d')!; c.imageSmoothingQuality = 'high'; c.drawImage(video, 0, 0, width, height);
    if (marks.length) drawMarks(c, marks, width, height); // only on this picture for the model: never on screen, never on disk
    c.fillStyle = '#000'; for (const [x, y, w, h] of mask) c.fillRect(x * width - 2, y * height - 2, w * width + 4, h * height + 4); // password fields never leave this window
    const blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('No picture'))), 'image/jpeg', 0.82)); const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
    return { jpeg: btoa(s), width, height, at, signature: sig };
  });
  // Round 11: screen recording, only when the person asked for it (src/main/recorder.ts). Its own stream, never the agent's;
  // no audio. Encoded chunks wait here until the main process drains them to the file every 2 seconds.
  let rec: MediaRecorder | null = null, recStream: MediaStream | null = null, chunks: Blob[] = [];
  // Deep Audit #8: what is encoded is a canvas, not the raw stream. Every frame is drawn there and the password mask
  // painted over it; recMask null (or not received yet) paints the whole frame black.
  const recVideo = document.createElement('video'); recVideo.muted = true; const recCanvas = document.createElement('canvas');
  let recMask: number[][] | null = null, recTimer: number | null = null;
  handle('recMask', ({ mask }: { mask: number[][] | null }) => { recMask = mask; return true; });
  const recDraw = () => {
    const c = recCanvas.getContext('2d')!, w = recCanvas.width, h = recCanvas.height; c.fillStyle = '#000';
    if (!recMask || !recVideo.videoWidth) { c.fillRect(0, 0, w, h); return; }
    c.drawImage(recVideo, 0, 0, w, h);
    for (const [x, y, mw, mh] of recMask) c.fillRect(x * w - 2, y * h - 2, mw * w + 4, mh * h + 4);
  };
  const b64 = async (parts: Blob[]) => { const b = new Uint8Array(await new Blob(parts).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
  const recEnd = () => { if (recTimer !== null) clearInterval(recTimer); recTimer = null; recVideo.srcObject = null; recStream?.getTracks().forEach((t) => t.stop()); recStream = null; rec = null; recMask = null; };
  handle('recStart', async ({ sourceId }: { sourceId: string }) => {
    if (rec) throw new Error('A recording is already running.');
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    if (!mime) return { width: 0, height: 0, mime: '' };
    recStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxWidth: 3840, maxHeight: 2160, minFrameRate: 5, maxFrameRate: 15 } } as unknown as MediaTrackConstraints });
    recVideo.srcObject = recStream; await recVideo.play(); for (let i = 0; !recVideo.videoWidth && i < 50; i++) await new Promise((r) => setTimeout(r, 40));
    recCanvas.width = recVideo.videoWidth || 1920; recCanvas.height = recVideo.videoHeight || 1080; recDraw(); recTimer = window.setInterval(recDraw, 1000 / 15);
    const masked = recCanvas.captureStream(15);
    chunks = []; rec = new MediaRecorder(masked, { mimeType: mime, videoBitsPerSecond: 4_000_000 }); rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); }; rec.start(1000);
    const s = recStream.getVideoTracks()[0].getSettings(); return { width: s.width ?? 0, height: s.height ?? 0, mime };
  });
  handle('recDrain', async () => { const parts = chunks; chunks = []; return parts.length ? b64(parts) : ''; });
  handle('recStop', async () => {
    if (!rec) return '';
    const r = rec; await new Promise<void>((ok) => { r.onstop = () => ok(); r.stop(); }); recEnd(); const parts = chunks; chunks = []; return parts.length ? b64(parts) : '';
  });
  cap.reply('ready', { ok: true });
}

/**
 * Set-of-marks: a thin outline with a dark halo round each marked control and a filled yellow tag holding its number,
 * at the outline's top-left. Tags are nudged so they never cover one another. Rects are normalised to the picture.
 */
function drawMarks(c: CanvasRenderingContext2D, marks: { n: number; r: number[] }[], width: number, height: number) {
  const fs = Math.max(11, Math.round(Math.max(width, height) / 90)), padX = Math.round(fs * 0.3), th = fs + 4, placed: number[][] = [];
  const hits = (a: number[]) => placed.some((b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]);
  c.save(); c.font = `bold ${fs}px "Segoe UI", Arial, sans-serif`; c.textBaseline = 'middle'; c.lineJoin = 'round';
  for (const { r: [u, v, w, h] } of marks) {
    const x = Math.round(u * width) + 0.5, y = Math.round(v * height) + 0.5, rw = Math.max(1, Math.round(w * width)), rh = Math.max(1, Math.round(h * height));
    c.strokeStyle = 'rgba(0,0,0,0.85)'; c.lineWidth = 3; c.strokeRect(x, y, rw, rh); c.strokeStyle = '#ffd400'; c.lineWidth = 1.25; c.strokeRect(x, y, rw, rh);
  }
  for (const { n, r: [u, v, , h] } of marks) {
    const label = String(n), tw = Math.ceil(c.measureText(label).width) + padX * 2, x0 = Math.round(u * width), y0 = Math.round(v * height), bottom = Math.round((v + h) * height);
    const clamp = (x: number, y: number) => [Math.min(Math.max(0, x), width - tw), Math.min(Math.max(0, y), height - th), tw, th];
    // Inside the top-left corner, then above it, left of it, below it, then step right and down until free.
    const tries = [clamp(x0, y0), clamp(x0, y0 - th), clamp(x0 - tw, y0), clamp(x0, bottom)];
    for (let i = 1; i <= 8; i++) tries.push(clamp(x0 + i * tw, y0), clamp(x0, y0 + i * th));
    const t = tries.find((a) => !hits(a)) ?? tries[0]; placed.push(t);
    c.fillStyle = 'rgba(0,0,0,0.9)'; c.fillRect(t[0] - 1, t[1] - 1, t[2] + 2, t[3] + 2); c.fillStyle = '#ffd400'; c.fillRect(t[0], t[1], t[2], t[3]);
    c.fillStyle = '#000'; c.fillText(label, t[0] + padX, t[1] + th / 2 + 1);
  }
  c.restore();
}
