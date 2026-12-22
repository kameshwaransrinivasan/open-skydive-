import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { isStop } from '../../src/main/agent/decide';
import { Helper } from '../../src/main/helper';
import { Voice } from '../../src/main/voice';

// Real speech recognition of synthesised speech, streamed at the speed a microphone delivers it. The microphone itself is not used.
const h = new Helper(resolve('resources/bin/slipstream-helper.exe')), dir = mkdtempSync(join(tmpdir(), 'slip-voice-'));
const speak = (text: string) => { const f = join(dir, `${text.replace(/\W/g, '')}.wav`); execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoiceByHints('Female', 'Adult', 0, [Globalization.CultureInfo]'en-US'); $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono'); $s.SetOutputToWaveFile('${f}', $f); $s.Speak('${text}'); $s.Dispose()`]); return readFileSync(f).subarray(44); };
const play = async (v: Voice, pcm: Buffer) => { const all = Buffer.concat([Buffer.alloc(16000), pcm, Buffer.alloc(16000 * 3)]), t0 = Date.now(); for (let i = 0, n = 0; i < all.length; i += 1600, n++) { v.push(all.subarray(i, i + 1600)); const d = t0 + n * 50 - Date.now(); if (d > 0) await new Promise((r) => setTimeout(r, d)); } return t0; };
beforeAll(() => h.start(), 15_000); afterAll(() => h.stop());

test('hears a sentence, with partial words before the end', async () => {
  const pcm = speak('open the calculator'), v = new Voice(h), partial: string[] = [], final: string[] = []; let spoke = 0; v.on('partial', (t) => t && partial.push(t)); v.on('final', (t) => final.push(t)); v.on('speaking', () => (spoke = Date.now()));
  await v.start({ engine: 'windows', language: 'en-US' }); const t0 = await play(v, pcm); await vi.waitFor(() => expect(final.join(' ')).toMatch(/calculator/i), { timeout: 8000 }); await v.stop(); console.log({ partial, final, speechNoticedAfterMs: spoke - t0 - 500 }); expect(partial.length).toBeGreaterThan(0); expect(spoke).toBeGreaterThan(0);
}, 40_000);
test('hears stop as a stop command', async () => { const pcm = speak('stop'), v = new Voice(h); let at = 0, t0 = 0; const hear = (t: string) => { if (isStop(t) && !at) at = Date.now(); }; v.on('partial', hear); v.on('final', hear); await v.start({ engine: 'windows', language: 'en-US' }); t0 = Date.now(); await play(v, pcm); await vi.waitFor(() => expect(at).toBeGreaterThan(0), { timeout: 6000 }); await v.stop(); console.log(`"stop" recognised ${at - t0 - 500} ms after it began`); }, 40_000);
test('a provider gets one clean WAV per phrase', async () => { const pcm = speak('open the calculator'), v = new Voice(h), wavs: Uint8Array[] = [], final: string[] = []; v.on('final', (t) => final.push(t)); await v.start({ engine: 'provider', language: 'en-US', transcribe: async (w) => { wavs.push(w); return 'open the calculator'; } }); await play(v, pcm); await vi.waitFor(() => expect(final).toEqual(['open the calculator'])); await v.stop(); expect(wavs).toHaveLength(1); expect(Buffer.from(wavs[0]).subarray(8, 12).toString()).toBe('WAVE'); }, 40_000);
