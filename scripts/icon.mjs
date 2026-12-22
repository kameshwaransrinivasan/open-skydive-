// Draws the app icon: three airflow lines bending round a point. Our own mark, generated so there is no binary to trust.
import { deflateSync, crc32 } from 'node:zlib'; import { writeFileSync } from 'node:fs';
export function icon(file, n = 512) {
  const px = Buffer.alloc((n * 4 + 1) * n), S = 3, mix = (a, b, t) => a + (b - a) * t;
  const seg = (x, y, [ax, ay, bx, by]) => { const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2))); return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)); };
  const curve = (y0, amp) => Array.from({ length: 24 }, (_, i) => { const f = (t) => [0.2 + 0.6 * t, y0 - amp * Math.sin(Math.PI * t) ** 1.6]; return [...f(i / 24), ...f((i + 1) / 24)]; }); const lines = [[curve(0.44, 0.17), 0.033], [curve(0.6, 0.15), 0.033], [curve(0.74, 0.08), 0.033]];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let r = 0, g = 0, b = 0, a = 0; for (let j = 0; j < S * S; j++) { const u = (x + ((j % S) + 0.5) / S) / n, v = (y + (Math.floor(j / S) + 0.5) / S) / n, q = Math.hypot(Math.max(Math.abs(u - 0.5) - 0.24, 0), Math.max(Math.abs(v - 0.5) - 0.24, 0)); if (q > 0.22) continue; a++; const w = lines.some(([c, t]) => c.some((s) => seg(u, v, s) < t)); const t = (u + v) / 2; r += w ? 255 : mix(0x5f, 0x3b, t); g += w ? 255 : mix(0x93, 0x5a, t); b += w ? 255 : mix(0xb8, 0x92, t); } const o = y * (n * 4 + 1) + 1 + x * 4; if (a) { px[o] = r / a; px[o + 1] = g / a; px[o + 2] = b / a; px[o + 3] = (a / (S * S)) * 255; } }
  const chunk = (t, d) => { const c = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(c.length + 8); o.writeUInt32BE(d.length, 0); c.copy(o, 4); o.writeUInt32BE(crc32(c), c.length + 4); return o; }; const h = Buffer.alloc(13); h.writeUInt32BE(n, 0); h.writeUInt32BE(n, 4); h[8] = 8; h[9] = 6;
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', h), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0))]));
}
