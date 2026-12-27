// Encodes one raw BGRA frame as JPEG with Electron's own encoder (the same one the app uses). Usage: electron jpeg.cjs <in.bgra> <width> <height> <out.jpg>
const { app, nativeImage } = require('electron'); const fs = require('fs');
app.whenReady().then(() => { const [inp, w, h, out] = process.argv.slice(-4); fs.writeFileSync(out, nativeImage.createFromBitmap(fs.readFileSync(inp), { width: +w, height: +h }).toJPEG(85)); app.exit(0); });
