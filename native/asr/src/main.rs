//! spidy-asr: the SPIDY COMPUTER speech sidecar. TinyASR (native streaming, Rust) + WASAPI microphone, speaking the
//! JSONL protocol of the SpidyStt client (src/main/spidy/voice.ts) on stdin/stdout. It replaces the Python Parakeet
//! sidecar: no Python, no code loaded from outside the installed app, and the model files are checked by SHA-256.
//!
//! in : {"op":"start","device":"","endMs":700,"mode":"command"|"wake"} | {"op":"stop"} | {"op":"mode","mode":...}
//!      {"op":"mute","on":true} | {"op":"pause","discard":false} | {"op":"resume"} | {"op":"health"} | {"op":"devices"}
//!      {"op":"file","path":"x.wav","realtime":false,"mode":"command"} | {"op":"decode","path":"x.wav"}
//!      {"op":"replay","label":"l","paths":[...],"speed":1,"gapMs":1000,"mode":"wake","endMs":700}
//!      {"op":"cancel"} | {"op":"stats"} | {"op":"shutdown"}
//! out: ready, listening, speaking, partial, commit, final, timing, level, stopped, muted, paused, mode, discarded,
//!      health, devices, cancelled, file_done, replay_done, decoded, stats, error. Every event carries t (ms).
//!
//! Utterances: TinyASR reports the open sentence (Partial, re-decoded with full context) and closes it with Commit.
//! One SPIDY utterance is one TinyASR sentence: speaking at its first words, partial while it grows, commit + final
//! when TinyASR commits it, or when its text has been stable and the audio quiet for endMs (then the session is
//! finished and a new one started, so the person is not kept waiting for TinyASR's own end-of-turn).

mod audio;
mod models;

use audio::{AudioMsg, Mic, BLOCK, QUEUE_MAX, RATE};
use serde_json::{json, Map, Value};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const MIC_SILENT_MS: f64 = 3000.0; // no block this long while listening = device lost
const MIC_WAIT_MS: f64 = 10_000.0; // how long to look for a lost microphone
const ZERO_MS: f64 = 4000.0; // exact digital silence this long while not muted = Windows privacy or hardware mute
const MAX_UTT_MS: f64 = 30_000.0;
const WAKE_PARTIAL_MS: f64 = 3000.0;
const DEFAULT_END_MS: u32 = 700;
const MIN_END_MS: u32 = 400;
// Recognition is biased towards "Spidy" and "Hey Spidy" at TinyASR's default score. A name-only bias ("Spidy",
// "ஸ்பைடி" at 2.5) was tried on 1 Jan 2027 and rejected by the owner: on the full wake-accuracy run (90 recordings,
// run af4ba05d) it stopped "Dey Spidy" waking (0/2, was 1/2) but woke on 4/21 no-wake live recordings (was 0/21),
// where the owner talks ABOUT Spidy ("Spidy should understand my command ..."), and missed 2/27 confirmed wakes (was 1/27).
pub const CONTEXT: &[&str] = &["Spidy", "Hey Spidy"];
/// Per-token bias bonus for CONTEXT.
pub const CONTEXT_SCORE: f32 = tinyasr::DEFAULT_CONTEXT_SCORE;

static T0: OnceLock<Instant> = OnceLock::new();
static OUT: Mutex<()> = Mutex::new(());
fn now_ms() -> f64 {
    T0.get().unwrap().elapsed().as_secs_f64() * 1000.0
}
fn emit(kind: &str, data: Value) {
    let mut m = match data {
        Value::Object(m) => m,
        _ => Map::new(),
    };
    m.insert("type".into(), json!(kind));
    m.insert("t".into(), json!((now_ms() * 10.0).round() / 10.0));
    let line = Value::Object(m).to_string();
    let _g = OUT.lock().unwrap();
    let mut o = std::io::stdout().lock();
    let _ = writeln!(o, "{line}");
    let _ = o.flush();
}
fn err(message: &str, stage: &str, op: Option<&str>, fatal: bool, extra: Value) {
    let mut d = json!({ "message": message, "stage": stage, "fatal": fatal });
    if let Some(op) = op {
        d["op"] = json!(op);
    }
    if let Value::Object(e) = extra {
        for (k, v) in e {
            d[k] = v;
        }
    }
    emit("error", d);
}

