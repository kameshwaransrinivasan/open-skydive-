//! Microphone capture (WASAPI through cpal) and resampling to the recognizer's 16 kHz mono f32.
//!
//! A cpal stream is not `Send`, so each open microphone lives on its own thread, which owns the stream and ends when
//! told to (or when the device fails). Audio leaves that thread as 50 ms blocks of 16 kHz samples through a bounded
//! queue: when the recognizer falls behind, blocks are dropped and counted instead of growing memory without bound.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, SyncSender, TrySendError};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const RATE: u32 = 16_000;
pub const BLOCK: usize = 800; // 50 ms at 16 kHz
pub const QUEUE_MAX: usize = 200; // 10 s of blocks

/// Something that reaches the recognizer's worker from the audio side.
pub enum AudioMsg {
    /// One 50 ms block of 16 kHz mono audio, with the time (ms since the sidecar started) it arrived.
    Block(Vec<f32>, f64),
    /// The device reported an error (unplugged, disabled, taken by another program).
    Failed(String),
    /// A file or replay feed has pushed its last block (or was cancelled).
    FeedEnd { label: String, cancelled: bool, blocks: u64, paths: usize },
}

#[derive(Clone)]
pub struct DeviceInfo {
    pub index: usize,
    pub name: String,
}

pub fn input_devices() -> Vec<DeviceInfo> {
    let host = cpal::default_host();
    match host.input_devices() {
        Ok(list) => list
            .enumerate()
            .map(|(index, d)| DeviceInfo { index, name: d.description().map(|x| x.name().to_string()).unwrap_or_else(|_| format!("input {index}")) })
            .collect(),
        Err(_) => Vec::new(),
    }
}

/// Picks a device: an index, a name fragment (case-insensitive), or "" for the Windows default input.
fn pick(want: &str) -> Result<(cpal::Device, DeviceInfo), String> {
    let host = cpal::default_host();
    let want = want.trim();
    let devices: Vec<cpal::Device> = host.input_devices().map_err(|e| format!("No microphones could be listed: {e}"))?.collect();
    let name_of = |i: usize, d: &cpal::Device| d.description().map(|x| x.name().to_string()).unwrap_or_else(|_| format!("input {i}"));
    if !want.is_empty() {
        if let Ok(i) = want.parse::<usize>() {
            if let Some(d) = devices.get(i) {
                return Ok((d.clone(), DeviceInfo { index: i, name: name_of(i, d) }));
            }
        }
        let w = want.to_lowercase();
        for (i, d) in devices.iter().enumerate() {
            let n = name_of(i, d);
            if n.to_lowercase().contains(&w) {
                return Ok((d.clone(), DeviceInfo { index: i, name: n }));
            }
        }
    }
    let d = host.default_input_device().ok_or_else(|| "There is no microphone. Connect one, or turn it on in Windows Sound settings.".to_string())?;
    let n = d.description().map(|x| x.name().to_string()).unwrap_or_default();
    let i = devices.iter().position(|x| x.description().map(|y| y.name().to_string()).unwrap_or_default() == n).unwrap_or(0);
    Ok((d, DeviceInfo { index: i, name: n }))
}

/// Converts any input rate to 16 kHz: a Kaiser-windowed sinc low-pass at the input rate, then cubic interpolation at
/// the output instants. Stateful, so block boundaries leave no clicks or gaps.
pub struct Resampler {
    step: f64,  // input samples per output sample
    pos: f64,   // position of the next output sample in `hist` coordinates
    taps: Vec<f32>,
    hist: Vec<f32>, // low-passed input not yet consumed (plus 3 samples of context for the interpolator)
    raw: Vec<f32>,  // raw input tail needed by the FIR
}

