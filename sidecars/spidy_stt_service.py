"""SPIDY COMPUTER speech service: Parakeet Tamil Kili INT8 (ONNX, CPU) + SPIDY Tanglish Normalizer.

The engine workspace (SPIDY_STT_ROOT, default C:\\SPIDY-STT; the older copy at G:\\My Drive\\SPIDY-STT also works) is
used read-only and unmodified: this file imports its Kili inference code (kili.infer.onnx_run) and its normalizer
(spidy_normalizer). Nothing is copied, retrained or written there.

Recognition is CHUNKED ROLLING-WINDOW inference. It is not native streaming: the Kili encoder is stateless (its ONNX
export has no cache inputs), so every step re-encodes a bounded window of audio. Only the TDT decoder's state
(prediction-network LSTM state, last label, duration overshoot) is carried from step to step.

Pipeline (one process; an audio callback thread and one worker thread that does VAD and inference in order):
    WASAPI microphone (Realtek preferred, 48 kHz mono int16, 50 ms blocks, raw: no gain, no normalisation)
      -> bounded queue (drops when full, never blocks the audio thread; drops are counted, see health)
      -> energy VAD: 400 ms pre-roll, 90 ms to start, END_MS (default 550) of quiet to end, MAX_S maximum
      -> every STEP_S (1 s) of new audio: encode LEFT_S (6 s) back + the new audio, the last RIGHT_S (2 s) of it
         being look-ahead (window <= ~9 s, so memory stays bounded)
           committed: frames older than the look-ahead, decoded once with the carried decoder state. Their tokens
                      carry encoder-frame times, so no word is ever emitted twice and chunk edges need no text merge.
           tentative: the look-ahead frames, decoded from a COPY of the decoder state; replaced at every step
      -> end of speech: one full offline decode of the utterance (<= FINAL_CAP_S) is the authoritative final; longer
         utterances finish the rolling decode instead. If the final disagrees with words already committed, a
         revision event says so.
      -> SPIDY Tanglish Normalizer: raw and normalized text are always kept apart.

Listening modes (start {"mode": ...} or the mode op; one microphone stream either way, switching never reopens it):
    command  every utterance gets rolling partials/commits and a final (the default).
    wake     the same VAD-gated path, so the model runs only while someone speaks; rolling steps run only for the
             first WAKE_STEP_S (default 3 s) of each utterance (enough to see a wake phrase early), then only the final.
             There is no wake-word engine: the app spots "Spidy" / "Hey Spidy" in these TRANSCRIPTS, and the words after
             the wake phrase are in the same utterance. Switching to command mid-utterance resumes partials at once.
    Every listening/speaking/partial/commit/revision/final/discarded event carries listen: the listening mode when it
    was emitted (final.mode stays the decode kind, as before).

Protocol: JSON Lines. Commands on stdin, events on stdout, logs on stderr. Every event carries t (ms, monotonic).
  in : {"op":"start","device":"Realtek","endMs":550,"mode":"command"|"wake"} | {"op":"stop"}
       {"op":"mode","mode":"wake"|"command"}       switch the listening mode in place
       {"op":"mute","on":true}                     the model hears silence; an utterance in progress ends normally
       {"op":"pause","discard":false} | {"op":"resume"}
                                                   paused: microphone audio is dropped before the VAD. An utterance in
                                                   progress is finalized (or, with discard, dropped: event discarded)
       {"op":"health"} | {"op":"devices"} | {"op":"stats"}
       {"op":"file","path":"x.wav","realtime":false,"mode":"command"} | {"op":"decode","path":"x.wav"}
       {"op":"replay","paths":["a.wav",...],"speed":1.0,"gapMs":1000,"mode":"wake","endMs":550}
                                                   TEST HARNESS: the recordings, joined in memory with gapMs of silence,
                                                   are pushed at speed x real time into the SAME bounded queue and worker
                                                   the microphone uses (pause, mute, drops, queue depth and health behave
                                                   as live). Events carry source "replay"; the device is never opened.
       {"op":"cancel"}                             stop the file/decode/replay in flight (see cancelled)
       {"op":"shutdown"}
  out: ready, devices, listening, level, speaking, partial, commit, revision, final, timing, stopped, muted, paused,
       mode, discarded, health, file_done, replay_done, decoded, cancelled, stats, error
    partial  {utt, seq, committed, tentative, normalized, at, listen} committed/tentative are raw text
    commit   {utt, seq, words:[{w,start,end}], raw, normalized, listen} only words not committed before
    revision {utt, before, after, listen}                              final differs from committed words
    final    {utt, raw, normalized, corrections, requiresConfirmation, words, audioMs, decodeMs, at,
              mode ('full'|'rolling'|'too-short'), listen, confidence, script}
    mode     {listen}                                                  answer to the mode op
    discarded {utt, audioMs, listen}                                   pause with discard dropped this utterance
    timing   {utt, seq, stepMs, encodeMs, audioMs, lagMs}            lagMs: now minus arrival of the newest audio used
    confidence {mean, min, tokens, kind:"greedy-token-softmax"} | null
             softmax probability of each token the greedy TDT decoder chose, taken from the decoder's own joint logits
             (read through a pass-through wrapper; the engine code is not changed). Not calibrated: a ranking signal
             only. null when no token was emitted or the final came from the rolling decode.
    script   {tamil, latin, other, tamilShare, label:"tamil"|"latin"|"mixed"|"none", basis:"word-script-estimate"}
             counts words by writing system. A SCRIPT estimate, not language identification: romanized Tamil
             ("open pannu") counts as Latin.
    health   {loaded, listening, listen, paused, muted, device, index, rssMb, lastError, queueDepth, queueMax,
              droppedBlocks, droppedTotal, busy, utterance, uptimeMs, listeningMs, cpuS}
             cpuS: CPU seconds used by this process so far (all threads), to measure CPU load between two health calls
    replay_done {paths, blocks, dropped, queueMax, cancelled}          end of a replay
    cancelled {op:"file"|"decode"|"replay"|null, path}                         op null: nothing was in flight
  at = ms of utterance audio covered. Word times (start, end) are seconds from the utterance start (pre-roll included).

Privacy: audio lives in memory only and is dropped when its utterance ends. Nothing is written to disk; the file and
decode ops only read a recording (tests). Nothing is sent anywhere.
"""
from __future__ import annotations

