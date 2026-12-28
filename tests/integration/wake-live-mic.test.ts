import { resolve } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { DEFAULT_STT_ROOT, SpidyStt, type SttEvent, type SttHealth } from '../../src/main/spidy/voice';

/**
 * LIVE microphone check that needs no speaker: SPIDY_LIVE_MIC=1 npx vitest run tests/integration/wake-live-mic.test.ts
 * Opens the real WASAPI microphone in wake mode for SPIDY_LIVE_MIC_S seconds (default 60) of room sound and checks that the
 * device opens, level events flow, health reports, no 50 ms block is dropped, and measures RSS and CPU while the VAD idles.
 * Nothing is recorded or written; transcripts of any speech in the room are NOT printed (only counted).
 * Take the mic.lock and heavy.lock first (team rule). Speech tests need the owner: see docs/VOICE_TEST_REPORT.md.
 */
const run = process.env.SPIDY_LIVE_MIC === '1';
const secs = Number(process.env.SPIDY_LIVE_MIC_S ?? 60);
const stt = new SpidyStt({ root: process.env.SPIDY_STT_ROOT ?? DEFAULT_STT_ROOT, sidecars: resolve('sidecars') });
afterAll(async () => { await stt.stop().catch(() => {}); await stt.close(); });

test.runIf(run)(`live microphone, wake mode, ${secs} s of room sound: opens, levels flow, no drops, RSS/CPU while idle`, async () => {
  await stt.load();
  let levels = 0, speaking = 0, finals = 0, maxLevel = 0; const listening: SttEvent[] = [];
  const f = (e: SttEvent) => { if (e.type === 'level') { levels++; maxLevel = Math.max(maxLevel, e.value); } else if (e.type === 'speaking') speaking++; else if (e.type === 'final') finals++; else if (e.type === 'listening') listening.push(e); };
  stt.on('event', f);
  const t0 = Date.now(); await stt.start({ device: process.env.SPIDY_LIVE_MIC_DEVICE ?? 'Realtek', mode: 'wake' }); const openMs = Date.now() - t0;
  const samples: (SttHealth & { at: number })[] = [];
  const end = Date.now() + secs * 1000;
  while (Date.now() < end) { await new Promise((r) => setTimeout(r, 5000)); const h = await stt.health(); if (h) samples.push({ ...h, at: Date.now() - t0 }); }
  await stt.stop(); stt.off('event', f);
  const a = samples[0], b = samples.at(-1)!, cpu = (b.cpuS! - a.cpuS!) / ((b.at - a.at) / 1000);
  const out = { device: listening[0] && 'device' in listening[0] ? listening[0].device : null, openMs, seconds: secs, levelEvents: levels, levelPerS: +(levels / secs).toFixed(1), maxLevel,
    utterancesSeen: speaking, finals, droppedBlocks: b.droppedBlocks, queueDepthMax: Math.max(...samples.map((s) => s.queueDepth)), rssMb: [Math.min(...samples.map((s) => s.rssMb)), Math.max(...samples.map((s) => s.rssMb))],
    cpuCoresBusy: +cpu.toFixed(3), listen: b.listen, listeningMs: b.listeningMs, lastError: b.lastError };
  console.log('live mic', JSON.stringify(out));
  expect(listening.length).toBe(1); expect(b.listening).toBe(true); expect(b.listen).toBe('wake');
  expect(levels).toBeGreaterThan(secs * 5); // about 10 level events a second
  expect(b.droppedBlocks).toBe(0);
}, 600_000);
