"""SPIDY COMPUTER speech service: Parakeet Tamil Kili INT8 (ONNX, CPU) + SPIDY Tanglish Normalizer.

The engine workspace (SPIDY_STT_ROOT, default G:\\My Drive\\SPIDY-STT) is used read-only and unmodified: this file
imports its Kili inference code (kili.infer.onnx_run) and its normalizer (spidy_normalizer). Nothing is copied,
retrained or written there.

Recognition is CHUNKED ROLLING-WINDOW inference. It is not native streaming: the Kili encoder is stateless (its ONNX
export has no cache inputs), so every step re-encodes a bounded window of audio. Only the TDT decoder's state
(prediction-network LSTM state, last label, duration overshoot) is carried from step to step.

Pipeline (one process; an audio callback thread and one worker thread that does VAD and inference in order):
    WASAPI microphone (Realtek preferred, 48 kHz mono int16, 50 ms blocks, raw: no gain, no normalisation)
      -> bounded queue (drops when full, never blocks the audio thread)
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

Protocol: JSON Lines. Commands on stdin, events on stdout, logs on stderr. Every event carries t (ms, monotonic).
  in : {"op":"start","device":"Realtek"} | {"op":"stop"} | {"op":"mute","on":true} | {"op":"devices"}
       {"op":"file","path":"x.wav","realtime":false} | {"op":"decode","path":"x.wav"} | {"op":"stats"}
       {"op":"shutdown"}
  out: ready, devices, listening, level, speaking, partial, commit, revision, final, timing, stopped, muted,
       file_done, decoded, stats, error
    partial  {utt, seq, committed, tentative, normalized, at}        committed/tentative are raw text
    commit   {utt, seq, words:[{w,start,end}], raw, normalized}      only words not committed before
    revision {utt, before, after}                                    final differs from committed words
    final    {utt, raw, normalized, corrections, requiresConfirmation, words, audioMs, decodeMs, at, mode}
    timing   {utt, seq, stepMs, encodeMs, audioMs, lagMs}            lagMs: now minus arrival of the newest audio used
  at = ms of utterance audio covered. Word times (start, end) are seconds from the utterance start (pre-roll included).

Privacy: audio lives in memory only and is dropped when its utterance ends. Nothing is written to disk; the file op
only reads a recording (tests). Nothing is sent anywhere.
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

ROOT = Path(os.environ.get("SPIDY_STT_ROOT", r"G:\My Drive\SPIDY-STT"))
sys.path.insert(0, str(ROOT / "third_party" / "parakeet-tamil-kili"))
sys.path.insert(0, str(ROOT / "scripts"))

import numpy as np  # noqa: E402

MODEL_DIR = ROOT / "models" / "parakeet_kili" / "onnx"
CAPTURE_RATE, MODEL_RATE, BLOCK = 48000, 16000, 2400  # 50 ms blocks
RATIO = CAPTURE_RATE // MODEL_RATE  # 3
HOP16 = 1280  # 16 kHz samples per encoder frame (10 ms hop x 8 subsampling)
HOP48 = HOP16 * RATIO
FRAME_MS = 80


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
MIN_UTT_S = 0.35

STEP_F = max(1, round(STEP_S * 1000 / FRAME_MS))
LEFT_F = max(0, round(LEFT_S * 1000 / FRAME_MS))
RIGHT_F = max(0, round(RIGHT_S * 1000 / FRAME_MS))

_out_lock = threading.Lock()
_T0 = time.monotonic()


def now_ms() -> float:
    return (time.monotonic() - _T0) * 1000


def emit(kind: str, **data) -> None:
    with _out_lock:
        sys.stdout.write(json.dumps({"type": kind, "t": round(now_ms(), 1), **data}, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def log(msg: str) -> None:
    sys.stderr.write(f"[spidy-stt] {msg}\n")
    sys.stderr.flush()


def resample(x48: np.ndarray) -> np.ndarray:
    from scipy.signal import resample_poly
    return resample_poly(x48.astype(np.float32) / 32768.0, 1, RATIO).astype(np.float32)


def plain(s: str) -> str:
    """Lower case, letters and digits only: for comparing transcripts without punctuation or case."""
    return " ".join("".join(c if unicodedata.category(c)[0] in "LMN" else " " for c in s.lower()).split())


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


class Service:
    def __init__(self) -> None:
        self.asr = None
        self.normalizer = None
        self.stream = None
        self.blocks: "queue.Queue[tuple[float, np.ndarray] | None]" = queue.Queue(maxsize=200)  # 10 s at most
        self.model_lock = threading.Lock()
        self.muted = False
        self.running = False
        self.busy_file = False
        self.next_uid = 0
        self.worker: threading.Thread | None = None

    # ------------------------------------------------------------------ model
    def load(self) -> None:
        from kili.infer.onnx_run import OnnxASR
        from spidy_normalizer import TextNormalizer
        t = time.perf_counter()
        enc = MODEL_DIR / "encoder_int8.onnx.data"
        if not enc.is_file() or enc.stat().st_size < 100_000_000:
            raise RuntimeError(f"Parakeet weights missing or a Git LFS pointer: {enc}")
        self.asr = OnnxASR(str(MODEL_DIR), threads=THREADS, precision="int8")
        self.asr.transcribe(np.zeros(MODEL_RATE, dtype=np.float32))  # warm-up
        self.normalizer = TextNormalizer()
        emit("ready", loadMs=round((time.perf_counter() - t) * 1000), threads=THREADS, model=str(MODEL_DIR),
             rssMb=rss_mb(), mode="chunked-rolling-window",
             config={"stepS": STEP_S, "leftS": LEFT_S, "rightS": RIGHT_S, "endMs": END_MS, "finalCapS": FINAL_CAP_S,
                     "maxS": MAX_S})

    def normalize(self, raw: str) -> dict:
        if not raw:
            return {"normalized": "", "corrections": [], "requiresConfirmation": False}
        try:
            r = self.normalizer.normalize(raw)
            return {"normalized": r.normalized_text, "corrections": r.to_dict().get("corrections", []),
                    "requiresConfirmation": bool(r.requires_confirmation)}
        except Exception as e:  # noqa: BLE001  raw text is never lost if the normalizer fails
            return {"normalized": raw, "corrections": [{"error": str(e)}], "requiresConfirmation": True}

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
                 raw=raw_new, normalized=self.normalize(raw_new)["normalized"], source=u.source)
        if not last:
            emit("partial", utt=u.uid, seq=u.seq, committed=committed, tentative=tentative,
                 normalized=self.normalize(f"{committed} {tentative}".strip())["normalized"], at=at, source=u.source)
        step_ms = (time.perf_counter() - t_step) * 1000
        emit("timing", utt=u.uid, seq=u.seq, stepMs=round(step_ms), encodeMs=round(enc_ms),
             audioMs=round(len(x16) / MODEL_RATE * 1000), lagMs=round(now_ms() - u.arrival_of(nf * HOP48)),
             last=last, source=u.source)
        u.last_step_f = nf

    def maybe_step(self, u: Utterance) -> None:
        if u.n48 // HOP48 - u.last_step_f >= STEP_F:
            self.step(u)

    def finish(self, u: Utterance) -> None:
        """End of speech: authoritative final, revision check, then the audio is dropped."""
        dur = u.n48 / CAPTURE_RATE
        if dur < MIN_UTT_S:
            emit("final", utt=u.uid, raw="", normalized="", corrections=[], requiresConfirmation=False, words=[],
                 audioMs=round(dur * 1000), decodeMs=0, at=round(dur * 1000), mode="too-short", source=u.source)
            u.blocks, u.arrivals = [], []
            return
        t = time.perf_counter()
        if dur <= FINAL_CAP_S:
            with self.model_lock:
                raw, ws = self.asr.transcribe_words(resample(u.audio48()))
            mode = "full"
        else:  # too long for one dense pass: finish the rolling decode instead
            self.step(u, last=True)
            raw, ws = self.asr.text(u.st["ids"]), u.emitted
            mode = "rolling"
        dec_ms = round((time.perf_counter() - t) * 1000)
        if mode == "full" and u.emitted:
            cut = u.emitted[-1][2]
            before = " ".join(w for w, _, _ in u.emitted)
            after = " ".join(w for w, s, e in ws if (s + e) / 2 < cut)
            if plain(before) != plain(after):
                emit("revision", utt=u.uid, before=before, after=after, source=u.source)
        n = self.normalize(raw)
        emit("final", utt=u.uid, raw=raw, normalized=n["normalized"], corrections=n["corrections"],
             requiresConfirmation=n["requiresConfirmation"], words=[{"w": w, "start": s, "end": e} for w, s, e in ws],
             audioMs=round(dur * 1000), decodeMs=dec_ms, at=round(dur * 1000), mode=mode, source=u.source)
        u.blocks, u.arrivals = [], []  # audio freed

    # ------------------------------------------------------------------ audio path (microphone and file share it)
    def run_path(self, feed, source: str) -> None:
        """feed yields (arrival ms, int16 block). VAD, rolling steps and finals, all on this thread, in order."""
        vad, u, last_level = Vad(END_MS, MAX_S), None, 0.0
        for arrival, b in feed:
            if self.muted and source == "microphone":
                b = np.zeros_like(b)
            level, ev, out = vad.push(b)
            t = now_ms()
            if source == "microphone" and t - last_level > 100:
                emit("level", value=round(min(1.0, level * 9), 3))
                last_level = t
            if ev == "started":
                self.next_uid += 1
                u = Utterance(self.next_uid, self.asr, source)
                emit("speaking", utt=u.uid, source=source)
            if u is not None:
                for blk in out:
                    u.add(blk, arrival)
                if ev == "ended":
                    self.finish(u)
                    u = None
                else:
                    self.maybe_step(u)
        if u is not None:  # input ended mid-utterance
            self.finish(u)

    def mic_feed(self):
        while self.running:
            try:
                item = self.blocks.get(timeout=0.3)
            except queue.Empty:
                continue
            if item is None:
                return
            yield item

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

    def run_file(self, path: str, realtime: bool) -> None:
        try:
            self.run_path(self.file_feed(path, realtime), source="file")
            emit("file_done", path=path)
        except Exception as e:  # noqa: BLE001
            emit("error", message=str(e), stage="file", path=path)
            emit("file_done", path=path, failed=True)
        finally:
            self.busy_file = False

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

    def start(self, device: str) -> None:
        import sounddevice as sd
        if self.busy_file:
            raise RuntimeError("A recording is being transcribed; try again when it is done.")
        self.stop(quiet=True)
        idx, name = self.pick(device)
        self.blocks = queue.Queue(maxsize=200)
        q = self.blocks

        def cb(indata, frames, t, status):
            try:
                q.put_nowait((now_ms(), indata[:, 0].copy()))
            except queue.Full:
                pass  # backpressure: drop rather than grow without bound

        self.stream = sd.InputStream(device=idx, samplerate=CAPTURE_RATE, channels=1, dtype="int16", blocksize=BLOCK,
                                     callback=cb)
        self.stream.start()
        self.running = True
        self.worker = threading.Thread(target=self.run_path, args=(self.mic_feed(), "microphone"), daemon=True)
        self.worker.start()
        emit("listening", device=name, index=idx, rate=CAPTURE_RATE)

    def stop(self, quiet: bool = False) -> None:
        was = self.stream is not None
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
        if was and not quiet:
            emit("stopped")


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
    # Load every native library now, on the main thread. On Windows a DLL loaded by another thread while this one is
    # blocked reading the stdin pipe can deadlock (seen with scipy's BLAS), so nothing may be imported lazily later.
    import scipy.signal  # noqa: F401
    import soundfile  # noqa: F401
    import sounddevice  # noqa: F401
    from kili.infer.onnx_run import new_state, tdt_greedy  # noqa: F401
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
                s.start(str(c.get("device") or ""))
            elif op == "stop":
                s.stop()
            elif op == "mute":
                s.muted = bool(c.get("on"))
                emit("muted", on=s.muted)
            elif op == "devices":
                emit("devices", list=s.devices())
            elif op == "file":
                if s.running or s.busy_file:
                    raise RuntimeError("busy: stop listening or wait for the current file")
                s.busy_file = True
                threading.Thread(target=s.run_file, args=(str(c["path"]), bool(c.get("realtime"))), daemon=True).start()
            elif op == "decode":  # whole recording in one offline pass (tests compare finals with it)
                if s.running or s.busy_file:
                    raise RuntimeError("busy: stop listening or wait for the current file")
                t = time.perf_counter()
                with s.model_lock:
                    raw = s.asr.transcribe(resample(read_48k(str(c["path"]))))
                emit("decoded", path=c["path"], raw=raw, decodeMs=round((time.perf_counter() - t) * 1000))
            elif op == "stats":
                emit("stats", rssMb=rss_mb())
            elif op == "shutdown":
                break
            else:
                raise RuntimeError(f"unknown op {op!r}")
        except Exception as e:  # noqa: BLE001
            emit("error", message=str(e), stage="command", op=op)
    s.stop(quiet=True)


if __name__ == "__main__":
    main()