import json
import os
import queue
import sys
import threading
import time
import unicodedata
from pathlib import Path

ROOT = Path(os.environ.get("SPIDY_STT_ROOT", r"C:\SPIDY-STT"))
sys.path.insert(0, str(ROOT / "third_party" / "parakeet-tamil-kili"))
sys.path.insert(0, str(ROOT / "scripts"))

import numpy as np  # noqa: E402

MODEL_DIR = ROOT / "models" / "parakeet_kili" / "onnx"
CAPTURE_RATE, MODEL_RATE, BLOCK = 48000, 16000, 2400  # 50 ms blocks
RATIO = CAPTURE_RATE // MODEL_RATE  # 3
HOP16 = 1280  # 16 kHz samples per encoder frame (10 ms hop x 8 subsampling)
HOP48 = HOP16 * RATIO
FRAME_MS = 80
QUEUE_MAX = 200  # 10 s of 50 ms blocks
MODES = ("command", "wake")


def _env_f(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, default))
    except ValueError:
        return default


THREADS = max(1, min(4, int(_env_f("SPIDY_STT_THREADS", 4))))
END_MS = int(_env_f("SPIDY_STT_END_MS", 550))
STEP_S = _env_f("SPIDY_STT_STEP_S", 1.0)
LEFT_S = _env_f("SPIDY_STT_LEFT_S", 6.0)
RIGHT_S = _env_f("SPIDY_STT_RIGHT_S", 2.0)
FINAL_CAP_S = _env_f("SPIDY_STT_FINAL_CAP_S", 20.0)
MAX_S = _env_f("SPIDY_STT_MAX_S", 30.0)
WAKE_STEP_S = _env_f("SPIDY_STT_WAKE_STEP_S", 3.0)
MIC_SILENT_S = _env_f("SPIDY_STT_MIC_SILENT_S", 3.0)  # no audio block for this long while listening = device lost
# Voice round V2 (Skydive "Wait for the default microphone", FreshMicrophoneRequired): after the device is lost, look for
# it again (the device list is re-read) for this long before giving up.
MIC_WAIT_S = _env_f("SPIDY_STT_MIC_WAIT_S", 10.0)
# Voice round V1 (Skydive "Microphone access is off"): a real microphone never sends exact zeros for seconds; Windows does
# when microphone access is turned off for desktop apps, or the input is muted in Windows.
ZERO_S = _env_f("SPIDY_STT_ZERO_S", 4.0)
MIN_UTT_S = 0.35
GREEDY_SLICE = 25  # frames (2 s) per greedy slice in cancellable decodes

STEP_F = max(1, round(STEP_S * 1000 / FRAME_MS))
LEFT_F = max(0, round(LEFT_S * 1000 / FRAME_MS))
RIGHT_F = max(0, round(RIGHT_S * 1000 / FRAME_MS))

_out_lock = threading.Lock()
_T0 = time.monotonic()
_last_error: dict | None = None


def now_ms() -> float:
    return (time.monotonic() - _T0) * 1000


