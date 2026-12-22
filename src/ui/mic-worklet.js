// 16 kHz mono float in, 50 ms blocks of 16-bit PCM out.
class Pcm extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(800); this.n = 0; }
  process(inputs) { const ch = inputs[0]?.[0]; if (ch) for (let i = 0; i < ch.length; i++) { this.buf[this.n++] = Math.max(-1, Math.min(1, ch[i])) * 32767; if (this.n === 800) { this.port.postMessage(this.buf.slice().buffer); this.n = 0; } } return true; }
}
registerProcessor('pcm', Pcm);