fn rss_mb() -> f64 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
        use windows_sys::Win32::System::Threading::GetCurrentProcess;
        let mut c: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
        c.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
        if GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb) != 0 {
            return (c.WorkingSetSize as f64 / 1048576.0 * 10.0).round() / 10.0;
        }
    }
    0.0
}
fn cpu_s() -> f64 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::FILETIME;
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
        let (mut a, mut b, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) = std::mem::zeroed();
        if GetProcessTimes(GetCurrentProcess(), &mut a, &mut b, &mut k, &mut u) != 0 {
            let f = |t: FILETIME| ((t.dwHighDateTime as u64) << 32 | t.dwLowDateTime as u64) as f64 / 1e7;
            return f(k) + f(u);
        }
    }
    0.0
}

/// Words by writing system: a script estimate, not language identification.
fn script(text: &str) -> Value {
    let (mut ta, mut la, mut ot) = (0u32, 0u32, 0u32);
    for w in text.split_whitespace() {
        let t = w.chars().filter(|c| ('\u{0B80}'..='\u{0BFF}').contains(c)).count();
        let l = w.chars().filter(|c| c.is_ascii_alphabetic()).count();
        if t == 0 && l == 0 {
            continue;
        }
        if t >= l { ta += 1 } else if l > 0 { la += 1 } else { ot += 1 }
    }
    let n = ta + la + ot;
    let share = if n > 0 { ta as f64 / n as f64 } else { 0.0 };
    let label = if n == 0 { "none" } else if share >= 0.8 { "tamil" } else if share <= 0.2 { "latin" } else { "mixed" };
    json!({ "tamil": ta, "latin": la, "other": ot, "tamilShare": (share * 1000.0).round() / 1000.0, "label": label, "basis": "word-script-estimate" })
}

fn text_of(words: &[tinyasr::Word]) -> String {
    let mut s = String::new();
    for w in words {
        if !s.is_empty() && !w.join {
            s.push(' ');
        }
        s.push_str(&w.text);
    }
    s.trim().to_string()
}
fn words_json(words: &[tinyasr::Word]) -> Value {
    Value::Array(words.iter().map(|w| json!({ "w": w.text, "start": (w.start * 1000.0).round() / 1000.0, "end": (w.end * 1000.0).round() / 1000.0 })).collect())
}

#[derive(Clone, Copy, PartialEq)]
enum Listen {
    Command,
    Wake,
}
impl Listen {
    fn parse(s: &str) -> Option<Listen> {
        match s {
            "command" => Some(Listen::Command),
            "wake" => Some(Listen::Wake),
            _ => None,
        }
    }
    fn name(self) -> &'static str {
        match self {
            Listen::Command => "command",
            Listen::Wake => "wake",
        }
    }
}

struct Utt {
    id: u64,
    start_samples: u64,
    text: String,
    changed_samples: u64,
    decode_ms: f64,
    seq: u64,
}

/// One TinyASR session plus the utterance being heard.
struct Rec {
    m: &'static tinyasr::Models,
    lang: String,
    sess: tinyasr::Session<'static>,
    samples: u64, // audio pushed into this session
    voice_samples: u64,
    noise: f32,
    next_utt: u64,
    utt: Option<Utt>,
    mode: Listen,
    end_ms: u32,
    source: &'static str,
}

