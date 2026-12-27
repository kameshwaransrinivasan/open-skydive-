"""SPIDY COMPUTER speech service: Parakeet Tamil Kili INT8 (ONNX, CPU) + SPIDY Tanglish Normalizer.

Runs with the SPIDY-STT virtual environment and uses that workspace's own model, Kili inference code and
normalizer unmodified (imported from C:\\SPIDY-STT). Nothing is copied or retrained.

Pipeline (one process, three threads):
    WASAPI microphone (Realtek preferred, 48 kHz mono int16, no gain, no normalisation)
      -> energy VAD with pre-roll and end-of-speech detection
      -> 16 kHz resample (scipy resample_poly)
      -> partial decodes of the whole utterance so far while speaking (latest wins, never queued up)
      -> final decode at the end of speech, optionally after DeepFilterNet3
      -> SPIDY Tanglish Normalizer (raw and normalized text kept apart, every correction audited)

Protocol: JSON Lines. Commands arrive on stdin, events leave on stdout. Logs go to stderr.
  in : {"op":"start","device":"Realtek","noise":false} | {"op":"stop"} | {"op":"mute","on":true}
       {"op":"noise","on":true} | {"op":"devices"} | {"op":"file","path":"x.wav","noise":false} | {"op":"shutdown"}
  out: ready, devices, listening, level, speaking, partial, final, stopped, error

Privacy: audio lives in memory only. With noise cancellation on, the utterance is written to a private temporary
file for deep-filter.exe and both files are deleted straight after; nothing is kept.
"""
from __future__ import annotations

import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(os.environ.get("SPIDY_STT_ROOT", r"C:\SPIDY-STT"))
sys.path.insert(0, str(ROOT / "third_party" / "parakeet-tamil-kili"))
sys.path.insert(0, str(ROOT / "scripts"))

import numpy as np  # noqa: E402

MODEL_DIR = ROOT / "models" / "parakeet_kili" / "onnx"
DF_EXE = ROOT / "tools" / "deepfilternet" / "deep-filter.exe"
DF_MODEL = ROOT / "tools" / "deepfilternet" / "DeepFilterNet3_onnx.tar.gz"
CAPTURE_RATE, MODEL_RATE, BLOCK = 48000, 16000, 2400  # 50 ms blocks

_out_lock = threading.Lock()


