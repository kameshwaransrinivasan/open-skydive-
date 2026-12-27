import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Synthetic speech for the Live evaluation: Windows' own speech synthesiser (System.Speech) speaking a test sentence,
 * returned as 16 kHz mono 16-bit PCM — the Live API's input format. Never the microphone, never a person's voice.
 * The temporary file is deleted at once. Returns null when no synthesiser is available.
 */
export function speak(text: string): Promise<Buffer | null> {
  const dir = mkdtempSync(join(tmpdir(), 'spidy-say-')), wav = join(dir, 'say.wav'), safe = text.replace(/[^\p{L}\p{N} .,?!'-]/gu, ' ');
  const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono'); $s.SetOutputToWaveFile('${wav.replace(/'/g, "''")}', $f); $s.Speak('${safe.replace(/'/g, "''")}'); $s.Dispose()`;
  return new Promise((ok) => execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 20_000, windowsHide: true }, (e) => {
    try { if (e) return ok(null); const b = readFileSync(wav); let at = 12; // walk the RIFF chunks to the PCM data
      while (at + 8 <= b.length) { const id = b.toString('ascii', at, at + 4), n = b.readUInt32LE(at + 4); if (id === 'data') return ok(b.subarray(at + 8, at + 8 + n)); at += 8 + n + (n % 2); } ok(null);
    } catch { ok(null); } finally { rmSync(dir, { recursive: true, force: true }); }
  }));
}
