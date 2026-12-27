import { afterEach, expect, test } from 'vitest';
import { evaluateBidi, evaluateInteractions, evaluateLive } from '../../src/main/providers/live-eval';
import { COLOURS, drawFrame, gradeFrame, inShape, randomTruth, saysNumber, SHAPES, type FrameTruth } from '../../src/main/providers/live-frame';
import { liveServer } from './live-server';

// Tests of SPIDY's Live evaluation CODE against a scripted local WebSocket server. The server is not a model and these
// tests produce no model results: the fake "speech" is the question's own text and the fake "frame" is the frame's truth
// as JSON, so the script can only answer from what the evaluation really sent. Real results come from the integration test.
const KEY = 'AIzaSyFAKE-live-eval-test-key-0000000000';
let stops: (() => void)[] = []; afterEach(() => { for (const s of stops.splice(0)) s(); });
const deps = (base: string, extra = {}) => ({ base, key: KEY, timeoutMs: 2500, frame: async (t: FrameTruth) => Buffer.from(JSON.stringify(t)).toString('base64'), speak: async (text: string) => Buffer.from(text), ...extra });
const decode = (b64: string) => Buffer.from(b64, 'base64').toString().replace(/\0/g, '');
const TA = ['', '', '', '', '', '', '', '', '', '', 'பத்து', 'பதினொன்று', 'பன்னிரண்டு', 'பதின்மூன்று', 'பதினான்கு', 'பதினைந்து', 'பதினாறு', 'பதினேழு', 'பதினெட்டு'];

test('frames: random truth differs in every field from the previous one; the drawing has the shape in its colour and the number in black', () => {
  for (let i = 0; i < 50; i++) { const a = randomTruth(), b = randomTruth(a); expect(b.shape).not.toBe(a.shape); expect(b.colour).not.toBe(a.colour); expect(b.number).not.toBe(a.number); expect(a.number).toBeGreaterThanOrEqual(10); expect(a.number).toBeLessThan(100); }
  for (const shape of SHAPES) { const f = drawFrame({ shape, colour: 'purple', number: 47 }), px = (x: number, y: number) => { const i = (y * f.width + x) * 4; return [f.bgra[i + 2], f.bgra[i + 1], f.bgra[i]]; };
    expect(px(Math.round(f.width * 0.28), f.height / 2)).toEqual([...COLOURS.purple]); expect(px(5, 5)).toEqual([245, 245, 245]);
    let dark = 0; for (let x = Math.round(f.width * 0.55); x < f.width; x++) for (let y = 0; y < f.height; y++) if (px(x, y)[0] === 20) dark++; expect(dark).toBeGreaterThan(2000); }
  expect(inShape('circle', 0, 0, 10)).toBe(true); expect(inShape('square', 9.5, 9.5, 10)).toBe(false); expect(inShape('diamond', 6, 6, 10)).toBe(false); expect(inShape('star', 0, -9, 10)).toBe(true);
});

test('grading is strict: every field must be right, and naming a second colour or shape (a hedge) fails', () => {
  const t: FrameTruth = { shape: 'triangle', colour: 'blue', number: 47 };
  expect(gradeFrame('shape=triangle; colour=blue; number=47', t).ok).toBe(true);
  expect(gradeFrame('A blue triangle next to the number forty-seven.', t).ok).toBe(true);
  expect(gradeFrame('Red and green.', t)).toEqual({ ok: false, shape: false, colour: false, number: false });
  expect(gradeFrame('shape=triangle; colour=blue or green; number=47', t)).toMatchObject({ ok: false, colour: false });
  expect(gradeFrame('shape=triangle; colour=blue; number=74', t)).toMatchObject({ ok: false, number: false });
  expect(saysNumber('It is 4 7', 47)).toBe(true); expect(saysNumber('147', 47)).toBe(false); expect(saysNumber('Twelve.', 12)).toBe(true);
});