impl Resampler {
    pub fn new(input_rate: u32) -> Resampler {
        let step = input_rate as f64 / RATE as f64;
        let taps = if input_rate > RATE { lowpass(input_rate, 7_400.0, 96) } else { vec![1.0] };
        Resampler { step, pos: 1.0, raw: vec![0.0; taps.len() - 1], taps, hist: vec![0.0; 1] }
    }
    pub fn push(&mut self, x: &[f32], out: &mut Vec<f32>) {
        // FIR low-pass.
        let n = self.taps.len();
        self.raw.extend_from_slice(x);
        let produced = self.raw.len().saturating_sub(n - 1);
        for i in 0..produced {
            let w = &self.raw[i..i + n];
            let mut acc = 0.0f32;
            for k in 0..n {
                acc += w[k] * self.taps[k];
            }
            self.hist.push(acc);
        }
        self.raw.drain(..produced);
        // Cubic (Catmull-Rom) interpolation at every output instant that has two samples on each side.
        while self.pos + 2.0 < self.hist.len() as f64 {
            let i = self.pos.floor() as usize;
            let t = (self.pos - i as f64) as f32;
            let (p0, p1, p2, p3) = (self.hist[i - 1], self.hist[i], self.hist[i + 1], self.hist[i + 2]);
            let v = p1 + 0.5 * t * (p2 - p0 + t * (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3 + t * (3.0 * (p1 - p2) + p3 - p0)));
            out.push(v);
            self.pos += self.step;
        }
        // Keep one sample before the next read position.
        let keep_from = (self.pos.floor() as usize).saturating_sub(1);
        if keep_from > 0 {
            self.hist.drain(..keep_from);
            self.pos -= keep_from as f64;
        }
    }
}

fn lowpass(rate: u32, cutoff: f64, len: usize) -> Vec<f32> {
    let fc = cutoff / rate as f64;
    let beta = 8.6f64;
    let m = (len - 1) as f64;
    let i0 = |x: f64| {
        let (mut s, mut t) = (1.0f64, 1.0f64);
        for k in 1..30 {
            t *= (x / 2.0) / k as f64;
            s += t * t;
        }
        s
    };
    let mut h: Vec<f64> = (0..len)
        .map(|n| {
            let x = n as f64 - m / 2.0;
            let sinc = if x == 0.0 { 2.0 * fc } else { (2.0 * std::f64::consts::PI * fc * x).sin() / (std::f64::consts::PI * x) };
            let r = 2.0 * n as f64 / m - 1.0;
            sinc * i0(beta * (1.0 - r * r).max(0.0).sqrt()) / i0(beta)
        })
        .collect();
    let sum: f64 = h.iter().sum();
    for v in h.iter_mut() {
        *v /= sum;
    }
    h.into_iter().map(|v| v as f32).collect()
}

static FAKE_OPENS: AtomicU64 = AtomicU64::new(0);

