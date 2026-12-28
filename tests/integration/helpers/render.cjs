// Renders one HTML file to a PNG with Electron (no screen involved) and records where each [data-id] element is.
// Usage: electron render.cjs <in.html> <width> <height> <out.png> <out.json>
// An offscreen window keeps its last painted frame (capturePage never resolves offscreen and fails on hidden windows).
const { app, BrowserWindow } = require('electron'); const fs = require('fs');
// Software painting: with GPU compositing the offscreen paint event can hand back an empty 0x0 image (seen on this laptop).
app.disableHardwareAcceleration(); app.commandLine.appendSwitch('force-device-scale-factor', '1');
setTimeout(() => { console.error('render timed out'); app.exit(2); }, 30_000);
app.whenReady().then(async () => {
  const [inp, w, h, png, json] = process.argv.slice(-5);
  const win = new BrowserWindow({ show: false, width: +w, height: +h, useContentSize: true, webPreferences: { offscreen: true, backgroundThrottling: false } });
  let last = null; win.webContents.on('paint', (_e, _dirty, image) => { if (!image.isEmpty() && image.getSize().width > 0) last = image; }); win.webContents.setFrameRate(10);
  await win.loadFile(inp); await new Promise((r) => setTimeout(r, 500)); win.webContents.invalidate(); await new Promise((r) => setTimeout(r, 300));
  if (!last) { console.error('nothing painted'); app.exit(3); }
  const rects = await win.webContents.executeJavaScript(`Object.fromEntries([...document.querySelectorAll('[data-id]')].map(e => { const r = e.getBoundingClientRect(); return [e.dataset.id, { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }]; }))`);
  const img = last, sz = img.getSize();
  fs.writeFileSync(png, img.toPNG()); fs.writeFileSync(json, JSON.stringify({ rects, size: sz })); app.exit(0);
});