/** A scripted assistant: answers only from what it received, streams a long story until interrupted, calls the tool when asked. */
function assistant(o: { refuseText?: boolean; refuseLanguage?: boolean } = {}) {
  return (m: any, send: (x: unknown) => void, close: (c: number, w: string) => void) => {
    const st = (assistant as any).st ??= new Map(); const me = st.get(close) ?? { frames: [] as FrameTruth[], heard: '', story: null as any, memory: '' }; st.set(close, me);
    const say = (text: string) => { send({ serverContent: { modelTurn: { parts: [{ text }] } } }); send({ serverContent: { generationComplete: true } }); send({ serverContent: { turnComplete: true } }); };
    const stopStory = () => { if (!me.story) return false; clearInterval(me.story); me.story = null; send({ serverContent: { interrupted: true } }); send({ serverContent: { turnComplete: true } }); return true; };
    if (m.setup) { if (o.refuseText && m.setup.generationConfig?.responseModalities?.[0] === 'TEXT') return close(1007, 'TEXT is not supported'); if (o.refuseLanguage && m.setup.generationConfig?.speechConfig) return close(1007, 'Unsupported language code: ta-IN'); return send({ setupComplete: {} }); }
    if (m.realtimeInput?.video) return me.frames.push(JSON.parse(decode(m.realtimeInput.video.data)));
    if (m.realtimeInput?.audio) { me.heard += decode(m.realtimeInput.audio.data); stopStory(); return; }
    if (m.realtimeInput?.audioStreamEnd) { const q = me.heard.match(/What is (\d+) plus (\d+)/); send({ serverContent: { inputTranscription: { text: me.heard } } }); me.heard = ''; return say(q ? `${+q[1] + +q[2]}.` : 'Sorry?'); }
    if (m.toolResponse) return say(`The code word is ${m.toolResponse.functionResponses[0].response.code}.`);
    const parts = m.clientContent?.turns?.[0]?.parts ?? [], text: string = parts.at(-1)?.text ?? '', img = parts.find((p: any) => p.inlineData);
    if (/Stop the story/.test(text)) { stopStory(); return say(text.match(/the word (\w+)/)![1]); }
    const rem = text.match(/Remember this code word for later: (\w+)/); if (rem) me.memory = rem[1];
    if (/reply with only the word (\w+)/i.test(text)) return say(text.match(/reply with only the word (\w+)/i)![1]);
    if (/Count from 1 to 30/.test(text)) { for (const w of ['one, two, ', 'three, four, ', 'five, six, ', 'seven...']) send({ serverContent: { modelTurn: { parts: [{ text: w }] } } }); return say(' thirty.'); }
    if (/most recent picture/.test(text)) { const f: FrameTruth = img ? JSON.parse(decode(img.inlineData.data)) : me.frames.at(-1); return say(`shape=${f.shape}; colour=${f.colour}; number=${f.number}`); }
    if (/secret code word for the colour (\w+)/.test(text)) return send({ toolCall: { functionCalls: [{ id: 'call-1', name: 'lookup_code', args: { colour: text.match(/colour (\w+)/)![1] } }] } });
    if (/lighthouse/.test(text)) { me.story = setInterval(() => send({ serverContent: { modelTurn: { parts: [{ text: 'Once upon a time... ' }] } } }), 50); return; }
    const ta = text.match(/(\d+) கூட்டல் (\d+)/); if (ta) return say(`விடை ${TA[+ta[1] + +ta[2]] || +ta[1] + +ta[2]}`);
    if (/remember at the start/.test(text)) return say(me.memory);
    if (/தமிழில் ஒரு சிறிய/.test(text)) { send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }] } } }); send({ serverContent: { outputTranscription: { text: 'இன்று வானிலை நன்றாக உள்ளது.' } } }); return send({ serverContent: { turnComplete: true } }); }
  };
}

test('BidiGenerateContent evaluation: every check is graded against this run\'s random values, and passes only when the answers use them', async () => {
  const srv = await liveServer(assistant({ refuseText: true })); stops.push(srv.stop);
  const r = await evaluateBidi('m-live', deps(srv.base));
  expect(r.setupAttempts[0]).toMatch(/^TEXT .*refused — TEXT is not supported \(1007\)/); expect(r.config).toMatch(/^AUDIO replies with transcript, tool/); expect(r.kind).toBe('assistant');
  for (const k of ['session', 'text', 'audio', 'streaming', 'image', 'video', 'tools', 'interruption', 'bargeIn', 'tamilText', 'tamilVoice', 'stability', 'errors'] as const) expect.soft(r.checks[k].verdict, `${k}: ${r.checks[k].detail}`).toBe('pass');
  expect(r.checks.latency.verdict).toBe('info'); expect(r.checks.video.detail).toMatch(/frame 1 .*right.*frame 2 .*right/); expect(r.checks.interruption.detail).toMatch(/interrupted flag seen/);
  expect(srv.info.keys.every((k) => k === KEY)).toBe(true); expect(srv.info.urls.every((u) => !u.includes(KEY))).toBe(true); expect(JSON.stringify(r)).not.toContain(KEY);
}, 60_000);

