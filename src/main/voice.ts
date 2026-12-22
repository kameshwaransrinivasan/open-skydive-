import { EventEmitter } from 'node:events';
import type { Helper } from './helper';

const RATE = 16_000;
export function wav(pcm: Buffer): Buffer { const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]); }
export function rms(pcm: Buffer): number { let s = 0; const n = pcm.length >> 1; for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 2) / 32768; s += v * v; } return n ? Math.sqrt(s / n) : 0; }

/** Voice activity: adapts to room noise, keeps a little audio from before speech began, ends after a pause. */
export class Vad {
  private floor = 0.004; private pre: Buffer[] = []; private seg: Buffer[] = []; private quiet = 0; private loud = 0; speaking = false;
  constructor(private endMs = 750, private maxMs = 25_000) {}
  push(pcm: Buffer): { started?: boolean; segment?: Buffer } {
    const ms = (pcm.length / 2 / RATE) * 1000, level = rms(pcm), on = level > Math.max(0.01, this.floor * 3.2);
    if (!this.speaking) {
      if (!on) { this.floor = this.floor * 0.95 + level * 0.05; this.loud = 0; } else this.loud += ms;
      this.pre.push(pcm); while (this.pre.length > Math.ceil(400 / ms)) this.pre.shift();
      if (this.loud >= 90) { this.speaking = true; this.seg = this.pre; this.pre = []; this.quiet = 0; return { started: true }; } return {};
    }
    this.seg.push(pcm); this.quiet = on ? 0 : this.quiet + ms;
    if (this.quiet >= this.endMs || this.seg.length * ms >= this.maxMs) { const segment = Buffer.concat(this.seg); this.reset(); return { segment }; } return {};
  }
  flush(): Buffer | null { const s = this.speaking ? Buffer.concat(this.seg) : null; this.reset(); return s; }
  private reset() { this.speaking = false; this.seg = []; this.pre = []; this.quiet = 0; this.loud = 0; }
}

export interface VoiceOptions { engine: 'windows' | 'provider'; language: string; transcribe?: (wav: Uint8Array) => Promise<string> }
/** Emits: speaking, partial(text), final(text), level(0..1), error(message). */
export class Voice extends EventEmitter {
  active = false; private vad = new Vad(); private opt: VoiceOptions | null = null; private queue: Promise<unknown> = Promise.resolve();
  constructor(private helper: Helper) {
    super();
    helper.on('speech', (e: { text: string; final: boolean; confidence: number }) => { if (!this.active) return; if (!e.final) this.emit('partial', e.text); else if (e.confidence >= 0.35) this.emit('final', e.text); else this.emit('partial', ''); });
  }
  async start(o: VoiceOptions) { this.opt = o; this.vad = new Vad(); if (o.engine === 'windows') await this.helper.call('speech.start', { culture: o.language }); this.active = true; }
  push(pcm: Buffer) {
    if (!this.active || !this.opt) return; this.emit('level', Math.min(1, rms(pcm) * 9)); const v = this.vad.push(pcm); if (v.started) this.emit('speaking');
    if (this.opt.engine === 'windows') this.helper.notify('speech.push', { pcm: pcm.toString('base64') }); else if (v.segment) this.send(v.segment);
  }
  private send(pcm: Buffer) { const t = this.opt?.transcribe; if (!t || pcm.length < RATE * 0.5) return; this.emit('partial', '…'); this.queue = this.queue.then(() => t(wav(pcm))).then((text) => { if (text) this.emit('final', text); else this.emit('partial', ''); }, (e) => { this.emit('partial', ''); this.emit('error', (e as Error).message); }); }
  async stop() { if (!this.active) return; const seg = this.vad.flush(); if (this.opt?.engine === 'provider' && seg) this.send(seg); else if (this.opt?.engine === 'windows') await this.helper.call('speech.stop').catch(() => {}); this.active = false; this.emit('level', 0); }
}