/// An open microphone. Dropping it (or `close`) stops the capture thread.
pub struct Mic {
    pub info: DeviceInfo,
    pub input_rate: u32,
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Mic {
    /// Test device (only with SPIDY_ASR_TEST=1; no microphone is opened). "replug": the first open delivers 1 s and then
    /// nothing, as when a device is unplugged; later opens deliver again. "gone": the same, but later opens fail. "zeros":
    /// exact digital silence, as with Windows microphone access off.
    fn fake(kind: &str, tx: SyncSender<AudioMsg>, t0: Instant) -> Result<Mic, String> {
        let n = FAKE_OPENS.fetch_add(1, Ordering::SeqCst);
        if kind == "gone" && n > 0 {
            return Err("The microphone Fake Microphone (Realtek test) is not connected.".into());
        }
        if !["replug", "gone", "zeros"].contains(&kind) {
            return Err(format!("Unknown fake microphone {kind}"));
        }
        let stop = Arc::new(AtomicBool::new(false));
        let (stop2, kind2) = (stop.clone(), kind.to_string());
        let thread = std::thread::spawn(move || {
            let start = Instant::now();
            let mut k = 0u64;
            while !stop2.load(Ordering::Relaxed) {
                let due = Duration::from_millis(50 * (k + 1));
                if let Some(w) = due.checked_sub(start.elapsed()) {
                    std::thread::sleep(w);
                }
                k += 1;
                let unplugged = (kind2 == "replug" || kind2 == "gone") && n == 0 && k > 20;
                if unplugged {
                    continue;
                }
                let b: Vec<f32> = if kind2 == "zeros" { vec![0.0; BLOCK] } else { (0..BLOCK).map(|i| 0.01 * ((i as f32) * 0.3).sin()).collect() };
                let _ = tx.try_send(AudioMsg::Block(b, t0.elapsed().as_secs_f64() * 1000.0));
            }
        });
        Ok(Mic { info: DeviceInfo { index: 0, name: "Fake Microphone (Realtek test)".into() }, input_rate: RATE, stop, thread: Some(thread) })
    }
    /// Opens `want` and starts delivering blocks to `tx`. `dropped` counts blocks lost to backpressure;
    /// `stall` (tests only) makes the callback deliver nothing, as when a device is unplugged.
    pub fn open(want: &str, tx: SyncSender<AudioMsg>, dropped: Arc<AtomicU64>, stall: Arc<AtomicBool>, t0: Instant) -> Result<Mic, String> {
        if let Some(kind) = want.strip_prefix("fake:") {
            if std::env::var("SPIDY_ASR_TEST").as_deref() == Ok("1") {
                return Mic::fake(kind, tx, t0);
            }
        }
        let (dev, info) = pick(want)?;
        let cfg = dev.default_input_config().map_err(|e| format!("The microphone {} could not be opened: {e}", info.name))?;
        let rate = cfg.sample_rate();
        let channels = cfg.channels() as usize;
        let format = cfg.sample_format();
        let stop = Arc::new(AtomicBool::new(false));
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();
        let stop2 = stop.clone();
        let name = info.name.clone();
        let thread = std::thread::Builder::new()
            .name("spidy-asr-mic".into())
            .spawn(move || {
                let mut rs = Resampler::new(rate);
                let mut pending: Vec<f32> = Vec::with_capacity(BLOCK * 2);
                let tx_err = tx.clone();
                let mut deliver = move |mono: &[f32]| {
                    if stall.load(Ordering::Relaxed) {
                        return;
                    }
                    rs.push(mono, &mut pending);
                    while pending.len() >= BLOCK {
                        let b: Vec<f32> = pending.drain(..BLOCK).collect();
                        let at = t0.elapsed().as_secs_f64() * 1000.0;
                        if let Err(TrySendError::Full(_)) = tx.try_send(AudioMsg::Block(b, at)) {
                            dropped.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                };
                let err_name = name.clone();
                let on_err = move |e: cpal::Error| {
                    let _ = tx_err.try_send(AudioMsg::Failed(format!("The microphone {err_name} failed: {e}")));
                };
                let config = cpal::StreamConfig { channels: channels as u16, sample_rate: rate, buffer_size: cpal::BufferSize::Default };
                let stream = match format {
                    cpal::SampleFormat::F32 => dev.build_input_stream::<f32, _, _>(
                        config,
                        move |d: &[f32], _: &cpal::InputCallbackInfo| {
                            let mono: Vec<f32> = d.chunks(channels).map(|c| c.iter().sum::<f32>() / channels as f32).collect();
                            deliver(&mono)
                        },
                        on_err,
                        None,
                    ),
                    cpal::SampleFormat::I16 => dev.build_input_stream::<i16, _, _>(
                        config,
                        move |d: &[i16], _: &cpal::InputCallbackInfo| {
                            let mono: Vec<f32> = d.chunks(channels).map(|c| c.iter().map(|&s| s as f32 / 32768.0).sum::<f32>() / channels as f32).collect();
                            deliver(&mono)
                        },
                        on_err,
                        None,
                    ),
                    cpal::SampleFormat::I32 => dev.build_input_stream::<i32, _, _>(
                        config,
                        move |d: &[i32], _: &cpal::InputCallbackInfo| {
                            let mono: Vec<f32> = d.chunks(channels).map(|c| c.iter().map(|&s| s as f32 / 2147483648.0).sum::<f32>() / channels as f32).collect();
                            deliver(&mono)
                        },
                        on_err,
                        None,
                    ),
                    other => {
                        let _ = ready_tx.send(Err(format!("The microphone {name} uses an unsupported sample format ({other:?}).")));
                        return;
                    }
                };
                let stream = match stream {
                    Ok(s) => s,
                    Err(e) => {
                        let _ = ready_tx.send(Err(format!("The microphone {name} could not be opened: {e}. Windows may have microphone access turned off for desktop apps.")));
                        return;
                    }
                };
                if let Err(e) = stream.play() {
                    let _ = ready_tx.send(Err(format!("The microphone {name} could not start: {e}")));
                    return;
                }
                let _ = ready_tx.send(Ok(()));
                while !stop2.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(50));
                }
                drop(stream);
            })
            .map_err(|e| e.to_string())?;
        match ready_rx.recv_timeout(Duration::from_secs(10)) {
            Ok(Ok(())) => Ok(Mic { info, input_rate: rate, stop, thread: Some(thread) }),
            Ok(Err(e)) => {
                let _ = thread.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Relaxed);
                Err("The microphone did not start within 10 s.".into())
            }
        }
    }
    pub fn close(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for Mic {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// Reads a WAV file as 16 kHz mono f32 (any rate, 8/16/24/32-bit integer or float, any channel count).
pub fn read_wav(path: &str) -> Result<Vec<f32>, String> {
    let mut r = hound::WavReader::open(path).map_err(|e| format!("{path}: {e}"))?;
    let spec = r.spec();
    let ch = spec.channels.max(1) as usize;
    let raw: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Float => r.samples::<f32>().collect::<Result<_, _>>().map_err(|e| e.to_string())?,
        hound::SampleFormat::Int => {
            let scale = (1u64 << (spec.bits_per_sample.max(1) - 1)) as f32;
            r.samples::<i32>().map(|s| s.map(|v| v as f32 / scale)).collect::<Result<_, _>>().map_err(|e| e.to_string())?
        }
    };
    let mono: Vec<f32> = raw.chunks(ch).map(|c| c.iter().sum::<f32>() / ch as f32).collect();
    if spec.sample_rate == RATE {
        return Ok(mono);
    }
    let mut rs = Resampler::new(spec.sample_rate);
    let mut out = Vec::with_capacity(mono.len() * RATE as usize / spec.sample_rate as usize + BLOCK);
    rs.push(&mono, &mut out);
    rs.push(&vec![0.0; 256], &mut out); // flush the filter delay
    Ok(out)
}

/// RMS of a block, 0..1.
pub fn rms(b: &[f32]) -> f32 {
    if b.is_empty() {
        return 0.0;
    }
    (b.iter().map(|v| v * v).sum::<f32>() / b.len() as f32).sqrt()
}

#[allow(dead_code)]
pub fn drain(rx: &Receiver<AudioMsg>) {
    while rx.try_recv().is_ok() {}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resampler_keeps_a_tone_and_rate() {
        // 1 s of a 440 Hz tone at 48 kHz, pushed in odd-sized pieces, becomes 1 s at 16 kHz with the same frequency.
        let x: Vec<f32> = (0..48_000).map(|n| (2.0 * std::f32::consts::PI * 440.0 * n as f32 / 48_000.0).sin() * 0.5).collect();
        let mut rs = Resampler::new(48_000);
        let mut out = Vec::new();
        for c in x.chunks(441) {
            rs.push(c, &mut out);
        }
        assert!((out.len() as i64 - 16_000).abs() < 80, "len {}", out.len());
        let crossings = out.windows(2).skip(400).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count();
        assert!((crossings as i64 - 440 * (out.len() as i64 - 400) / 16_000).abs() <= 3, "crossings {crossings}");
        let amp = rms(&out[400..]);
        assert!((amp - 0.5 / 2f32.sqrt()).abs() < 0.02, "rms {amp}");
    }
    #[test]
    fn resampler_removes_what_16k_cannot_hold() {
        // A 12 kHz tone (above the 8 kHz Nyquist of 16 kHz audio) must not fold back as a loud alias.
        let x: Vec<f32> = (0..48_000).map(|n| (2.0 * std::f32::consts::PI * 12_000.0 * n as f32 / 48_000.0).sin() * 0.5).collect();
        let mut rs = Resampler::new(48_000);
        let mut out = Vec::new();
        rs.push(&x, &mut out);
        assert!(rms(&out[400..]) < 0.01, "alias rms {}", rms(&out[400..]));
    }
    #[test]
    fn resampler_handles_44100() {
        let x = vec![0.25f32; 44_100];
        let mut rs = Resampler::new(44_100);
        let mut out = Vec::new();
        for c in x.chunks(1000) {
            rs.push(c, &mut out);
        }
        assert!((out.len() as i64 - 16_000).abs() < 80);
        assert!((out[8000] - 0.25).abs() < 0.01);
    }
}
