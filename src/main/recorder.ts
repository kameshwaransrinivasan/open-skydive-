/**
 * Screen recordings (round 11, GB-36). Skydive ships screen recordings: H.264 into a recordings folder, optionally with
 * the microphone (REA strings at offsets 11138832 to 11139104). SPIDY's own version:
 * - starts only on the person's own words ("record the screen", "start recording") and only with screen consent;
 * - records the display under the pointer, at up to 15 frames a second, as WebM (VP8/VP9, the encoder Chromium has);
 * - never records the microphone (the speech engine owns it, and the owner's rule is no audio tools);
 * - leaves out SPIDY's panel, which is excluded from capture (`setContentProtection`);
 * - writes chunks to disk every 2 seconds, so a crash keeps what was recorded so far, and stops by itself after 30 minutes.
 * The recording runs in the hidden capture window (`src/ui/capture.ts`) on its own stream, apart from the agent's.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setWebmDuration } from './webm-duration';

export const MAX_RECORDING_MS = 30 * 60_000;
export const DRAIN_MS = 2_000;

/** What the person's words ask for: start or stop a recording, or nothing (then they are a normal task). */
export function recordingIntent(text: string): 'start' | 'stop' | null {
  const s = text.toLowerCase().replace(/[.!?,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:please )?(?:stop|end|finish|pause) (?:the |screen |my )?(?:screen )?recording(?: now)?(?: please)?$|^stop recording the screen$|^recording(?:a)? (?:stop|niruthu|nirutthu)$/.test(s)) return 'stop';
  if (/^(?:please )?(?:start |begin )?(?:a )?(?:screen )?record(?:ing)? (?:the |my )?(?:screen|desktop|display)(?: now)?(?: please)?$|^(?:please )?start (?:a |the )?(?:screen )?recording(?: now)?(?: please)?$|^screen record(?:ing)?(?: start| pannu)?$/.test(s)) return 'start';
  return null;
}

/** "SPIDY recording 2026-12-31 14-05-03.webm" (local time; no characters Windows refuses in file names). */
export function recordingName(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `SPIDY recording ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}.webm`;
}

/** The capture window's recording calls (LiveDesktop implements them). */
export interface RecordingSource {
  recStart(): Promise<{ width: number; height: number; mime: string }>;
  /** Encoded bytes since the last call, base64 (empty when none). */
  recDrain(): Promise<string>;
  /** Stops the recorder and returns the last bytes, base64. */
  recStop(): Promise<string>;
}

export class ScreenRecorder {
  private file: string | null = null; private timer: NodeJS.Timeout | null = null; private cap: NodeJS.Timeout | null = null;
  private started = 0; private bytes = 0; private busy: Promise<unknown> = Promise.resolve();
  constructor(private src: RecordingSource, private folder: () => string, private onAuto: (file: string, why: string) => void = () => {}) {}
  get active() { return this.file !== null; }
  /** Starts a recording; returns its file. Throws when one is already running or capture cannot start. */
  async start(now = new Date()): Promise<string> {
    if (this.file) throw new Error('A screen recording is already running. Say "stop recording" to end it.');
    const dir = this.folder(); mkdirSync(dir, { recursive: true });
    const info = await this.src.recStart(); if (!/webm/.test(info.mime)) throw new Error(`Screen recording is not available here (${info.mime || 'no encoder'}).`);
    this.file = join(dir, recordingName(now)); this.started = Date.now(); this.bytes = 0;
    this.timer = setInterval(() => { this.busy = this.busy.then(() => this.drain(), () => this.drain()).catch(() => {}); }, DRAIN_MS);
    this.cap = setTimeout(() => { void this.stop().then((f) => f && this.onAuto(f, 'it reached 30 minutes')); }, MAX_RECORDING_MS);
    return this.file;
  }
  private async drain() { if (!this.file) return; const b64 = await this.src.recDrain(); this.write(b64); }
  private write(b64: string) { if (!this.file || !b64) return; const buf = Buffer.from(b64, 'base64'); appendFileSync(this.file, buf); this.bytes += buf.length; }
  /** Stops and finishes the file; returns it (null when nothing was recording). */
  async stop(): Promise<string | null> {
    const file = this.file; if (!file) return null;
    if (this.timer) clearInterval(this.timer); if (this.cap) clearTimeout(this.cap); this.timer = this.cap = null;
    await this.busy.catch(() => {});
    const ms = Date.now() - this.started;
    try { this.write(await this.src.recStop()); } finally { this.file = null; }
    // GB-40: MediaRecorder leaves the length out of the file; write it in, so players show it and can seek.
    await setWebmDuration(file, ms).catch(() => false);
    return file;
  }
  /** How long and how big the current recording is, for the person. */
  status() { return { file: this.file, ms: this.file ? Date.now() - this.started : 0, bytes: this.bytes }; }
}
