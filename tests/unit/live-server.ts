import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

/** A minimal WebSocket server (RFC 6455) for testing the Live client code against scripted JSON messages. It is not a model. */
function frame(op: number, data: Buffer) { const n = data.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.from([0x80 | op, 126, n >> 8, n & 255]); return Buffer.concat([h, data]); }
export async function liveServer(onMsg: (m: any, send: (o: unknown) => void, close: (code: number, why: string) => void, conn: number) => void) {
  const info = { urls: [] as string[], keys: [] as (string | undefined)[] }; let conns = 0; const socks: Socket[] = [];
  const s = createServer(); s.on('upgrade', (q, sock: Socket) => {
    socks.push(sock); info.urls.push(q.url!); info.keys.push(q.headers['x-goog-api-key'] as string); const conn = ++conns;
    const accept = createHash('sha1').update(`${q.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const send = (o: unknown) => sock.write(frame(1, Buffer.from(JSON.stringify(o)))), close = (code: number, why: string) => { const b = Buffer.alloc(2); b.writeUInt16BE(code); sock.write(frame(8, Buffer.concat([b, Buffer.from(why)]))); sock.end(); };
    let buf = Buffer.alloc(0);
    sock.on('data', (d: Buffer) => { buf = Buffer.concat([buf, d]);
      for (;;) { if (buf.length < 2) return; const op = buf[0] & 15; let n = buf[1] & 127, at = 2; if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
        if (buf.length < at + 4 + n) return; const mask = buf.subarray(at, at + 4), p = Buffer.from(buf.subarray(at + 4, at + 4 + n)); for (let i = 0; i < n; i++) p[i] ^= mask[i % 4]; buf = buf.subarray(at + 4 + n);
        if (op === 8) { sock.end(); return; } if (op === 1) onMsg(JSON.parse(p.toString()), send, close, conn); } });
    sock.on('error', () => {});
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); const stop = () => { for (const k of socks) k.destroy(); s.close(); };
  return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1beta`, info, stop };
}