test('a wrong answer fails: the frame check reports exactly which field was wrong', async () => {
  const base = assistant(); const srv = await liveServer((m, send, close) => { if (/most recent picture/.test(m.clientContent?.turns?.[0]?.parts?.at(-1)?.text ?? '')) { send({ serverContent: { modelTurn: { parts: [{ text: 'Red and green.' }] } } }); return send({ serverContent: { turnComplete: true } }); } base(m, send, close); }); stops.push(srv.stop);
  const r = await evaluateBidi('m-live', deps(srv.base)); expect(r.checks.image.verdict).toBe('fail'); expect(r.checks.video.verdict).toBe('fail'); expect(r.checks.image.reply).toBe('Red and green.');
}, 60_000);

test('transcription-only model: graded on its transcript; assistant checks are "not applicable", never failures', async () => {
  let heard = ''; const srv = await liveServer((m, send, close) => {
    if (m.setup) return m.setup.generationConfig ? close(1007, 'response modalities are not supported by this model') : send({ setupComplete: {} });
    if (m.clientContent) return close(1007, 'Text input is not supported by this model');
    if (m.realtimeInput?.audio) { heard += decode(m.realtimeInput.audio.data); return; }
    if (m.realtimeInput?.audioStreamEnd) send({ serverContent: { inputTranscription: { text: heard.toLowerCase() } } });
  }); stops.push(srv.stop);
  const r = await evaluateBidi('some-transcribe-live', deps(srv.base));
  expect(r.kind).toBe('transcription'); expect(r.config).toBe('transcription only (no reply modality set)'); expect(r.checks.audio.verdict).toBe('pass'); expect(r.checks.audio.detail).toMatch(/Transcription only/);
  for (const k of ['text', 'image', 'video', 'streaming', 'tools', 'interruption', 'bargeIn', 'tamilText', 'tamilVoice'] as const) expect(r.checks[k].verdict, k).toBe('not_applicable');
}, 60_000);

test('a refused language is "not supported"; a model refusing every set-up fails the session with each reason, key scrubbed', async () => {
  const a = await liveServer(assistant({ refuseLanguage: true })); stops.push(a.stop); expect((await evaluateBidi('m', deps(a.base))).checks.tamilVoice).toMatchObject({ verdict: 'not_supported' });
  const b = await liveServer((m, _s, close) => { if (m.setup) close(1008, `API key not valid: ${KEY}`); }); stops.push(b.stop);
  const r = await evaluateBidi('m-x', deps(b.base)); expect(r.checks.session.verdict).toBe('fail'); expect(r.setupAttempts).toHaveLength(4); expect(r.checks.errors.verdict).toBe('pass'); expect(JSON.stringify(r)).not.toContain(KEY); expect(r.checks.text.verdict).toBe('not_run');
}, 60_000);

test('duplex goes to the Live Interactions endpoint; typed turns are "not supported" (documented); a refused opening is reported verbatim', async () => {
  const srv = await liveServer((m, send) => { if (m.event_type === 'interaction.create') send({ event_type: 'error', error: { code: 400, message: `Invalid value at 'generation_config' ${KEY}` } }); }); stops.push(srv.stop);
  const r = await evaluateLive('gemini-live-duplex-1', deps(srv.base)); expect(r.api).toBe('Live Interactions'); expect(srv.info.urls[0]).toBe('/v1beta/interactions/live');
  expect(r.checks.session.verdict).toBe('fail'); expect(r.setupAttempts.join()).toMatch(/Invalid value at 'generation_config'/); expect(JSON.stringify(r)).not.toContain(KEY);
  expect(r.checks.text.verdict).toBe('not_supported'); expect(r.checks.image.verdict).toBe('not_supported');
  expect((await evaluateInteractions('x', deps(srv.base))).checks.audio.verdict).toBe('not_run');
}, 30_000);
