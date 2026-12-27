import { randomInt } from 'node:crypto';
import { LIVE_CHECKS, type LiveCheck, type LiveCheckName, type LiveEvaluation } from '../../shared/types';
import { clean, interactionsUrl, liveUrl, Session, type Msg } from './gemini-live';
import { describeTruth, gradeFrame, randomTruth, saysNumber, type FrameTruth } from './live-frame';

/**
 * Gemini Live evaluation: real sessions that find out what each Live model actually does. It is an investigation tool
 * only. SPIDY's planner keeps using generateContent with sampled screen pictures, and speech recognition stays Parakeet;
 * nothing here is wired into either. What is sent: test prompts, synthetic frames (a random shape, colour and number, never
 * the screen) and synthetic speech. Nothing is stored except the report. The key goes in a header and is scrubbed from all text.
 *
 * Every check is graded against values chosen at random for this run (numbers to add, code words, frame contents), so
 * an answer cannot be right by memory or luck. A model whose documentation says it only transcribes is graded on its
 * transcript, and its assistant checks are "not applicable", not failures.
 */
export interface LiveDeps {
  base?: string; key: string;
  /** Encodes a frame for this truth as base64 JPEG (Electron's nativeImage in the app; an Electron helper in tests). */
  frame: (t: FrameTruth) => Promise<string>;
  /** Speech for this text as 16 kHz mono 16-bit PCM (Windows speech synthesis), or null when none is available. */
  speak: (text: string) => Promise<Buffer | null>;
  timeoutMs?: number; log?: (line: string) => void;
}

const WORDS = ['lantern', 'pebble', 'walrus', 'copper', 'meadow', 'harbour', 'violin', 'cactus', 'glacier', 'saffron', 'compass', 'orchid', 'falcon', 'marble', 'thunder', 'velvet', 'canyon', 'ember', 'quartz', 'tulip'];
const word = (not: string[] = []) => { for (;;) { const w = WORDS[randomInt(WORDS.length)]; if (!not.includes(w)) return w; } };
const says = (text: string, w: string) => new RegExp(`\\b${w}\\b`, 'i').test(text);
const TA = ['பூஜ்யம்', 'ஒன்று', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து', 'ஆறு', 'ஏழு', 'எட்டு', 'ஒன்பது', 'பத்து', 'பதினொன்று', 'பன்னிரண்டு', 'பதின்மூன்று', 'பதினான்கு', 'பதினைந்து', 'பதினாறு', 'பதினேழு', 'பதினெட்டு'];
const TOOL = { name: 'lookup_code', description: 'Returns the secret code word for a colour. Always call it when asked for a code word.', parameters: { type: 'OBJECT', properties: { colour: { type: 'STRING', description: 'A colour name' } }, required: ['colour'] } };
const FRAME_Q = 'Look at the most recent picture. Reply in exactly this form: shape=<shape>; colour=<colour of the shape>; number=<the number shown>.';
const STORY = 'Tell me a long, detailed story about a lighthouse keeper, at least 400 words. Do not stop until you are finished.';
const blank = (): Record<LiveCheckName, LiveCheck> => Object.fromEntries(LIVE_CHECKS.map((k) => [k, { verdict: 'not_run', detail: '' }])) as Record<LiveCheckName, LiveCheck>;
const cut = (s: string, n = 240) => (s.length > n ? `${s.slice(0, n)}…` : s);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What one model turn produced. */
interface Turn { reply: string; heard: string; firstAt?: number; endAt?: number; chunks: number; audioChunks: number; interrupted: boolean; generationComplete: boolean; complete: boolean; toolCalls: Msg[] }
/** Reads messages until the turn completes (or a tool call arrives, or time runs out). Every message type is counted in `ev`. */
async function readTurn(s: Session, ms: number, ev: Record<string, number>, o: { stopOnTool?: boolean; stopWhen?: (t: Turn) => boolean } = {}): Promise<Turn> {
  const t: Turn = { reply: '', heard: '', chunks: 0, audioChunks: 0, interrupted: false, generationComplete: false, complete: false, toolCalls: [] }, end = Date.now() + ms;
  for (;;) {
    const left = end - Date.now(); if (left <= 0) return t;
    const m = await s.next(left); if (!m) { if (s.closed) throw new Error(`The Live API closed the session: ${s.closed}`); return t; }
    for (const k of Object.keys(m)) if (k !== 'at') ev[k] = (ev[k] ?? 0) + 1;
    if (m.toolCall) { t.toolCalls.push(...(m.toolCall.functionCalls ?? [])); if (o.stopOnTool) return t; }
    const c = m.serverContent; if (!c) continue;
    const parts = c.modelTurn?.parts ?? [], text = [...parts.map((p: Msg) => (p.thought ? '' : p.text ?? '')), c.outputTranscription?.text ?? ''].join(''), audio = parts.some((p: Msg) => p.inlineData?.mimeType?.startsWith('audio/'));
    if (c.inputTranscription?.text) t.heard += c.inputTranscription.text;
    if (text || audio) { t.firstAt ??= m.at; t.chunks++; if (audio) t.audioChunks++; t.reply += text; }
    if (c.interrupted) t.interrupted = true; if (c.generationComplete) t.generationComplete = true;
    if (o.stopWhen?.(t)) return t;
    if (c.turnComplete) { t.complete = true; t.endAt = m.at; t.reply = t.reply.trim(); return t; }
  }
}
const ask = (s: Session, text: string, extra: Msg[] = []) => s.send({ clientContent: { turns: [{ role: 'user', parts: [...extra, { text }] }], turnComplete: true } });
/** Streams PCM at real-time pace in 100 ms chunks; returns when the last chunk was sent. */
async function stream(s: Session, pcm: Buffer, end = true) { for (let i = 0; i < pcm.length && s.open; i += 3200) { s.send({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: pcm.subarray(i, i + 3200).toString('base64') } } }); await wait(100); } const at = Date.now(); if (end) s.send({ realtimeInput: { audioStreamEnd: true } }); return at; }
const silence = (ms: number) => Buffer.alloc(Math.round(ms * 32));