def emit(kind: str, **data) -> None:
    global _last_error
    if kind == "error":
        _last_error = {"message": str(data.get("message", ""))[:400], "stage": data.get("stage"), "t": round(now_ms(), 1)}
    with _out_lock:
        sys.stdout.write(json.dumps({"type": kind, "t": round(now_ms(), 1), **data}, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def log(msg: str) -> None:
    sys.stderr.write(f"[spidy-stt] {msg}\n")
    sys.stderr.flush()


class Cancelled(Exception):
    pass


def resample(x48: np.ndarray) -> np.ndarray:
    from scipy.signal import resample_poly
    return resample_poly(x48.astype(np.float32) / 32768.0, 1, RATIO).astype(np.float32)


def plain(s: str) -> str:
    """Lower case, letters and digits only: for comparing transcripts without punctuation or case."""
    return " ".join("".join(c if unicodedata.category(c)[0] in "LMN" else " " for c in s.lower()).split())


def script_estimate(text: str) -> dict:
    """Words counted by writing system (Tamil block U+0B80-U+0BFF vs Latin letters). Not language identification."""
    tamil = latin = other = 0
    for word in text.split():
        ta = sum(1 for c in word if "\u0b80" <= c <= "\u0bff")
        la = sum(1 for c in word if c.isascii() and c.isalpha())
        if not ta and not la:
            if any(unicodedata.category(c)[0] == "L" for c in word):
                other += 1
            continue
        if ta >= la:
            tamil += 1
        else:
            latin += 1
    n = tamil + latin
    share = round(tamil / n, 3) if n else 0.0
    label = "none" if not n else "tamil" if share >= 0.8 else "latin" if share <= 0.2 else "mixed"
    return {"tamil": tamil, "latin": latin, "other": other, "tamilShare": share, "label": label,
            "basis": "word-script-estimate"}


class ScoredDecoder:
    """Pass-through wrapper around Kili's decoder: same joint and prediction calls, same results. It only remembers the
    last joint output so that, when tdt_greedy emits a label (and therefore calls pred with it), the softmax probability
    of that label among the token logits can be recorded. The engine code is not modified."""

    def __init__(self, dec, blank: int):
        self.dec, self.v1, self.last, self.probs = dec, blank + 1, None, []

    def init_state(self, blank: int):
        return self.dec.init_state(blank)

    def joint(self, f_t, g):
        self.last = self.dec.joint(f_t, g)
        return self.last

    def pred(self, label: int, state):
        if self.last is not None:
            lo = np.asarray(self.last[:self.v1], dtype=np.float64)
            m = lo.max()
            self.probs.append(float(np.exp(lo[label] - m) / np.exp(lo - m).sum()))
        return self.dec.pred(label, state)


def confidence_of(probs: list[float]) -> dict | None:
    if not probs:
        return None
    return {"mean": round(float(np.mean(probs)), 4), "min": round(float(np.min(probs)), 4), "tokens": len(probs),
            "kind": "greedy-token-softmax"}


class Vad:
    """Adaptive energy VAD: 400 ms pre-roll, 90 ms of sound to start, end_ms of quiet to end."""

    def __init__(self, end_ms: int, max_s: float):
        self.end_ms, self.max_n = end_ms, int(max_s * CAPTURE_RATE)
        self.floor, self.pre, self.quiet, self.loud, self.speaking, self.n = 0.004, [], 0.0, 0.0, False, 0

    def push(self, block: np.ndarray):
        """Returns (level, event, blocks for the utterance). event: None | 'started' | 'ended'."""
        ms = len(block) / CAPTURE_RATE * 1000
        level = float(np.sqrt(np.mean((block.astype(np.float32) / 32768.0) ** 2))) if len(block) else 0.0
        on = level > max(0.01, self.floor * 3.2)
        if not self.speaking:
            if not on:
                self.floor = self.floor * 0.95 + level * 0.05
                self.loud = 0.0
            else:
                self.loud += ms
            self.pre.append(block)
            while len(self.pre) > int(np.ceil(400 / ms)):
                self.pre.pop(0)
            if self.loud >= 90:
                self.speaking, self.quiet = True, 0.0
                out, self.pre = self.pre, []
                self.n = sum(len(b) for b in out)
                return level, "started", out
            return level, None, []
        self.n += len(block)
        self.quiet = 0.0 if on else self.quiet + ms
        if self.quiet >= self.end_ms or self.n >= self.max_n:
            self.speaking, self.quiet, self.loud, self.n = False, 0.0, 0.0, 0
            return level, "ended", [block]
        return level, None, [block]


class Utterance:
    """One utterance: its audio (memory only), the carried decoder state and what was already emitted."""

    def __init__(self, uid: int, asr, source: str):
        from kili.infer.onnx_run import new_state
        self.uid, self.asr, self.source = uid, asr, source
        self.blocks: list[np.ndarray] = []
        self.arrivals: list[tuple[int, float]] = []  # (48 kHz sample count after the block, arrival ms)
        self.n48 = 0
        self.st = new_state(asr.dec, asr.blank)
        self.tcur = 0  # next frame the committed decode resumes at
        self.c0 = 0  # committed frames end here
        self.last_step_f = 0
        self.seq = 0
        self.emitted: list[tuple[str, float, float]] = []
        self.started_t = now_ms()

    def add(self, block: np.ndarray, arrival: float) -> None:
        self.blocks.append(block)
        self.n48 += len(block)
        self.arrivals.append((self.n48, arrival))

    def audio48(self, a: int = 0, b: int | None = None) -> np.ndarray:
        x = np.concatenate(self.blocks) if self.blocks else np.zeros(0, np.int16)
        if len(self.blocks) > 1:
            self.blocks = [x]  # keep one contiguous buffer
        return x[a:b]

    def arrival_of(self, n48: int) -> float:
        for n, t in self.arrivals:
            if n >= n48:
                return t
        return self.arrivals[-1][1] if self.arrivals else now_ms()

    def window16(self, f0: int, f1: int) -> np.ndarray:
        """16 kHz audio of encoder frames [f0, f1), resampled with a little real audio on each side so the polyphase
        filter has no artificial edge inside the window."""
        pad = 1536  # 48 kHz samples, divisible by 3
        a, b = f0 * HOP48, f1 * HOP48
        pa, pb = min(pad, a), min(pad, max(0, self.n48 - b))
        y = resample(self.audio48(a - pa, b + pb))
        return np.ascontiguousarray(y[pa // RATIO: len(y) - pb // RATIO])

    def drop(self) -> None:
        self.blocks, self.arrivals = [], []


class Service:
    def __init__(self) -> None:
        self.asr = None
        self.normalizer = None
        self.stream = None
        self.blocks: "queue.Queue[tuple[float, np.ndarray] | None]" = queue.Queue(maxsize=QUEUE_MAX)
        self.model_lock = threading.Lock()
        self.muted = False
        self.paused = False
        self.pause_discard = False
        self.mode = "command"
        self.running = False
        self.busy: str | None = None  # 'file' | 'decode' | 'replay' while a recording is being processed
        self.busy_path: str | None = None
        self.cancel = threading.Event()
        self.next_uid = 0
        self.cur_uid: int | None = None
        self.worker: threading.Thread | None = None
        self.device: tuple[int, str] | None = None
        self.dropped = 0  # this listening session
        self.dropped_total = 0
        self.listen_t: float | None = None
        self.end_ms = END_MS
        self.want_device = ""
        self.test_stall_until = 0.0

    # ------------------------------------------------------------------ model
    def load(self) -> None:
        t = time.perf_counter()
        # Load every native library now, on the main thread, before ready: on Windows a DLL loaded by another thread
        # while this one is blocked reading the stdin pipe can deadlock (seen with scipy's BLAS), so nothing may be
        # imported lazily later. Doing it before ready also means the first command after ready is answered at once
        # (from the Google Drive workspace these imports took several seconds).
        import scipy.signal  # noqa: F401
        import soundfile  # noqa: F401
        import sounddevice  # noqa: F401
        from kili.infer.onnx_run import OnnxASR, new_state, tdt_greedy  # noqa: F401
        from spidy_normalizer import TextNormalizer
        enc = MODEL_DIR / "encoder_int8.onnx.data"
        if not enc.is_file() or enc.stat().st_size < 100_000_000:
            raise RuntimeError(f"Parakeet weights missing or a Git LFS pointer: {enc}")
        self.asr = OnnxASR(str(MODEL_DIR), threads=THREADS, precision="int8")
        self.asr.transcribe(np.zeros(MODEL_RATE, dtype=np.float32))  # warm-up
        self.normalizer = TextNormalizer()
        emit("ready", loadMs=round((time.perf_counter() - t) * 1000), threads=THREADS, model=str(MODEL_DIR),
             rssMb=rss_mb(), mode="chunked-rolling-window",
             config={"stepS": STEP_S, "leftS": LEFT_S, "rightS": RIGHT_S, "endMs": END_MS, "finalCapS": FINAL_CAP_S,
                     "maxS": MAX_S, "wakeStepS": WAKE_STEP_S},
             features={"pause": True, "health": True, "cancel": True, "modes": list(MODES),
                       "confidence": "greedy-token-softmax", "script": "word-script-estimate"})

    def normalize(self, raw: str) -> dict:
        if not raw:
            return {"normalized": "", "corrections": [], "requiresConfirmation": False}
        try:
            r = self.normalizer.normalize(raw)
            return {"normalized": r.normalized_text, "corrections": r.to_dict().get("corrections", []),
                    "requiresConfirmation": bool(r.requires_confirmation)}
        except Exception as e:  # noqa: BLE001  raw text is never lost if the normalizer fails
            return {"normalized": raw, "corrections": [{"error": str(e)}], "requiresConfirmation": True}

    def decode_scored(self, x16: np.ndarray, cancel: threading.Event | None = None):
        """The same computation as Kili's decode_offline (encode the whole audio, greedy TDT from frame 0), with token
        probabilities recorded and the greedy loop run in slices so a cancel takes effect between slices.
        Returns (text, words, confidence)."""
        from kili.infer.onnx_run import new_state, tdt_greedy
        asr = self.asr
        if cancel is not None and cancel.is_set():
            raise Cancelled()
        with self.model_lock:
            f, n = asr.encode(x16)
        sc = ScoredDecoder(asr.dec, asr.blank)
        st = new_state(asr.dec, asr.blank)
        t = 0
        while t < n:
            if cancel is not None and cancel.is_set():
                raise Cancelled()
            t = tdt_greedy(sc, f, t, min(n, t + GREEDY_SLICE), st, asr.blank, asr.durations, asr.max_symbols)
        return asr.text(st["ids"]), asr.words(st["ids"], st["ts"]), confidence_of(sc.probs)

    # ------------------------------------------------------------------ rolling window
    def step(self, u: Utterance, last: bool = False) -> None:
        """One rolling-window step over everything heard so far in the utterance."""
        from kili.infer.onnx_run import tdt_greedy
        asr = self.asr
        t_step = time.perf_counter()
        nf = u.n48 // HOP48 if not last else -(-u.n48 // HOP48)
        if nf <= 0:
            return
        c1 = nf if last else max(u.c0, nf - RIGHT_F)  # commit everything older than the look-ahead
        w0 = max(0, u.c0 - LEFT_F)
        x16 = u.window16(w0, nf)
        if len(x16) < HOP16:
            return
        t_enc = time.perf_counter()
        with self.model_lock:
            f, n = asr.encode(x16)
        enc_ms = (time.perf_counter() - t_enc) * 1000
        end = w0 + n
        st = u.st
        st["f0"] = w0
        if c1 > u.c0 or last:
            u.tcur = tdt_greedy(asr.dec, f, max(u.tcur, w0), min(c1, end) if not last else end, st, asr.blank,
                                asr.durations, asr.max_symbols)
            u.c0 = c1
        # tentative tail from a copy of the decoder state; the committed state is not touched
        tent = {"g": st["g"], "state": st["state"], "ids": [], "ts": [], "f0": w0, "sym": st["sym"]}
        if not last and u.tcur < end:
            tdt_greedy(asr.dec, f, max(u.tcur, w0), end, tent, asr.blank, asr.durations, asr.max_symbols)
        committed = asr.text(st["ids"])
        full = asr.text(st["ids"] + tent["ids"])
        tentative = full[len(committed):].strip() if full.startswith(committed) else asr.text(tent["ids"])
        u.seq += 1
        at = round(min(u.n48, nf * HOP48) / CAPTURE_RATE * 1000)
        # committed words: a word is complete once a later token starts a new word (or the utterance ended)
        words = asr.words(st["ids"], st["ts"])
        done = words if last else words[:-1]
        new = done[len(u.emitted):]
        if new:
            u.emitted.extend(new)
            raw_new = " ".join(w for w, _, _ in new)
            emit("commit", utt=u.uid, seq=u.seq, words=[{"w": w, "start": s, "end": e} for w, s, e in new],
                 raw=raw_new, normalized=self.normalize(raw_new)["normalized"], source=u.source, listen=self.mode)
        if not last:
            emit("partial", utt=u.uid, seq=u.seq, committed=committed, tentative=tentative,
                 normalized=self.normalize(f"{committed} {tentative}".strip())["normalized"], at=at, source=u.source,
                 listen=self.mode)
        step_ms = (time.perf_counter() - t_step) * 1000
        emit("timing", utt=u.uid, seq=u.seq, stepMs=round(step_ms), encodeMs=round(enc_ms),
             audioMs=round(len(x16) / MODEL_RATE * 1000), lagMs=round(now_ms() - u.arrival_of(nf * HOP48)),
             last=last, source=u.source)
        u.last_step_f = nf

    def maybe_step(self, u: Utterance) -> None:
        if self.mode == "wake" and u.n48 > WAKE_STEP_S * CAPTURE_RATE:
            return  # wake mode: partials only for the start of an utterance, where a wake phrase would be
        if u.n48 // HOP48 - u.last_step_f >= STEP_F:
            self.step(u)

    def finish(self, u: Utterance, cancel: threading.Event | None = None) -> None:
        """End of speech: authoritative final, revision check, then the audio is dropped."""
        dur = u.n48 / CAPTURE_RATE
        if dur < MIN_UTT_S:
            emit("final", utt=u.uid, raw="", normalized="", corrections=[], requiresConfirmation=False, words=[],
                 audioMs=round(dur * 1000), decodeMs=0, at=round(dur * 1000), mode="too-short", listen=self.mode,
                 confidence=None, script=script_estimate(""), source=u.source)
            u.drop()
            return
        t = time.perf_counter()
        conf = None
        try:
            if dur <= FINAL_CAP_S:
                raw, ws, conf = self.decode_scored(resample(u.audio48()), cancel)
                kind = "full"
            else:  # too long for one dense pass: finish the rolling decode instead
                self.step(u, last=True)
                raw, ws = self.asr.text(u.st["ids"]), u.emitted
                kind = "rolling"
        except Cancelled:
            u.drop()
            raise
        dec_ms = round((time.perf_counter() - t) * 1000)
        if kind == "full" and u.emitted:
            cut = u.emitted[-1][2]
            before = " ".join(w for w, _, _ in u.emitted)
            after = " ".join(w for w, s, e in ws if (s + e) / 2 < cut)
            if plain(before) != plain(after):
                emit("revision", utt=u.uid, before=before, after=after, source=u.source, listen=self.mode)
        n = self.normalize(raw)
        emit("final", utt=u.uid, raw=raw, normalized=n["normalized"], corrections=n["corrections"],
             requiresConfirmation=n["requiresConfirmation"], words=[{"w": w, "start": s, "end": e} for w, s, e in ws],
             audioMs=round(dur * 1000), decodeMs=dec_ms, at=round(dur * 1000), mode=kind, listen=self.mode,
             confidence=conf, script=script_estimate(raw), source=u.source)
        u.drop()  # audio freed

    # ------------------------------------------------------------------ audio path (microphone and file share it)
    def run_path(self, feed, source: str) -> None:
        """feed yields (arrival ms, int16 block). VAD, rolling steps and finals, all on this thread, in order."""
        # "replay" behaves exactly like the microphone (pause, mute, level, the session's end of speech) but can be cancelled
        mic = source in ("microphone", "replay")
        cancel = None if source == "microphone" else self.cancel
        vad, u, last_level = Vad(self.end_ms if mic else END_MS, MAX_S), None, 0.0
        try:
            for arrival, b in feed:
                if cancel is not None and cancel.is_set():
                    raise Cancelled()
                if mic and self.paused:
                    if u is not None:  # pausing ends the utterance in progress
                        if self.pause_discard:
                            emit("discarded", utt=u.uid, audioMs=round(u.n48 / CAPTURE_RATE * 1000), source=source,
                                 listen=self.mode)
                            u.drop()
                        else:
                            self.finish(u)
                        u = None
                        self.cur_uid = None
                    vad = Vad(self.end_ms, MAX_S)
                    continue
                if self.muted and mic:
                    b = np.zeros_like(b)
                level, ev, out = vad.push(b)
                t = now_ms()
                if mic and t - last_level > 100:
                    emit("level", value=round(min(1.0, level * 9), 3))
                    last_level = t
                if ev == "started":
                    self.next_uid += 1
                    u = Utterance(self.next_uid, self.asr, source)
                    self.cur_uid = u.uid
                    emit("speaking", utt=u.uid, source=source, listen=self.mode)
                if u is not None:
                    for blk in out:
                        u.add(blk, arrival)
                    if ev == "ended":
                        self.finish(u, cancel)
                        u, self.cur_uid = None, None
                    else:
                        self.maybe_step(u)
            if u is not None:  # input ended mid-utterance
                self.finish(u, cancel)
        except Cancelled:
            if u is not None:
                u.drop()
            raise
        finally:
            self.cur_uid = None

    def mic_feed(self):
        # A WASAPI capture stream delivers a block every 50 ms, muted or not. When blocks stop arriving while listening, the
        # device was unplugged, disabled or taken away: report it and close the stream instead of waiting forever.
        # Before giving up it waits up to MIC_WAIT_S for a microphone to come back (the same one, or the fallback that
        # pick() chooses), re-reading the device list, and carries on in the same listening session.
        last = time.monotonic()
        zero_since, zero_told = None, False
        while self.running:
            try:
                item = self.blocks.get(timeout=0.3)
            except queue.Empty:
                if self.running and time.monotonic() - last > MIC_SILENT_S:
                    name = self.device[1] if self.device else "the microphone"
                    emit("error", message=f"The microphone stopped sending audio ({name}); looking for it for {MIC_WAIT_S:g} s.",
                         stage="microphone", fatal=False, waiting=True)
                    if self.reopen(MIC_WAIT_S):
                        last, zero_since, zero_told = time.monotonic(), None, False
                        continue
                    if not self.running:
                        return
                    emit("error", message=f"The microphone stopped sending audio ({name}); it may have been unplugged or turned off.",
                         stage="microphone", fatal=False)
                    threading.Thread(target=self.stop, daemon=True).start()
                    return
                continue
            if item is None:
                return
            last = time.monotonic()
            # Exact digital silence while not muted (SPIDY's own mute zeroes later, in run_path).
            if not self.muted and not np.any(item[1]):
                zero_since = zero_since or last
                if not zero_told and last - zero_since >= ZERO_S:
                    zero_told = True
                    emit("error", message="The microphone is sending only silence. Windows may have microphone access turned off, or the microphone is muted in Windows.",
                         stage="microphone", fatal=False, silence=True)
            else:
                zero_since = None
            yield item

    def open_stream(self, want: str):
        """Opens the capture stream for `want` (name fragment, index or '' for the default choice) into self.blocks."""
        import sounddevice as sd
        idx, name = self.pick(want)
        q = self.blocks

        def cb(indata, frames, t, status):
            if self.test_stall_until and time.monotonic() < self.test_stall_until:
                return  # test hook (SPIDY_STT_TEST=1): the device delivers nothing, as when it is unplugged
            try:
                q.put_nowait((now_ms(), indata[:, 0].copy()))
            except queue.Full:
                self.dropped += 1  # backpressure: drop rather than grow without bound
                self.dropped_total += 1

        stream = sd.InputStream(device=idx, samplerate=CAPTURE_RATE, channels=1, dtype="int16", blocksize=BLOCK,
                                callback=cb)
        stream.start()
        return stream, idx, name

    def reopen(self, wait_s: float) -> bool:
        """Closes the lost stream and tries every second, for up to wait_s, to open a microphone that sends audio."""
        import sounddevice as sd
        deadline = time.monotonic() + wait_s
        while self.running and time.monotonic() < deadline:
            old, self.stream = self.stream, None
            try:
                if old is not None:
                    old.stop()
                    old.close()
            except Exception:  # noqa: BLE001
                pass
            try:
                sd._terminate()  # PortAudio keeps the device list from start-up: re-read it
                sd._initialize()
            except Exception:  # noqa: BLE001
                pass
            try:
                stream, idx, name = self.open_stream(self.want_device)
            except Exception:  # noqa: BLE001
                time.sleep(1.0)
                continue
            if not self.running:
                stream.close()
                return False
            self.stream = stream
            try:
                item = self.blocks.get(timeout=1.5)
            except queue.Empty:
                continue
            if item is None:
                return False
            self.device = (idx, name)
            emit("listening", device=name, index=idx, rate=CAPTURE_RATE, listen=self.mode, reopened=True)
            return True
        return False

    def file_feed(self, path: str, realtime: bool):
        x = read_48k(path)
        x = np.concatenate([np.zeros(CAPTURE_RATE // 2, np.int16), x, np.zeros(int(CAPTURE_RATE * 1.5), np.int16)])
        t0 = time.monotonic()
        for k, i in enumerate(range(0, len(x), BLOCK)):
            if realtime:
                delay = t0 + (k + 1) * BLOCK / CAPTURE_RATE - time.monotonic()
                if delay > 0:
                    time.sleep(delay)
                arrival = (t0 - _T0 + (k + 1) * BLOCK / CAPTURE_RATE) * 1000  # when a microphone would deliver it
            else:
                arrival = now_ms()
            yield arrival, x[i:i + BLOCK]

    def run_file(self, path: str, realtime: bool, mode: str) -> None:
        self.mode = mode
        try:
            self.run_path(self.file_feed(path, realtime), source="file")
            emit("file_done", path=path)
        except Cancelled:
            emit("cancelled", op="file", path=path)
            emit("file_done", path=path, cancelled=True)
        except Exception as e:  # noqa: BLE001
            emit("error", message=str(e), stage="file", path=path)
            emit("file_done", path=path, failed=True)
        finally:
            self.mode = "command"
            self.busy = self.busy_path = None

    def run_replay(self, label: str, paths: list, speed: float, gap_ms: int, mode: str, end_ms) -> None:
        """Test harness for the live path without a microphone: the recordings, joined in memory with gap_ms of silence,
        are pushed at speed x real time by a feeder thread into a fresh bounded queue exactly like the WASAPI callback does
        (put_nowait; a full queue drops the block and counts it), and run_path consumes that queue on this thread."""
        self.mode = mode
        self.end_ms = min(1500, max(300, int(end_ms))) if end_ms else END_MS
        q: "queue.Queue[tuple[float, np.ndarray] | None]" = queue.Queue(maxsize=QUEUE_MAX)
        self.blocks, self.dropped, self.listen_t = q, 0, now_ms()
        pushed = [0]

        def feeder():
            t0, k = time.monotonic(), 0
            try:
                for p in paths:
                    x = read_48k(p)  # memory only; nothing is written
                    for seg in (x, np.zeros(int(CAPTURE_RATE * gap_ms / 1000), np.int16)):
                        for i in range(0, len(seg), BLOCK):
                            if self.cancel.is_set():
                                return
                            k += 1
                            delay = t0 + k * BLOCK / CAPTURE_RATE / speed - time.monotonic()
                            if delay > 0:
                                time.sleep(delay)
                            blk = seg[i:i + BLOCK]
                            if len(blk) < BLOCK:
                                blk = np.pad(blk, (0, BLOCK - len(blk)))
                            try:
                                q.put_nowait((now_ms(), blk))
                                pushed[0] += 1
                            except queue.Full:
                                self.dropped += 1
                                self.dropped_total += 1
            except Exception as e:  # noqa: BLE001
                emit("error", message=str(e), stage="replay", op="replay")
            finally:
                q.put(None)  # end marker (blocks until the worker makes room)

        def feed():
            while True:
                item = q.get()
                if item is None:
                    return
                yield item

        th = threading.Thread(target=feeder, daemon=True)
        th.start()
        cancelled = False
        try:
            self.run_path(feed(), source="replay")
        except Cancelled:
            cancelled = True
            emit("cancelled", op="replay", path=label)
        except Exception as e:  # noqa: BLE001
            emit("error", message=str(e), stage="replay", op="replay")
        finally:
            self.cancel.set()  # the feeder stops too
            while th.is_alive():
                try:
                    q.get(timeout=0.1)  # unblock its final put
                except queue.Empty:
                    pass
            th.join(timeout=2)
            emit("replay_done", path=label, paths=len(paths), blocks=pushed[0], dropped=self.dropped,
                 queueMax=QUEUE_MAX, cancelled=cancelled)
            self.mode, self.end_ms, self.listen_t = "command", END_MS, None
            self.busy = self.busy_path = None

    def run_decode(self, path: str) -> None:
        try:
            t = time.perf_counter()
            x16 = resample(read_48k(path))
            if len(x16) <= 120 * MODEL_RATE:  # Kili's transcribe() decodes up to 120 s in one pass
                raw, _, conf = self.decode_scored(x16, self.cancel)
            else:
                if self.cancel.is_set():
                    raise Cancelled()
                with self.model_lock:
                    raw = self.asr.transcribe(x16)
                conf = None
                if self.cancel.is_set():
                    raise Cancelled()
            emit("decoded", path=path, raw=raw, decodeMs=round((time.perf_counter() - t) * 1000), confidence=conf,
                 script=script_estimate(raw))
        except Cancelled:
            emit("cancelled", op="decode", path=path)
        except Exception as e:  # noqa: BLE001
            emit("error", message=str(e), stage="decode", op="decode", path=path)
        finally:
            self.busy = self.busy_path = None

    def begin(self, kind: str, path: str, target, *args) -> None:
        if self.running or self.busy:
            raise RuntimeError("busy: stop listening or wait for the current file")
        self.busy, self.busy_path = kind, path
        self.cancel.clear()
        threading.Thread(target=target, args=(path, *args), daemon=True).start()

    def cancel_work(self) -> None:
        if self.busy:
            self.cancel.set()  # the worker emits cancelled when it stops
        else:
            emit("cancelled", op=None, path=None)

    # ------------------------------------------------------------------ microphone
    def devices(self):
        import sounddevice as sd
        apis = sd.query_hostapis()
        return [{"index": i, "name": d["name"], "api": apis[d["hostapi"]]["name"]}
                for i, d in enumerate(sd.query_devices())
                if d["max_input_channels"] >= 1 and "WASAPI" in apis[d["hostapi"]]["name"].upper()]

    def pick(self, want: str):
        devs = self.devices()
        if want and want.isdigit():
            return int(want), next((d["name"] for d in devs if d["index"] == int(want)), want)
        for d in devs:
            if want and want.lower() in d["name"].lower():
                return d["index"], d["name"]
        for d in devs:
            if "REALTEK" in d["name"].upper():
                return d["index"], d["name"]
        if devs:
            return devs[0]["index"], devs[0]["name"]
        raise RuntimeError("No WASAPI microphone was found.")

    def set_mode(self, mode) -> None:
        if mode not in MODES:
            raise RuntimeError(f"mode must be one of {MODES}, not {mode!r}")
        self.mode = mode

    def start(self, device: str, end_ms: int | None = None, mode: str | None = None) -> None:
        import sounddevice as sd
        if mode is not None and mode not in MODES:
            raise RuntimeError(f"mode must be one of {MODES}, not {mode!r}")
        if self.busy:
            raise RuntimeError("A recording is being transcribed; try again when it is done.")
        # End of speech for this listening session (Settings > Voice), 300-1500 ms; the default comes from SPIDY_STT_END_MS.
        self.end_ms = min(1500, max(300, int(end_ms))) if end_ms else END_MS
        self.stop(quiet=True)  # this process owns at most one microphone stream
        self.mode = mode or "command"
        self.blocks = queue.Queue(maxsize=QUEUE_MAX)
        self.dropped = 0
        self.want_device = device
        self.stream, idx, name = self.open_stream(device)
        self.running = True
        self.device = (idx, name)
        self.listen_t = now_ms()
        self.worker = threading.Thread(target=self.run_path, args=(self.mic_feed(), "microphone"), daemon=True)
        self.worker.start()
        emit("listening", device=name, index=idx, rate=CAPTURE_RATE, listen=self.mode)

    def stop(self, quiet: bool = False) -> None:
        was = self.stream is not None or self.running  # after a lost device reopen() may have left no stream
        self.running = False
        if self.stream is not None:
            try:
                self.stream.stop()
                self.stream.close()
            except Exception:  # noqa: BLE001
                pass
            self.stream = None
        try:
            self.blocks.put_nowait(None)
        except queue.Full:
            pass
        if self.worker is not None:
            self.worker.join(timeout=5)
            self.worker = None
        self.listen_t = None
        if was and not quiet:
            emit("stopped")

    def health(self) -> dict:
        return {"loaded": self.asr is not None, "listening": self.running, "listen": self.mode, "paused": self.paused,
                "muted": self.muted, "device": self.device[1] if self.device and self.running else None,
                "index": self.device[0] if self.device and self.running else None, "rssMb": rss_mb(),
                "lastError": _last_error, "queueDepth": self.blocks.qsize(), "queueMax": QUEUE_MAX,
                "droppedBlocks": self.dropped, "droppedTotal": self.dropped_total, "busy": self.busy,
                "utterance": self.cur_uid, "uptimeMs": round(now_ms()),
                "listeningMs": round(now_ms() - self.listen_t) if self.listen_t is not None else 0,
                "cpuS": round(time.process_time(), 2)}


def read_48k(path: str) -> np.ndarray:
    import soundfile as sf
    x, sr = sf.read(path, dtype="int16", always_2d=True)
    x = x.mean(axis=1).astype(np.int16)
    if sr != CAPTURE_RATE:
        from scipy.signal import resample_poly
        g = np.gcd(sr, CAPTURE_RATE)
        x = np.clip(resample_poly(x.astype(np.float32), CAPTURE_RATE // g, sr // g), -32768, 32767).astype(np.int16)
    return x


def rss_mb() -> float:
    try:
        import ctypes
        from ctypes import wintypes

        class PMC(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD),
                        ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                        ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
        c = PMC()
        c.cb = ctypes.sizeof(PMC)
        k32 = ctypes.WinDLL("kernel32")
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        fn = ctypes.WinDLL("psapi").GetProcessMemoryInfo
        fn.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
        if not fn(k32.GetCurrentProcess(), ctypes.byref(c), c.cb):
            return -1.0
        return round(c.WorkingSetSize / 2**20, 1)
    except Exception:  # noqa: BLE001
        return -1.0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    s = Service()
    try:
        s.load()
    except Exception as e:  # noqa: BLE001
        emit("error", message=f"Parakeet could not load: {e}", stage="load", fatal=True)
        return
    while True:
        raw_line = sys.stdin.buffer.readline()  # one command at a time; iterating sys.stdin reads ahead
        if not raw_line:
            break
        line = raw_line.decode("utf-8", "replace").strip()
        if not line:
            continue
        op = None
        try:
            c = json.loads(line)
            op = c.get("op")
            if op == "start":
                s.start(str(c.get("device") or ""), c.get("endMs"), c.get("mode"))
            elif op == "stop":
                s.stop()
            elif op == "mode":
                s.set_mode(c.get("mode"))
                emit("mode", listen=s.mode)
            elif op == "mute":
                s.muted = bool(c.get("on"))
                emit("muted", on=s.muted)
            elif op == "pause":
                s.pause_discard, s.paused = bool(c.get("discard")), True
                emit("paused", on=True, discard=s.pause_discard)
            elif op == "resume":
                s.paused = False
                emit("paused", on=False, discard=False)
            elif op == "health":
                emit("health", **s.health())
            elif op == "devices":
                emit("devices", list=s.devices())
            elif op == "file":
                mode = c.get("mode") or "command"
                if mode not in MODES:
                    raise RuntimeError(f"mode must be one of {MODES}, not {mode!r}")
                s.begin("file", str(c["path"]), s.run_file, bool(c.get("realtime")), mode)
            elif op == "replay":  # test harness: recordings through the microphone's queue and worker (see docstring)
                mode = c.get("mode") or "command"
                if mode not in MODES:
                    raise RuntimeError(f"mode must be one of {MODES}, not {mode!r}")
                paths = [str(x) for x in (c.get("paths") or [])]
                if not paths:
                    raise RuntimeError("replay needs paths")
                speed = min(8.0, max(0.25, float(c.get("speed") or 1.0)))
                label = str(c.get("label") or paths[0])
                s.begin("replay", label, s.run_replay, paths, speed, int(c.get("gapMs") or 1000), mode, c.get("endMs"))
            elif op == "decode":  # whole recording in one offline pass (tests compare finals with it)
                s.begin("decode", str(c["path"]), s.run_decode)
            elif op == "cancel":
                s.cancel_work()
            elif op == "stats":
                emit("stats", rssMb=rss_mb())
            elif op == "test_stall" and os.environ.get("SPIDY_STT_TEST") == "1":  # tests only: the device goes quiet
                s.test_stall_until = time.monotonic() + float(c.get("seconds") or 0)
                emit("test_stall", seconds=float(c.get("seconds") or 0))
            elif op == "shutdown":
                break
            else:
                raise RuntimeError(f"unknown op {op!r}")
        except Exception as e:  # noqa: BLE001
            emit("error", message=str(e), stage="command", op=op)
    s.cancel.set()
    s.stop(quiet=True)


if __name__ == "__main__":
    main()