fn new_session(m: &'static tinyasr::Models, lang: &str) -> tinyasr::Session<'static> {
    let t0 = *T0.get().unwrap();
    let opt = tinyasr::Options { clock: Some(Box::new(move || t0.elapsed().as_secs_f64())), ..Default::default() };
    let mut s = tinyasr::Session::new(m, lang, opt).expect("TinyASR session");
    let phrases = context();
    let refs: Vec<&str> = phrases.iter().map(|x| x.as_str()).collect();
    if !refs.is_empty() {
        s.set_context_phrases(&refs, context_score());
    }
    s
}

/// The per-token bias bonus. SPIDY_ASR_CONTEXT_SCORE changes it only in test runs (SPIDY_ASR_TEST=1), for the wake
/// evaluation; otherwise CONTEXT_SCORE is used.
fn context_score() -> f32 {
    if std::env::var("SPIDY_ASR_TEST").as_deref() == Ok("1") {
        if let Some(v) = std::env::var("SPIDY_ASR_CONTEXT_SCORE").ok().and_then(|v| v.parse::<f32>().ok()) {
            if v > 0.0 && v.is_finite() {
                return v;
            }
        }
    }
    CONTEXT_SCORE
}

/// The phrases recognition is biased toward. SPIDY_ASR_CONTEXT (comma-separated, empty for none) overrides them for
/// evaluation runs.
fn context() -> Vec<String> {
    match std::env::var("SPIDY_ASR_CONTEXT") {
        Ok(v) => v.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect(),
        Err(_) => CONTEXT.iter().map(|x| x.to_string()).collect(),
    }
}

impl Rec {
    fn new(m: &'static tinyasr::Models, lang: String, end_ms: u32) -> Rec {
        let sess = new_session(m, &lang);
        Rec { m, lang, sess, samples: 0, voice_samples: 0, noise: 0.003, next_utt: 0, utt: None, mode: Listen::Command, end_ms, source: "microphone" }
    }
    fn ms(samples: u64) -> f64 {
        samples as f64 * 1000.0 / RATE as f64
    }
    fn open_utt(&mut self) {
        if self.utt.is_none() {
            self.next_utt += 1;
            self.utt = Some(Utt { id: self.next_utt, start_samples: self.samples, text: String::new(), changed_samples: self.samples, decode_ms: 0.0, seq: 0 });
            emit("speaking", json!({ "utt": self.next_utt, "source": self.source, "listen": self.mode.name() }));
        }
    }
    fn handle(&mut self, evs: Vec<tinyasr::Event>, step_ms: f64, arrival: f64) {
        if let Some(u) = self.utt.as_mut() {
            u.decode_ms += step_ms;
        }
        for e in evs {
            match e {
                tinyasr::Event::Partial { open, tail } => {
                    let mut all = open.clone();
                    all.extend(tail.into_iter());
                    let text = text_of(&all);
                    if text.is_empty() {
                        continue;
                    }
                    self.open_utt();
                    let samples = self.samples;
                    let (mode, source) = (self.mode, self.source);
                    let u = self.utt.as_mut().unwrap();
                    if text != u.text {
                        u.text = text.clone();
                        u.changed_samples = samples;
                    }
                    let age = Self::ms(samples - u.start_samples);
                    if mode == Listen::Wake && age > WAKE_PARTIAL_MS {
                        continue;
                    }
                    u.seq += 1;
                    emit("partial", json!({ "utt": u.id, "seq": u.seq, "committed": "", "tentative": text, "normalized": text, "at": age.round(), "source": source, "listen": mode.name() }));
                    emit("timing", json!({ "utt": u.id, "seq": u.seq, "stepMs": (step_ms * 10.0).round() / 10.0, "encodeMs": (step_ms * 10.0).round() / 10.0, "audioMs": age.round(), "lagMs": ((now_ms() - arrival) * 10.0).round() / 10.0, "source": source }));
                }
                tinyasr::Event::Commit(words) => {
                    if words.is_empty() {
                        continue;
                    }
                    self.open_utt();
                    self.final_(&words, "full");
                }
                tinyasr::Event::Replace(_) | tinyasr::Event::Eou { .. } => {}
            }
        }
    }
    fn final_(&mut self, words: &[tinyasr::Word], mode: &str) {
        let Some(u) = self.utt.take() else { return };
        let raw = text_of(words);
        let audio_ms = Self::ms(self.samples - u.start_samples).round();
        emit("commit", json!({ "utt": u.id, "seq": u.seq + 1, "words": words_json(words), "raw": raw, "normalized": raw, "source": self.source, "listen": self.mode.name() }));
        emit("final", json!({ "utt": u.id, "raw": raw, "normalized": raw, "corrections": [], "requiresConfirmation": false, "words": words_json(words),
            "audioMs": audio_ms, "decodeMs": (u.decode_ms * 10.0).round() / 10.0, "at": audio_ms, "mode": mode, "confidence": Value::Null, "script": script(&raw),
            "source": self.source, "listen": self.mode.name() }));
    }
    /// Ends the session: TinyASR's finish() commits what is open; anything still open becomes a final from its text.
    fn finish(&mut self, reason: &str) {
        let t = Instant::now();
        let evs = self.sess.finish();
        self.handle(evs, t.elapsed().as_secs_f64() * 1000.0, now_ms());
        if let Some(u) = self.utt.as_ref() {
            if !u.text.is_empty() {
                let w = vec![tinyasr::Word { text: u.text.clone(), start: 0.0, end: 0.0, join: false }];
                self.final_(&w, reason);
            } else {
                self.utt = None;
            }
        }
        self.sess = new_session(self.m, &self.lang);
        self.samples = 0;
        self.voice_samples = 0;
    }
    /// Drops the open utterance without a final (pause with discard).
    fn discard(&mut self) -> Option<(u64, f64)> {
        let r = self.utt.take().map(|u| (u.id, Self::ms(self.samples - u.start_samples).round()));
        self.sess = new_session(self.m, &self.lang);
        self.samples = 0;
        self.voice_samples = 0;
        r
    }
    fn push(&mut self, b: &[f32], arrival: f64) {
        let level = audio::rms(b);
        // Voice activity only to decide when a stable sentence has ended; TinyASR runs its own VAD for recognition.
        if level > (self.noise * 3.0).max(0.008) {
            self.voice_samples = self.samples + b.len() as u64;
        } else {
            self.noise = self.noise * 0.98 + level * 0.02;
        }
        let t = Instant::now();
        let evs = self.sess.push(b);
        self.samples += b.len() as u64;
        self.handle(evs, t.elapsed().as_secs_f64() * 1000.0, arrival);
        if let Some(u) = self.utt.as_ref() {
            let quiet = Self::ms(self.samples - self.voice_samples);
            let stable = Self::ms(self.samples - u.changed_samples);
            let age = Self::ms(self.samples - u.start_samples);
            if (quiet >= self.end_ms as f64 && stable >= self.end_ms as f64) || age >= MAX_UTT_MS {
                self.finish(if age >= MAX_UTT_MS { "too-long" } else { "silence" });
            }
        } else if self.samples > RATE as u64 * 60 && Self::ms(self.samples - self.voice_samples) > 2000.0 {
            // A long quiet session is restarted so TinyASR's state and timestamps stay small.
            self.finish("idle");
        }
    }
}

struct Feed {
    kind: &'static str, // "file" | "replay"
    path: String,
    cancel: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

enum Cmd {
    Line(Value),
    Eof,
}

fn main() {
    T0.set(Instant::now()).ok();
    let args: Vec<String> = std::env::args().collect();
    let arg = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    let dir = arg("--models").or_else(|| std::env::var("SPIDY_ASR_MODELS").ok()).unwrap_or_else(|| "models".into());
    let threads: usize = std::env::var("SPIDY_ASR_THREADS").ok().and_then(|v| v.parse().ok()).unwrap_or(4).clamp(1, 8);
    let test = std::env::var("SPIDY_ASR_TEST").as_deref() == Ok("1");
    let mut end_ms: u32 = std::env::var("SPIDY_ASR_END_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(DEFAULT_END_MS).max(MIN_END_MS);

    let t = Instant::now();
    let loaded = match models::load(std::path::Path::new(&dir), threads) {
        Ok(l) => l,
        Err(e) => {
            err(&e, "load", None, true, json!({}));
            std::process::exit(2);
        }
    };
    let models: &'static tinyasr::Models = Box::leak(Box::new(loaded.models));
    let mut rec = Rec::new(models, loaded.lang.clone(), end_ms);
    emit("ready", json!({
        "loadMs": t.elapsed().as_millis() as u64, "threads": threads, "model": loaded.name, "rssMb": rss_mb(), "mode": "streaming",
        "engine": "tinyasr", "engineVersion": tinyasr::version(), "lang": loaded.lang, "langs": models.langs(),
        "files": loaded.files.iter().map(|(f, h)| json!({ "file": f, "sha256": h })).collect::<Vec<_>>(),
        "contextPhrases": context(),
        "contextScore": context_score(),
        "config": { "endMs": end_ms, "blockMs": 50, "queueMax": QUEUE_MAX, "wakePartialMs": WAKE_PARTIAL_MS, "maxS": MAX_UTT_MS / 1000.0, "chunkMs": models.chunk_ms() },
        "features": { "pause": true, "health": true, "cancel": true, "modes": ["command", "wake"], "confidence": "none", "script": "word-script-estimate" }
    }));

    let (cmd_tx, cmd_rx) = mpsc::channel::<Cmd>();
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        for line in stdin.lock().lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<Value>(&line) {
                Ok(v) => {
                    if cmd_tx.send(Cmd::Line(v)).is_err() {
                        break;
                    }
                }
                Err(e) => err(&format!("Not JSON: {e}"), "command", None, false, json!({})),
            }
        }
        let _ = cmd_tx.send(Cmd::Eof);
    });

    let (audio_tx, audio_rx): (SyncSender<AudioMsg>, Receiver<AudioMsg>) = mpsc::sync_channel(QUEUE_MAX);
    let dropped = Arc::new(AtomicU64::new(0));
    let stall = Arc::new(AtomicBool::new(false));
    let mut dropped_total: u64 = 0;
    let mut mic: Option<Mic> = None;
    let mut want_device = String::new();
    let mut listening_since: Option<f64> = None;
    let mut muted = false;
    let mut paused: Option<bool> = None;
    let mut last_block = now_ms();
    let mut last_level = 0.0;
    let mut zero_since: Option<f64> = None;
    let mut zero_told = false;
    let mut last_error: Value = Value::Null;
    let mut feed: Option<Feed> = None;
    let mut deferred: std::collections::VecDeque<Cmd> = Default::default();
    let mut stall_until = 0.0;
    let mut deferred_audio: std::collections::VecDeque<AudioMsg> = Default::default();

    let close_mic = |m: &mut Option<Mic>| {
        if let Some(x) = m.take() {
            x.close();
        }
    };

    loop {
        // Commands first, so stop/cancel/pause act quickly.
        loop {
            let c = match deferred.pop_front() {
                Some(c) => c,
                None => match cmd_rx.try_recv() {
                    Ok(c) => c,
                    Err(_) => break,
                },
            };
            let v = match c {
                Cmd::Eof => {
                    close_mic(&mut mic);
                    std::process::exit(0);
                }
                Cmd::Line(v) => v,
            };
            let op = v.get("op").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
            match op.as_str() {
                "start" => {
                    if let Some(f) = feed.as_ref() {
                        err(&format!("A {} is being processed; cancel it first.", f.kind), "command", Some("start"), false, json!({}));
                        continue;
                    }
                    if let Some(e) = v.get("endMs").and_then(|x| x.as_u64()) {
                        end_ms = (e as u32).max(MIN_END_MS);
                        rec.end_ms = end_ms;
                    }
                    if let Some(m) = v.get("mode").and_then(|x| x.as_str()) {
                        match Listen::parse(m) {
                            Some(l) => rec.mode = l,
                            None => {
                                err(&format!("Unknown mode {m}"), "command", Some("start"), false, json!({}));
                                continue;
                            }
                        }
                    }
                    close_mic(&mut mic);
                    audio::drain(&audio_rx);
                    want_device = s("device");
                    match Mic::open(&want_device, audio_tx.clone(), dropped.clone(), stall.clone(), *T0.get().unwrap()) {
                        Ok(m) => {
                            rec.source = "microphone";
                            emit("listening", json!({ "device": m.info.name, "index": m.info.index, "rate": m.input_rate, "listen": rec.mode.name() }));
                            mic = Some(m);
                            listening_since = Some(now_ms());
                            last_block = now_ms();
                            zero_since = None;
                            zero_told = false;
                            dropped.store(0, Ordering::Relaxed);
                        }
                        Err(e) => {
                            last_error = json!({ "message": e, "stage": "microphone", "t": now_ms() });
                            err(&e, "microphone", Some("start"), false, json!({}));
                        }
                    }
                }
                "stop" => {
                    close_mic(&mut mic);
                    rec.finish("stop");
                    listening_since = None;
                    emit("stopped", json!({}));
                }
                "mode" => match Listen::parse(&s("mode")) {
                    Some(l) => {
                        rec.mode = l;
                        emit("mode", json!({ "listen": l.name() }));
                    }
                    None => err(&format!("Unknown mode {}", s("mode")), "command", Some("mode"), false, json!({})),
                },
                "mute" => {
                    muted = v.get("on").and_then(|x| x.as_bool()).unwrap_or(true);
                    emit("muted", json!({ "on": muted }));
                }
                "pause" => {
                    let discard = v.get("discard").and_then(|x| x.as_bool()).unwrap_or(false);
                    paused = Some(discard);
                    if discard {
                        if let Some((utt, ms)) = rec.discard() {
                            emit("discarded", json!({ "utt": utt, "audioMs": ms }));
                        }
                    } else if rec.utt.is_some() {
                        rec.finish("pause");
                    }
                    emit("paused", json!({ "on": true, "discard": discard }));
                }
                "resume" => {
                    paused = None;
                    emit("paused", json!({ "on": false, "discard": false }));
                }
                "health" => {
                    emit("health", json!({
                        "loaded": true, "listening": mic.is_some(), "listen": rec.mode.name(), "paused": paused.is_some(), "muted": muted,
                        "device": mic.as_ref().map(|m| m.info.name.clone()), "index": mic.as_ref().map(|m| m.info.index), "rssMb": rss_mb(),
                        "lastError": last_error, "queueDepth": 0, "queueMax": QUEUE_MAX, "droppedBlocks": dropped.load(Ordering::Relaxed),
                        "droppedTotal": dropped_total + dropped.load(Ordering::Relaxed), "busy": feed.as_ref().map(|f| f.kind), "utterance": rec.utt.as_ref().map(|u| u.id),
                        "uptimeMs": now_ms().round(), "listeningMs": listening_since.map(|s| (now_ms() - s).round()).unwrap_or(0.0), "cpuS": (cpu_s() * 100.0).round() / 100.0
                    }));
                }
                "devices" => {
                    let list: Vec<Value> = audio::input_devices().into_iter().map(|d| json!({ "index": d.index, "name": d.name, "api": "Windows WASAPI" })).collect();
                    emit("devices", json!({ "list": list }));
                }
                "stats" => emit("stats", json!({ "rssMb": rss_mb(), "cpuS": (cpu_s() * 100.0).round() / 100.0 })),
                "file" | "replay" => {
                    if mic.is_some() || feed.is_some() {
                        err("Busy: stop listening (or cancel the running file) first.", "command", Some(&op), false, json!({}));
                        continue;
                    }
                    if let Some(m) = v.get("mode").and_then(|x| x.as_str()).and_then(Listen::parse) {
                        rec.mode = m;
                    }
                    if let Some(e) = v.get("endMs").and_then(|x| x.as_u64()) {
                        rec.end_ms = (e as u32).max(MIN_END_MS);
                    }
                    let paths: Vec<String> = if op == "file" { vec![s("path")] } else { v.get("paths").and_then(|x| x.as_array()).map(|a| a.iter().filter_map(|p| p.as_str().map(String::from)).collect()).unwrap_or_default() };
                    let label = if op == "file" { s("path") } else { s("label") };
                    let mut pcm: Vec<f32> = Vec::new();
                    let gap = (v.get("gapMs").and_then(|x| x.as_f64()).unwrap_or(1000.0) * RATE as f64 / 1000.0) as usize;
                    let mut bad = None;
                    for (i, p) in paths.iter().enumerate() {
                        match audio::read_wav(p) {
                            Ok(x) => {
                                if i > 0 {
                                    pcm.extend(std::iter::repeat(0.0).take(gap));
                                }
                                pcm.extend(x);
                            }
                            Err(e) => {
                                bad = Some(e);
                                break;
                            }
                        }
                    }
                    if let Some(e) = bad {
                        err(&e, "command", Some(&op), false, json!({}));
                        if op == "file" {
                            emit("file_done", json!({ "path": label, "failed": true }));
                        }
                        continue;
                    }
                    pcm.extend(std::iter::repeat(0.0).take(RATE as usize)); // 1 s of silence so the last sentence ends
                    let realtime = op == "replay" || v.get("realtime").and_then(|x| x.as_bool()).unwrap_or(false);
                    let speed = v.get("speed").and_then(|x| x.as_f64()).unwrap_or(1.0).clamp(0.1, 50.0);
                    let cancel = Arc::new(AtomicBool::new(false));
                    let (tx, c2, d2, is_replay, n_paths) = (audio_tx.clone(), cancel.clone(), dropped.clone(), op == "replay", paths.len());
                    dropped.store(0, Ordering::Relaxed);
                    rec.source = if is_replay { "replay" } else { "file" };
                    audio::drain(&audio_rx);
                    let t0 = *T0.get().unwrap();
                    let label2 = label.clone();
                    let thread = std::thread::spawn(move || {
                        let start = Instant::now();
                        let mut blocks = 0u64;
                        for (k, b) in pcm.chunks(BLOCK).enumerate() {
                            if c2.load(Ordering::Relaxed) {
                                break;
                            }
                            let mut b = b.to_vec();
                            b.resize(BLOCK, 0.0);
                            if realtime {
                                let due = Duration::from_secs_f64((k + 1) as f64 * BLOCK as f64 / RATE as f64 / speed);
                                if let Some(w) = due.checked_sub(start.elapsed()) {
                                    std::thread::sleep(w);
                                }
                            }
                            let at = t0.elapsed().as_secs_f64() * 1000.0;
                            if is_replay {
                                if tx.try_send(AudioMsg::Block(b, at)).is_err() {
                                    d2.fetch_add(1, Ordering::Relaxed);
                                }
                            } else if tx.send(AudioMsg::Block(b, at)).is_err() {
                                break;
                            }
                            blocks += 1;
                        }
                        let _ = tx.send(AudioMsg::FeedEnd { label: label2, cancelled: c2.load(Ordering::Relaxed), blocks, paths: n_paths });
                    });
                    feed = Some(Feed { kind: if is_replay { "replay" } else { "file" }, path: label, cancel, thread: Some(thread) });
                }
                "decode" => {
                    let path = s("path");
                    let pcm = match audio::read_wav(&path) {
                        Ok(x) => x,
                        Err(e) => {
                            err(&e, "command", Some("decode"), false, json!({}));
                            continue;
                        }
                    };
                    // Optional maxMs: decode only the start of the file (the wake evaluation reads the first seconds).
                    let pcm = match v.get("maxMs").and_then(|v| v.as_f64()) {
                        Some(ms) if ms > 0.0 => pcm[..pcm.len().min((ms / 1000.0 * RATE as f64) as usize)].to_vec(),
                        _ => pcm,
                    };
                    let t = Instant::now();
                    let mut sess = new_session(models, &loaded.lang);
                    let mut words: Vec<tinyasr::Word> = Vec::new();
                    let mut cancelled = false;
                    let take = |evs: Vec<tinyasr::Event>, words: &mut Vec<tinyasr::Word>| {
                        for e in evs {
                            match e {
                                tinyasr::Event::Commit(w) => words.extend(w),
                                tinyasr::Event::Replace(w) => *words = w,
                                _ => {}
                            }
                        }
                    };
                    for b in pcm.chunks(BLOCK * 20) {
                        while let Ok(c) = cmd_rx.try_recv() {
                            if let Cmd::Line(ref x) = c {
                                if x.get("op").and_then(|o| o.as_str()) == Some("cancel") {
                                    cancelled = true;
                                    continue;
                                }
                            }
                            deferred.push_back(c);
                        }
                        if cancelled {
                            break;
                        }
                        take(sess.push(b), &mut words);
                    }
                    if cancelled {
                        emit("cancelled", json!({ "op": "decode", "path": path }));
                        continue;
                    }
                    take(sess.finish(), &mut words);
                    let raw = text_of(&words);
                    emit("decoded", json!({ "path": path, "raw": raw, "decodeMs": t.elapsed().as_millis() as u64, "confidence": Value::Null, "script": script(&raw) }));
                }
                "cancel" => match feed.as_ref() {
                    Some(f) => {
                        // Stop the feed and drop the audio it already queued, so the engine is free at once.
                        f.cancel.store(true, Ordering::Relaxed);
                        let mut n = 0u64;
                        while let Ok(m) = audio_rx.try_recv() {
                            match m {
                                AudioMsg::Block(..) => n += 1,
                                other => {
                                    deferred_audio.push_back(other);
                                    break;
                                }
                            }
                        }
                        let _ = n;
                        rec.discard();
                    }
                    None => emit("cancelled", json!({ "op": Value::Null, "path": Value::Null })),
                },
                "test_stall" if test => {
                    let ms = v.get("ms").and_then(|x| x.as_f64()).unwrap_or(5000.0);
                    stall.store(true, Ordering::Relaxed);
                    stall_until = now_ms() + ms;
                }
                "shutdown" => {
                    close_mic(&mut mic);
                    std::process::exit(0);
                }
                other => err(&format!("Unknown op {other}"), "command", Some(other), false, json!({})),
            }
        }

        if stall_until > 0.0 && now_ms() > stall_until {
            stall.store(false, Ordering::Relaxed);
            stall_until = 0.0;
        }

        let next = match deferred_audio.pop_front() {
            Some(m) => Ok(m),
            None => audio_rx.recv_timeout(Duration::from_millis(20)),
        };
        match next {
            Ok(AudioMsg::Block(mut b, at)) => {
                last_block = now_ms();
                let live = rec.source == "microphone";
                if live && !muted {
                    if b.iter().all(|v| *v == 0.0) {
                        let z = *zero_since.get_or_insert(last_block);
                        if !zero_told && last_block - z >= ZERO_MS {
                            zero_told = true;
                            err("The microphone is sending only silence. Windows may have microphone access turned off, or the microphone is muted in Windows.", "microphone", None, false, json!({ "silence": true }));
                        }
                    } else {
                        zero_since = None;
                    }
                }
                if paused.is_some() {
                    continue;
                }
                if muted {
                    b.iter_mut().for_each(|v| *v = 0.0);
                }
                if rec.source != "file" && now_ms() - last_level > 100.0 {
                    emit("level", json!({ "value": ((audio::rms(&b) * 9.0).min(1.0) * 1000.0).round() / 1000.0 }));
                    last_level = now_ms();
                }
                rec.push(&b, at);
            }
            Ok(AudioMsg::FeedEnd { label, cancelled, blocks, paths }) => {
                if cancelled {
                    rec.discard();
                } else {
                    rec.finish("end");
                }
                let d = dropped.swap(0, Ordering::Relaxed);
                dropped_total += d;
                if let Some(mut f) = feed.take() {
                    if let Some(t) = f.thread.take() {
                        let _ = t.join();
                    }
                    if cancelled {
                        emit("cancelled", json!({ "op": f.kind, "path": f.path }));
                    }
                    if f.kind == "replay" {
                        emit("replay_done", json!({ "path": label, "paths": paths, "blocks": blocks, "dropped": d, "queueMax": QUEUE_MAX, "cancelled": cancelled }));
                    } else {
                        emit("file_done", json!({ "path": label, "cancelled": cancelled }));
                    }
                }
                rec.source = "microphone";
            }
            Ok(AudioMsg::Failed(e)) => {
                last_error = json!({ "message": e, "stage": "microphone", "t": now_ms() });
                last_block = now_ms() - MIC_SILENT_MS - 1.0; // handled as a lost device below
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }

        // A microphone that stopped delivering audio: look for it (or the fallback choice) for MIC_WAIT_MS.
        if mic.is_some() && now_ms() - last_block > MIC_SILENT_MS {
            let name = mic.as_ref().map(|m| m.info.name.clone()).unwrap_or_default();
            err(&format!("The microphone stopped sending audio ({name}); looking for it for {} s.", MIC_WAIT_MS / 1000.0), "microphone", None, false, json!({ "waiting": true }));
            close_mic(&mut mic);
            rec.finish("lost");
            let deadline = now_ms() + MIC_WAIT_MS;
            let mut back = false;
            while now_ms() < deadline && !back {
                if stall.load(Ordering::Relaxed) && now_ms() > stall_until {
                    stall.store(false, Ordering::Relaxed);
                    stall_until = 0.0;
                }
                if !stall.load(Ordering::Relaxed) {
                    if let Ok(m) = Mic::open(&want_device, audio_tx.clone(), dropped.clone(), stall.clone(), *T0.get().unwrap()) {
                        let wait = Instant::now();
                        // It counts as back only once it delivers audio.
                        while wait.elapsed() < Duration::from_millis(1500) {
                            if let Ok(AudioMsg::Block(..)) = audio_rx.recv_timeout(Duration::from_millis(100)) {
                                back = true;
                                break;
                            }
                        }
                        if back {
                            emit("listening", json!({ "device": m.info.name, "index": m.info.index, "rate": m.input_rate, "listen": rec.mode.name(), "reopened": true }));
                            mic = Some(m);
                            last_block = now_ms();
                            break;
                        }
                        m.close();
                    }
                }
                std::thread::sleep(Duration::from_millis(1000));
            }
            if !back {
                err(&format!("The microphone stopped sending audio ({name}); it may have been unplugged or turned off."), "microphone", None, false, json!({}));
                listening_since = None;
                emit("stopped", json!({}));
            }
        }
    }
}