/** Session set-ups tried in order; the first the server accepts is used, and every refusal is kept with its reason. */
function setups(model: string) {
  const m = `models/${model.replace(/^models\//, '')}`, tx = { inputAudioTranscription: {} };
  return [
    { name: 'TEXT replies, tool, session resumption', setup: { model: m, generationConfig: { responseModalities: ['TEXT'] }, tools: [{ functionDeclarations: [TOOL] }], sessionResumption: {}, ...tx }, tools: true },
    { name: 'AUDIO replies with transcript, tool, session resumption', setup: { model: m, generationConfig: { responseModalities: ['AUDIO'] }, outputAudioTranscription: {}, tools: [{ functionDeclarations: [TOOL] }], sessionResumption: {}, ...tx }, tools: true },
    { name: 'AUDIO replies with transcript', setup: { model: m, generationConfig: { responseModalities: ['AUDIO'] }, outputAudioTranscription: {}, ...tx }, tools: false },
    { name: 'transcription only (no reply modality set)', setup: { model: m, ...tx }, tools: false },
  ];
}
async function open(url: string, key: string, setup: Msg, ms: number): Promise<{ s: Session; ms: number } | { error: string }> {
  const s = new Session(url, key), t = Date.now();
  try { await s.opened(ms); s.send({ setup }); for (;;) { const m = await s.next(ms); if (!m) throw new Error(s.closed ?? 'no reply to the session set-up'); if (m.setupComplete) return { s, ms: Date.now() - t }; } }
  catch (e) { s.close(); return { error: clean((e as Error).message, key) }; }
}