def emit(kind: str, **data) -> None:
    with _out_lock:
        sys.stdout.write(json.dumps({"type": kind, **data}, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def log(msg: str) -> None:
    sys.stderr.write(f"[spidy-stt] {msg}\n")
    sys.stderr.flush()


def to_model_rate(x48: np.ndarray) -> np.ndarray:
    from scipy.signal import resample_poly
    return resample_poly(x48.astype(np.float32) / 32768.0, 1, 3).astype(np.float32)


def stable_prefix(a: str, b: str) -> str:
    """Words two successive partial decodes agree on, from the start. Later words may still change."""
    wa, wb, out = a.split(), b.split(), []
    for x, y in zip(wa, wb):
        if x != y:
            break
        out.append(x)
    return " ".join(out)


class Vad:
    """Adaptive energy VAD, same rules as the app's earlier one: 400 ms pre-roll, 90 ms to start, pause to end."""

    def __init__(self, end_ms: int = 750, max_ms: int = 25000):
        self.end_ms, self.max_ms = end_ms, max_ms
        self.floor, self.pre, self.seg, self.quiet, self.loud, self.speaking = 0.004, [], [], 0.0, 0.0, False

    def push(self, block: np.ndarray):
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
                self.speaking, self.seg, self.pre, self.quiet = True, self.pre, [], 0.0
                return level, "started"
            return level, None
        self.seg.append(block)
        self.quiet = 0.0 if on else self.quiet + ms
        if self.quiet >= self.end_ms or len(self.seg) * ms >= self.max_ms:
            return level, "ended"
        return level, None

    def take(self) -> np.ndarray:
        seg = np.concatenate(self.seg) if self.seg else np.zeros(0, np.int16)
        self.speaking, self.seg, self.pre, self.quiet, self.loud = False, [], [], 0.0, 0.0
        return seg

    def current(self) -> np.ndarray:
        return np.concatenate(self.seg) if self.seg else np.zeros(0, np.int16)


class Service:
    def __init__(self) -> None:
        self.model = None
        self.normalizer = None
        self.stream = None
        self.blocks: "queue.Queue[np.ndarray]" = queue.Queue(maxsize=200)  # bounded: 10 s of audio at most
        self.jobs: "queue.Queue[tuple]" = queue.Queue()
        self.partial_job = None
        self.partial_lock = threading.Lock()
        self.muted = False
        self.noise = False
        self.utterance = 0
        self.last_partial = ""
        self.running = False

    # ------------------------------------------------------------------ model
    def load(self, threads: int) -> None:
        from kili.infer.onnx_run import OnnxASR
        from spidy_normalizer import TextNormalizer
        t = time.perf_counter()
        enc = MODEL_DIR / "encoder_int8.onnx.data"
        if not enc.is_file() or enc.stat().st_size < 100_000_000:
            raise RuntimeError(f"Parakeet weights missing or a Git LFS pointer: {enc}")
        self.model = OnnxASR(str(MODEL_DIR), threads=threads, precision="int8")
        self.model.transcribe(np.zeros(MODEL_RATE, dtype=np.float32))  # warm-up
        self.normalizer = TextNormalizer()
        emit("ready", load_ms=round((time.perf_counter() - t) * 1000), threads=threads,
             model=str(MODEL_DIR), deepfilter=DF_EXE.is_file() and DF_MODEL.is_file(), rss_mb=rss_mb())

    def normalize(self, raw: str) -> dict:
        try:
            r = self.normalizer.normalize(raw)
            return {"normalized": r.normalized_text, "audit": r.to_dict(), "requires_confirmation": r.requires_confirmation}
        except Exception as e:  # STT stays usable if the normalizer fails; raw is never lost
            return {"normalized": raw, "audit": {"error": str(e)}, "requires_confirmation": True}

    def decode(self, x16: np.ndarray, words: bool = False):
        t = time.perf_counter()
        if words:
            text, ws = self.model.transcribe_words(x16)
        else:
            text, ws = self.model.transcribe(x16), []
        return text, ws, round((time.perf_counter() - t) * 1000)

    # ------------------------------------------------------------------ noise
    def denoise(self, x48: np.ndarray) -> np.ndarray:
        import soundfile as sf
        if not (DF_EXE.is_file() and DF_MODEL.is_file()):
            raise RuntimeError("DeepFilterNet3 is not installed in SPIDY-STT\\tools\\deepfilternet")
        tmp = Path(tempfile.mkdtemp(prefix="spidy-df-"))
        try:
            src = tmp / "utt.wav"
            sf.write(src, x48, CAPTURE_RATE, subtype="PCM_16")
            r = subprocess.run([str(DF_EXE), "--model", str(DF_MODEL), "--compensate-delay", "--output-dir", str(tmp / "out"), str(src)],
                               capture_output=True, text=True, encoding="utf-8", errors="replace",
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if r.returncode != 0:
                raise RuntimeError("DeepFilterNet3 failed: " + r.stderr[-500:])
            outs = list((tmp / "out").rglob("*.wav"))
            if len(outs) != 1:
                raise RuntimeError(f"DeepFilterNet3 produced {len(outs)} files")
            y, sr = sf.read(outs[0], dtype="int16")
            if y.ndim > 1:
                y = y.mean(axis=1).astype(np.int16)
            return y
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    # ------------------------------------------------------------------ work
    def worker(self) -> None:
        while True:
            job = self.jobs.get()
            if job is None:
                return
            kind = job[0]
            try:
                if kind == "final":
                    _, uid, x48, noise = job
                    self.finalize(uid, x48, noise, source="microphone")
                elif kind == "file":
                    _, path, noise = job
                    import soundfile as sf
                    x, sr = sf.read(path, dtype="int16", always_2d=True)
                    x = x.mean(axis=1).astype(np.int16)
                    if sr != CAPTURE_RATE:
                        from scipy.signal import resample_poly
                        g = np.gcd(sr, CAPTURE_RATE)
                        x = np.clip(resample_poly(x.astype(np.float32), CAPTURE_RATE // g, sr // g), -32768, 32767).astype(np.int16)
                    self.finalize(-1, x, noise, source=str(path))
            except Exception as e:
                emit("error", message=str(e), stage=kind)
            # a partial is only ever the newest one; run it when the queue is free
            self.run_partial()

    def run_partial(self) -> None:
        with self.partial_lock:
            job, self.partial_job = self.partial_job, None
        if not job:
            return
        uid, x48 = job
        if uid != self.utterance:
            return
        raw, _, ms = self.decode(to_model_rate(x48))
        if uid != self.utterance:
            return
        stable = stable_prefix(self.last_partial, raw)
        self.last_partial = raw
        n = self.normalize(raw)
        emit("partial", id=uid, raw=raw, normalized=n["normalized"], stable=stable,
             stable_normalized=self.normalize(stable)["normalized"] if stable else "", audio_s=round(len(x48) / CAPTURE_RATE, 2), infer_ms=ms)

    def finalize(self, uid: int, x48: np.ndarray, noise: bool, source: str) -> None:
        dn_ms, used_noise = 0, False
        if noise:
            t = time.perf_counter()
            try:
                x48 = self.denoise(x48)
                used_noise = True
            except Exception as e:
                emit("error", message=f"Noise cancellation failed, raw audio used: {e}", stage="noise")
            dn_ms = round((time.perf_counter() - t) * 1000)
        raw, ws, ms = self.decode(to_model_rate(x48), words=True)
        n = self.normalize(raw)
        emit("final", id=uid, raw=raw, normalized=n["normalized"], normalization=n["audit"],
             requires_confirmation=n["requires_confirmation"], words=[{"w": w, "s": s, "e": e} for w, s, e in ws],
             audio_s=round(len(x48) / CAPTURE_RATE, 2), infer_ms=ms, noise_ms=dn_ms, noise=used_noise, source=source)

    # ------------------------------------------------------------------ microphone
    def devices(self):
        import sounddevice as sd
        apis = sd.query_hostapis()
        return [{"index": i, "name": d["name"], "api": apis[d["hostapi"]]["name"]}
                for i, d in enumerate(sd.query_devices()) if d["max_input_channels"] >= 1 and "WASAPI" in apis[d["hostapi"]]["name"].upper()]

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

    def start(self, device: str, noise: bool) -> None:
        import sounddevice as sd
        self.stop(quiet=True)
        self.noise = noise
        idx, name = self.pick(device)

        def cb(indata, frames, t, status):
            try:
                self.blocks.put_nowait(indata[:, 0].copy())
            except queue.Full:
                pass  # backpressure: drop rather than grow without bound

        self.stream = sd.InputStream(device=idx, samplerate=CAPTURE_RATE, channels=1, dtype="int16", blocksize=BLOCK, callback=cb)
        self.stream.start()
        self.running = True
        threading.Thread(target=self.capture, daemon=True).start()
        emit("listening", device=name, index=idx, rate=CAPTURE_RATE, noise=noise)

    def replay(self, path: str) -> None:
        """Feed a recording through the live path (VAD, partials, finals) at real-time speed, in place of the device.
        For tests with real microphone recordings; the device itself is not opened."""
        import soundfile as sf
        self.stop(quiet=True)
        x, sr = sf.read(path, dtype="int16", always_2d=True)
        x = x.mean(axis=1).astype(np.int16)
        if sr != CAPTURE_RATE:
            from scipy.signal import resample_poly
            g = np.gcd(sr, CAPTURE_RATE)
            x = np.clip(resample_poly(x.astype(np.float32), CAPTURE_RATE // g, sr // g), -32768, 32767).astype(np.int16)
        x = np.concatenate([np.zeros(CAPTURE_RATE // 2, np.int16), x, np.zeros(CAPTURE_RATE * 2, np.int16)])
        self.running = True
        threading.Thread(target=self.capture, daemon=True).start()
        emit("listening", device=f"replay:{Path(path).name}", index=-1, rate=CAPTURE_RATE, noise=self.noise)

        def feed():
            t0 = time.monotonic()
            for n, i in enumerate(range(0, len(x), BLOCK)):
                if not self.running:
                    return
                self.blocks.put(x[i:i + BLOCK])
                delay = t0 + (n + 1) * BLOCK / CAPTURE_RATE - time.monotonic()
                if delay > 0:
                    time.sleep(delay)
            time.sleep(1.0)
            emit("replay_done", path=path)

        threading.Thread(target=feed, daemon=True).start()

    def stop(self, quiet: bool = False) -> None:
        self.running = False
        if self.stream is not None:
            try:
                self.stream.stop()
                self.stream.close()
            except Exception:
                pass
            self.stream = None
            if not quiet:
                emit("stopped")

    def capture(self) -> None:
        vad, since, last_level = Vad(), 0.0, 0.0
        while self.running:
            try:
                b = self.blocks.get(timeout=0.3)
            except queue.Empty:
                continue
            if self.muted:
                b = np.zeros_like(b)
            level, ev = vad.push(b)
            now = time.monotonic()
            if now - last_level > 0.1:
                emit("level", value=round(min(1.0, level * 9), 3))
                last_level = now
            if ev == "started":
                self.utterance += 1
                self.last_partial = ""
                since = now
                emit("speaking", id=self.utterance)
            elif ev == "ended":
                x = vad.take()
                uid = self.utterance
                self.utterance += 1  # any partial still in flight belongs to a finished utterance
                with self.partial_lock:
                    self.partial_job = None
                if len(x) >= CAPTURE_RATE * 0.35:
                    self.jobs.put(("final", uid, x, self.noise))
                else:
                    emit("final", id=uid, raw="", normalized="", normalization={}, requires_confirmation=False, words=[], audio_s=round(len(x) / CAPTURE_RATE, 2), infer_ms=0, noise_ms=0, noise=False, source="microphone")
            elif vad.speaking and now - since >= 0.7:
                since = now
                with self.partial_lock:
                    self.partial_job = (self.utterance, vad.current())
                if self.jobs.empty():
                    self.jobs.put(("tick",))


def rss_mb() -> float:
    try:
        import ctypes
        from ctypes import wintypes

        class PMC(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD), ("PeakWorkingSetSize", ctypes.c_size_t),
                        ("WorkingSetSize", ctypes.c_size_t), ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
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
        return round(c.WorkingSetSize / 2**20, 1)  # peak is reported separately below
    except Exception:
        return -1.0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    threads = int(os.environ.get("SPIDY_STT_THREADS", "4"))
    s = Service()
    try:
        s.load(threads)
    except Exception as e:
        emit("error", message=f"Parakeet could not load: {e}", stage="load", fatal=True)
        return
    # Load every native library now, on the main thread. On Windows a DLL loaded by another thread while this one is
    # blocked reading the stdin pipe can deadlock (seen with scipy's BLAS), so nothing may be imported lazily later.
    import scipy.signal  # noqa: F401
    import soundfile  # noqa: F401
    import sounddevice  # noqa: F401
    threading.Thread(target=s.worker, daemon=True).start()
    while True:
        raw_line = sys.stdin.buffer.readline()  # one command at a time; iterating sys.stdin reads ahead
        if not raw_line:
            break
        line = raw_line.decode("utf-8", "replace").strip()
        if not line:
            continue
        try:
            c = json.loads(line)
            op = c.get("op")
            if op == "start":
                s.start(str(c.get("device") or ""), bool(c.get("noise")))
            elif op == "stop":
                s.stop()
            elif op == "mute":
                s.muted = bool(c.get("on"))
                emit("muted", on=s.muted)
            elif op == "noise":
                s.noise = bool(c.get("on"))
                emit("noise", on=s.noise)
            elif op == "devices":
                emit("devices", list=s.devices())
            elif op == "replay":
                s.noise = bool(c.get("noise"))
                s.replay(c["path"])
            elif op == "file":
                s.jobs.put(("file", c["path"], bool(c.get("noise"))))
            elif op == "stats":
                emit("stats", rss_mb=rss_mb())
            elif op == "shutdown":
                break
        except Exception as e:
            emit("error", message=str(e), stage="command")
    s.stop(quiet=True)
    s.jobs.put(None)


if __name__ == "__main__":
    main()