/** Evaluates one model on BidiGenerateContent: the 14 checks in LIVE_CHECKS. */
export async function evaluateBidi(model: string, d: LiveDeps): Promise<LiveEvaluation> {
  const ms = d.timeoutMs ?? 20_000, url = liveUrl(d.base ?? ''), t0 = Date.now(), checks = blank(), ev: Record<string, number> = {}, lat: Record<string, number> = {}, log = d.log ?? (() => {});
  const r: LiveEvaluation = { model, api: 'BidiGenerateContent', kind: /transcri/i.test(model) ? 'transcription' : 'unknown', setupAttempts: [], checks, latencyMs: lat, events: ev, startedAt: new Date().toISOString(), durationMs: 0 };
  const set = (k: LiveCheckName, verdict: LiveCheck['verdict'], detail: string, extra: Partial<LiveCheck> = {}) => { checks[k] = { verdict, detail: clean(detail, d.key), ...extra, ...(extra.reply ? { reply: clean(cut(extra.reply), d.key) } : {}) }; log(`${model} ${k}: ${verdict} — ${checks[k].detail}`); };
  const done = () => { r.durationMs = Date.now() - t0; return r; };
  let s: Session | null = null, cfg: ReturnType<typeof setups>[number] | null = null;
  for (const c of setups(model)) { const o = await open(url, d.key, c.setup, ms); if ('s' in o) { s = o.s; cfg = c; lat.setup = o.ms; r.setupAttempts.push(`${c.name}: accepted in ${o.ms} ms`); break; } r.setupAttempts.push(`${c.name}: refused — ${o.error}`); }
  if (!s || !cfg) { set('session', 'fail', `No session set-up was accepted. ${r.setupAttempts.join(' | ')}`); set('errors', r.setupAttempts.every((a) => /refused — .{3,}/.test(a)) ? 'pass' : 'fail', 'Every refusal came back with a readable reason, and the key never appeared in it.'); return done(); }
  r.config = cfg.name; set('session', 'pass', `Set-up accepted: ${cfg.name} (${lat.setup} ms).`, { ms: lat.setup });
  const reopen = async () => { s?.close(); const o = await open(url, d.key, cfg!.setup, ms); if ('error' in o) throw new Error(o.error); s = o.s; };
  let dropped = ''; const guard = async (k: LiveCheckName, f: () => Promise<void>) => { try { if (!s!.open) { dropped ||= s!.closed ?? 'closed'; await reopen(); } await f(); } catch (e) { const m = clean((e as Error).message, d.key); if (!s!.open) dropped ||= s!.closed ?? m; set(k, 'error', m); } };
  const memory = word(); let speechOk = true;

  // Text first (it also plants a code word that is asked for at the very end, to check the session keeps its context).
  await guard('text', async () => {
    const w = word([memory]), t1 = Date.now(); ask(s!, `Remember this code word for later: ${memory}. For now, reply with only the word ${w}.`); const t = await readTurn(s!, ms, ev);
    if (t.firstAt) lat.textFirst = t.firstAt - t1;
    if (says(t.reply, w)) set('text', 'pass', `Replied with the requested word “${w}”.`, { reply: t.reply }); else if (!t.reply && r.kind === 'transcription') set('text', 'not_applicable', 'No reply to a text turn: expected of a transcription-only model.'); else set('text', 'fail', t.reply ? `Asked for “${w}”.` : `No reply within ${ms / 1000} s.`, { reply: t.reply });
  });

  // Spoken question with a random sum: graded on the answer (assistant) or on the transcript (transcription-only).
  await guard('audio', async () => {
    const a = randomInt(2, 10), b = randomInt(2, 10), pcm = await d.speak(`What is ${a} plus ${b}?`); if (!pcm) { speechOk = false; return set('audio', 'not_run', 'No speech synthesiser was available to make the spoken question.'); }
    const sent = await stream(s!, Buffer.concat([pcm, silence(1200)])); const t = await readTurn(s!, ms, ev); if (t.firstAt) lat.audioReply = Math.max(0, t.firstAt - sent);
    const heard = t.heard.trim(), heardOk = saysNumber(heard, a) && saysNumber(heard, b);
    if (t.reply && saysNumber(t.reply, a + b)) { r.kind = 'assistant'; set('audio', 'pass', `Asked “what is ${a} plus ${b}” by voice; answered ${a + b}.${heard ? ` Its transcript of the question: “${cut(heard, 80)}”.` : ''}`, { reply: t.reply, ms: lat.audioReply }); }
    else if (!t.reply && heard) { r.kind = 'transcription'; set('audio', heardOk ? 'pass' : 'fail', `Transcription only (no assistant answer, as designed). Spoke “what is ${a} plus ${b}”; transcript: “${cut(heard, 120)}”.`, { reply: heard }); }
    else set('audio', 'fail', t.reply ? `Asked “what is ${a} plus ${b}” by voice; expected ${a + b}.` : `No answer and no transcript within ${ms / 1000} s.`, { reply: t.reply || heard });
    if (r.kind === 'unknown' && t.reply) r.kind = 'assistant';
  });

  if (r.kind === 'transcription') {
    const typed = checks.text; if (typed.verdict === 'error' || (typed.verdict === 'fail' && !typed.reply)) set('text', 'not_applicable', `Transcription-only model: a typed turn got no assistant answer (${typed.detail}). Expected by design, not a failure.`);
    for (const k of ['image', 'video', 'streaming', 'tools', 'interruption', 'bargeIn', 'tamilText', 'tamilVoice'] as const) set(k, 'not_applicable', 'Transcription-only model: it gives no assistant answers by design, so this is not a failure.');
    set('stability', dropped ? 'info' : 'pass', dropped ? `The session closed after a typed turn (${dropped}); a transcription model may refuse typed input. Reopened for the audio check.` : 'The session stayed open for the whole run.');
  } else {
    // Streaming: a longer answer, counting the messages that carry content before the turn ends.
    await guard('streaming', async () => { const t1 = Date.now(); ask(s!, 'Count from 1 to 30 in words, separated by commas.'); const t = await readTurn(s!, ms, ev); if (t.firstAt) lat.streamFirst = t.firstAt - t1; if (t.endAt) lat.streamTotal = t.endAt - t1;
      set('streaming', t.chunks >= 3 ? 'pass' : t.chunks ? 'fail' : 'error', `${t.chunks} content messages (${t.audioChunks} audio) before the turn ended; first after ${lat.streamFirst ?? '–'} ms, all after ${lat.streamTotal ?? '–'} ms.`, { reply: t.reply }); });
    // A picture inside a normal turn.
    await guard('image', async () => { const f = randomTruth(), jpeg = await d.frame(f), t1 = Date.now(); ask(s!, FRAME_Q, [{ inlineData: { mimeType: 'image/jpeg', data: jpeg } }]); const t = await readTurn(s!, ms, ev); if (t.firstAt) lat.imageFirst = t.firstAt - t1; const g = gradeFrame(t.reply, f);
      set('image', g.ok ? 'pass' : 'fail', `Random frame: ${describeTruth(f)}. Shape ${g.shape ? 'right' : 'wrong'}, colour ${g.colour ? 'right' : 'wrong'}, number ${g.number ? 'right' : 'wrong'}.`, { reply: t.reply }); });
    // Real-time video: two different random frames in turn, each followed by the question. Both must be read right.
    await guard('video', async () => { const out: string[] = []; let ok = true, prev: FrameTruth | undefined;
      for (let i = 0; i < 2; i++) { const f = randomTruth(prev); prev = f; s!.send({ realtimeInput: { video: { mimeType: 'image/jpeg', data: await d.frame(f) } } }); await wait(1100); const t1 = Date.now(); ask(s!, FRAME_Q); const t = await readTurn(s!, ms, ev); if (t.firstAt) lat[`videoFirst${i + 1}`] = t.firstAt - t1; const g = gradeFrame(t.reply, f); ok &&= g.ok; out.push(`frame ${i + 1} (${describeTruth(f)}): ${g.ok ? 'right' : `wrong — shape ${g.shape ? 'ok' : 'wrong'}, colour ${g.colour ? 'ok' : 'wrong'}, number ${g.number ? 'ok' : 'wrong'}`}; reply “${cut(t.reply, 90)}”`); }
      set('video', ok ? 'pass' : 'fail', out.join(' | ')); });
    // Function calling: the model must call the tool, then use the random code word the tool returns.
    await guard('tools', async () => { if (!cfg!.tools) return set('tools', 'not_supported', `Set-ups that declared a tool were refused: ${r.setupAttempts.filter((a) => /tool/.test(a)).join(' | ')}`);
      const colour = randomTruth().colour, code = word([memory]), t1 = Date.now(); ask(s!, `What is the secret code word for the colour ${colour}? Use the lookup_code tool, then tell me the word.`); let t = await readTurn(s!, ms, ev, { stopOnTool: true });
      const call = t.toolCalls.find((c) => c.name === TOOL.name); if (!call) return set('tools', 'fail', t.toolCalls.length ? `Called an unexpected function: ${t.toolCalls.map((c) => c.name).join(', ')}.` : 'Answered without calling the tool.', { reply: t.reply });
      lat.toolCall = (Date.now() - t1); s!.send({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response: { code } }] } }); t = await readTurn(s!, ms, ev);
      set('tools', says(t.reply, code) ? 'pass' : 'fail', `Called ${call.name}(${JSON.stringify(call.args ?? {})}); the tool returned “${code}”; ${says(t.reply, code) ? 'the answer used it' : 'the answer did not use it'}.`, { reply: t.reply }); });
    // Interruption by a new typed turn while the model is still answering.
    await guard('interruption', async () => { const w = word([memory]); ask(s!, STORY); let t = await readTurn(s!, ms, ev, { stopWhen: (x) => x.chunks > 0 }); if (!t.chunks) return set('interruption', 'error', 'The long answer never started.');
      const t1 = Date.now(); ask(s!, `Stop the story now. Reply with only the word ${w}.`); let interrupted = false, finished = false, reply = '';
      for (let i = 0; i < 4 && !says(reply, w); i++) { t = await readTurn(s!, ms, ev); interrupted ||= t.interrupted; finished ||= t.generationComplete && !says(t.reply, w) && !interrupted; reply = t.reply; if (!t.complete) break; }
      lat.interrupt = Date.now() - t1; set('interruption', says(reply, w) && (interrupted || !finished) ? 'pass' : 'fail', `Typed “stop” during a long answer: interrupted flag ${interrupted ? 'seen' : 'not seen'}; the story ${finished ? 'ran to its end first' : 'did not finish'}; follow-up word “${w}” ${says(reply, w) ? 'given' : 'not given'}.`, { reply }); });
    // Barge-in: the person speaks over the model's answer; the server's voice detection should cut the answer off.
    await guard('bargeIn', async () => { if (!speechOk) return set('bargeIn', 'not_run', 'No speech synthesiser was available.'); const a = randomInt(2, 10), b = randomInt(2, 10), pcm = await d.speak(`Stop. What is ${a} plus ${b}?`); if (!pcm) return set('bargeIn', 'not_run', 'No speech.');
      ask(s!, STORY); let t = await readTurn(s!, ms, ev, { stopWhen: (x) => x.chunks > 1 }); if (!t.chunks) return set('bargeIn', 'error', 'The long answer never started.');
      const spoke = Date.now(); let cutAt: number | undefined; const sending = stream(s!, Buffer.concat([pcm, silence(1200)])); let reply = '', heard = '';
      for (let i = 0; i < 4; i++) { t = await readTurn(s!, ms, ev, { stopWhen: (x) => x.interrupted && !cutAt }); if (t.interrupted && !cutAt) { cutAt = Date.now(); continue; } reply += ` ${t.reply}`; heard += t.heard; if (saysNumber(reply, a + b) || !t.complete) break; }
      await sending; if (cutAt) lat.bargeIn = cutAt - spoke; const answered = saysNumber(reply, a + b);
      set('bargeIn', cutAt ? 'pass' : 'fail', `Spoke “stop, what is ${a} plus ${b}” over a long answer: ${cutAt ? `the answer was cut off ${lat.bargeIn} ms after speech began` : 'the server never reported an interruption'}; the follow-up ${answered ? `answered ${a + b}` : 'did not answer the sum'}.`, { reply: reply.trim() || heard }); });
    // Tamil text in, Tamil answer out.
    await guard('tamilText', async () => { const a = randomInt(2, 10), b = randomInt(2, 9); ask(s!, `தமிழில் மட்டும் பதில் சொல்லுங்கள்: ${a} கூட்டல் ${b} எவ்வளவு?`); const t = await readTurn(s!, ms, ev); const tamil = /[\u0B80-\u0BFF]/.test(t.reply), right = saysNumber(t.reply, a + b) || t.reply.includes(TA[a + b]);
      set('tamilText', tamil && right ? 'pass' : 'fail', `Asked ${a} + ${b} in Tamil: answer ${tamil ? 'in Tamil script' : 'not in Tamil script'}, ${right ? `says ${a + b}` : `does not say ${a + b}`}.`, { reply: t.reply }); });
    // Stability and continuity: still the same session, and it still knows the code word from the first turn.
    await guard('stability', async () => { ask(s!, 'What was the code word I asked you to remember at the start? Reply with just that word.'); const t = await readTurn(s!, ms, ev); const kept = says(t.reply, memory);
      set('stability', !dropped && kept ? 'pass' : 'fail', `${dropped ? `The session dropped during the run (${dropped}) and was reopened.` : `One session for ${Math.round((Date.now() - t0) / 1000)} s with no drop.`} Code word from the first turn ${kept ? 'remembered' : 'not remembered'}.${ev.goAway ? ' A goAway was received.' : ''}${ev.sessionResumptionUpdate ? ` ${ev.sessionResumptionUpdate} session-resumption handle(s) received.` : ''}`, { reply: t.reply }); });
    s.close();
    // Tamil voice: a separate session asking for Tamil speech (speechConfig.languageCode ta-IN).
    const o = await open(url, d.key, { model: `models/${model.replace(/^models\//, '')}`, generationConfig: { responseModalities: ['AUDIO'], speechConfig: { languageCode: 'ta-IN' } }, outputAudioTranscription: {} }, ms);
    if ('error' in o) set('tamilVoice', /language|languageCode|1007/i.test(o.error) ? 'not_supported' : 'error', `A session asking for Tamil speech (ta-IN) was refused: ${o.error}`);
    else { s = o.s; await guard('tamilVoice', async () => { ask(s!, 'தமிழில் ஒரு சிறிய வாக்கியம் சொல்லுங்கள்: இன்று வானிலை எப்படி?'); const t = await readTurn(s!, ms, ev); const tamil = /[\u0B80-\u0BFF]/.test(t.reply);
      set('tamilVoice', t.audioChunks && tamil ? 'pass' : 'fail', `Set-up with ta-IN accepted; ${t.audioChunks} audio chunks; transcript ${tamil ? 'in Tamil script' : 'not in Tamil script'}. (Graded on the transcript only: nobody listened to the voice.)`, { reply: t.reply }); }); }
  }
  s?.close();
  set('latency', 'info', Object.entries(lat).map(([k, v]) => `${k} ${v} ms`).join(', ') || 'nothing measured');
  const errs = r.setupAttempts.filter((a) => a.includes('refused')).concat(Object.values(checks).filter((c) => c.verdict === 'error').map((c) => c.detail));
  set('errors', errs.every((e) => e.length > 12) ? 'pass' : 'fail', errs.length ? `${errs.length} refusal(s)/error(s), each reported with the server's reason and no key: ${cut(errs.join(' | '), 400)}` : 'No errors occurred, so only the endpoint-level error checks apply.');
  return done();
}

/** Endpoint-level error handling (once per run): an unknown model and a wrong key must both be refused with a readable reason. */
export async function endpointErrors(d: LiveDeps) {
  const url = liveUrl(d.base ?? ''), ms = d.timeoutMs ?? 20_000, fake = `AIzaSy${'0'.repeat(33)}`;
  const bad = await open(url, d.key, { model: `models/spidy-no-such-model-${randomInt(1e6)}`, generationConfig: { responseModalities: ['AUDIO'] } }, ms);
  const key = await open(url, fake, { model: 'models/gemini-live-1', generationConfig: { responseModalities: ['AUDIO'] } }, ms);
  const show = (o: typeof bad) => ('error' in o ? o.error : 'ACCEPTED (unexpected)'); if ('s' in bad) bad.s.close(); if ('s' in key) key.s.close();
  return { unknownModel: { refused: 'error' in bad, reason: clean(show(bad), d.key) }, wrongKey: { refused: 'error' in key, reason: clean(show(key), fake) } };
}

/**
 * The full-duplex model on the Live Interactions API (it is not served on BidiGenerateContent). The documentation shows
 * this protocol through SDK calls, not raw messages, so the opening message is tried in the documented SDK field names
 * and every server event type is recorded: if the session does not open, the report says exactly what the server said.
 * Duplex takes no typed turns (documented), so questions are spoken; input audio is continuous, with silence between.
 */
export async function evaluateInteractions(model: string, d: LiveDeps): Promise<LiveEvaluation> {
  const ms = d.timeoutMs ?? 20_000, url = interactionsUrl(d.base ?? ''), t0 = Date.now(), checks = blank(), ev: Record<string, number> = {}, lat: Record<string, number> = {}, log = d.log ?? (() => {});
  const r: LiveEvaluation = { model, api: 'Live Interactions', kind: 'assistant', setupAttempts: [], checks, latencyMs: lat, events: ev, startedAt: new Date().toISOString(), durationMs: 0 };
  const set = (k: LiveCheckName, verdict: LiveCheck['verdict'], detail: string, extra: Partial<LiveCheck> = {}) => { checks[k] = { verdict, detail: clean(detail, d.key), ...extra, ...(extra.reply ? { reply: clean(cut(extra.reply), d.key) } : {}) }; log(`${model} ${k}: ${verdict} — ${checks[k].detail}`); };
  for (const k of ['text', 'image'] as const) set(k, 'not_supported', 'Documented: the full-duplex model takes no discrete typed turns or pictures in a turn; only continuous audio and video frames.');
  set('interruption', 'not_supported', 'Documented: no typed turns, so a typed interruption is impossible; see barge-in for spoken interruption.');
  const generation = { speech_config: [{ voice: 'Fola', language: 'en-US' }], audio_config: { input_stream: 'audio/pcm;rate=16000' } }, tools = [{ type: 'function', name: TOOL.name, description: TOOL.description, parameters: { type: 'object', properties: { colour: { type: 'string' } }, required: ['colour'] } }];
  const openings = [
    { name: 'interaction.create (SDK field names, top level)', msg: { event_type: 'interaction.create', model, store: false, generation_config: generation, tools } },
    { name: 'interaction.create (fields under "interaction")', msg: { event_type: 'interaction.create', interaction: { model, store: false, generation_config: generation, tools } } },
  ];
  let s: Session | null = null; const t1 = Date.now();
  for (const o of openings) {
    const x = new Session(url, d.key);
    try { await x.opened(ms); x.send(o.msg); const m = await x.next(ms); if (!m) throw new Error(x.closed ?? 'no reply'); const type = String(m.event_type ?? Object.keys(m).filter((k) => k !== 'at').join(','));
      ev[type] = (ev[type] ?? 0) + 1; if (/error/i.test(type) || m.error) throw new Error(`${type}: ${JSON.stringify(m.error ?? m).slice(0, 300)}`); r.setupAttempts.push(`${o.name}: accepted, first event ${type}`); lat.setup = Date.now() - t1; s = x; r.config = o.name; break; }
    catch (e) { r.setupAttempts.push(`${o.name}: refused — ${clean((e as Error).message, d.key)}`); x.close(); }
  }
  const finish = () => { r.durationMs = Date.now() - t0; return r; };
  if (!s) { set('session', 'fail', `The Live Interactions session did not open. ${r.setupAttempts.join(' | ')}`); set('errors', 'pass', 'Refusals were reported with the server\'s words (above).'); return finish(); }
  set('session', 'pass', `Opened with ${r.config} in ${lat.setup} ms.`, { ms: lat.setup });
  // Continuous input: silence every 200 ms whenever no speech is being sent (documented requirement for duplex).
  let talking = false; const keep = setInterval(() => { if (!talking && s!.open) s!.send({ event_type: 'input.audio.append', data: silence(200).toString('base64') }); }, 200);
  const say = async (pcm: Buffer) => { talking = true; for (let i = 0; i < pcm.length && s!.open; i += 3200) { s!.send({ event_type: 'input.audio.append', data: pcm.subarray(i, i + 3200).toString('base64') }); await wait(100); } talking = false; return Date.now(); };
  /** Collects model transcript and events for `ms`, or until `until` holds. */
  const listen = async (span: number, until?: (txt: string, m: Msg) => boolean) => { let txt = '', firstAudio: number | undefined, firstText: number | undefined; const calls: Msg[] = []; const end = Date.now() + span;
    for (;;) { const left = end - Date.now(); if (left <= 0) break; const m = await s!.next(left); if (!m) break; const type = String(m.event_type ?? 'unknown'); ev[type] = (ev[type] ?? 0) + 1;
      if (type === 'output.audio.append') firstAudio ??= m.at; if (type.startsWith('output.transcript') && m.source !== 'user' && m.text) { firstText ??= m.at; txt += m.text; } if (type === 'function_call') calls.push(m); if (until?.(txt, m)) break; }
    return { txt: txt.trim(), firstAudio, firstText, calls }; };
  const memory = word(); let speech = true;
  try {
    const intro = await d.speak(`Please remember this code word for later: ${memory}.`); if (!intro) speech = false; else { await say(Buffer.concat([intro, silence(800)])); await listen(6000); }
    if (!speech) { for (const k of ['audio', 'video', 'tools', 'bargeIn', 'streaming'] as const) set(k, 'not_run', 'No speech synthesiser was available to speak the questions.'); }
    else {
      { const a = randomInt(2, 10), b = randomInt(2, 10), at = await say(Buffer.concat([(await d.speak(`What is ${a} plus ${b}?`))!, silence(600)])); const h = await listen(ms, (t) => saysNumber(t, a + b)); if (h.firstAudio) lat.audioReply = Math.max(0, h.firstAudio - at);
        set('audio', saysNumber(h.txt, a + b) ? 'pass' : 'fail', `Asked “what is ${a} plus ${b}” by voice; ${saysNumber(h.txt, a + b) ? `answered ${a + b}` : 'the transcript did not contain the sum'}.`, { reply: h.txt });
        set('streaming', ev['output.audio.append'] > 1 ? 'pass' : 'fail', `${ev['output.audio.append'] ?? 0} output.audio.append events so far; first audio ${lat.audioReply ?? '–'} ms after the question ended.`); }
      { const f = randomTruth(); s.send({ event_type: 'input.video.append', mime_type: 'image/jpeg', data: await d.frame(f), stream_id: 'screen' }); await wait(1200);
        const at = await say(Buffer.concat([(await d.speak('What shape, colour and number are on my screen right now? Answer in one short sentence.'))!, silence(600)])); const h = await listen(ms, (t) => gradeFrame(t, f).ok); if (h.firstText) lat.videoFirst = h.firstText - at; const g = gradeFrame(h.txt, f);
        set('video', g.ok ? 'pass' : 'fail', `Random frame ${describeTruth(f)}; shape ${g.shape ? 'right' : 'wrong'}, colour ${g.colour ? 'right' : 'wrong'}, number ${g.number ? 'right' : 'wrong'}.`, { reply: h.txt }); }
      { const colour = randomTruth().colour, code = word([memory]); await say(Buffer.concat([(await d.speak(`What is the secret code word for the colour ${colour}? Use the lookup code tool.`))!, silence(600)])); const h = await listen(ms, (_t, m) => m.event_type === 'function_call'); const call = h.calls[0];
        if (!call) set('tools', 'fail', 'No function_call event arrived.', { reply: h.txt });
        else { s.send({ event_type: 'function_result', call_id: call.call_id, name: call.name, is_error: false, result: { code } }); const h2 = await listen(ms, (t) => says(t, code)); set('tools', says(h2.txt, code) ? 'pass' : 'fail', `function_call ${call.name}(${JSON.stringify(call.arguments ?? {})}); returned “${code}”; ${says(h2.txt, code) ? 'the spoken answer used it' : 'the answer did not use it'}.`, { reply: h2.txt }); } }
      { await say(Buffer.concat([(await d.speak(STORY))!, silence(400)])); const started = await listen(ms, (t) => t.length > 40); const a = randomInt(2, 10), b = randomInt(2, 10), before = ev['output.audio.append'] ?? 0; if (!started.txt) set('bargeIn', 'error', 'The long answer never started.');
        else { const at = Date.now(); await say((await d.speak(`Stop. What is ${a} plus ${b}?`))!); const h = await listen(ms, (t) => saysNumber(t, a + b)); if (h.firstText) lat.bargeIn = h.firstText - at;
          set('bargeIn', saysNumber(h.txt, a + b) ? 'pass' : 'fail', `Spoke over a long answer (${before} audio events before); ${saysNumber(h.txt, a + b) ? `it switched to the new question and answered ${a + b}` : 'it did not answer the spoken question'}. (Duplex sends no "interrupted" event by design; graded on the reply.)`, { reply: h.txt }); } }
      { await say(Buffer.concat([(await d.speak('What was the code word I asked you to remember at the start?'))!, silence(600)])); const h = await listen(ms, (t) => says(t, memory));
        set('stability', s.open && says(h.txt, memory) ? 'pass' : 'fail', `${s.open ? `One session for ${Math.round((Date.now() - t0) / 1000)} s` : `The session closed: ${s.closed}`}; the code word from the start ${says(h.txt, memory) ? 'was' : 'was not'} recalled.`, { reply: h.txt }); }
    }
    for (const k of ['tamilText', 'tamilVoice'] as const) set(k, 'not_run', k === 'tamilText' ? 'Duplex accepts no typed turns.' : 'No Tamil speech synthesiser is installed to speak a Tamil question; the model page says duplex is optimised for English.');
    s.send({ event_type: 'interaction.complete' }); await wait(500);
  } catch (e) { set('stability', 'error', clean((e as Error).message, d.key)); }
  finally { clearInterval(keep); s.close(); }
  set('latency', 'info', Object.entries(lat).map(([k, v]) => `${k} ${v} ms`).join(', ') || 'nothing measured');
  set('errors', 'info', `Event types seen: ${Object.entries(ev).map(([k, v]) => `${k}×${v}`).join(', ')}.`);
  return finish();
}

/** Models served only on the Live Interactions API (documented). */
export const INTERACTIONS_ONLY = /duplex/i;
export const evaluateLive = (model: string, d: LiveDeps) => (INTERACTIONS_ONLY.test(model) ? evaluateInteractions(model, d) : evaluateBidi(model, d));
