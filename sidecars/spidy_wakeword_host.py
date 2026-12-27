"""SPIDY COMPUTER host for the existing SPIDY-WakeWord engine.

Runs with C:\\SPIDY-WakeWord\\.venv and drives that project's own WakeWordService (its documented Brain adapter)
unchanged: same models, same config.json, same approved phrases ("Spidy", "Hey Spidy"), same threshold and
cooldown. This host only turns its callbacks into JSON Lines for the desktop app.

A wake event activates a voice session. It is never authentication.

  in : {"op":"pause"} | {"op":"resume"} | {"op":"score","path":"x.wav"} | {"op":"shutdown"}
  out: {"type":"state","state":"LISTENING"} | {"type":"wake", ...event} | {"type":"score", ...} | {"type":"error", ...}
"""
from __future__ import annotations

import json
import os
import sys
import threading
from pathlib import Path

ROOT = Path(os.environ.get("SPIDY_WAKEWORD_ROOT", r"C:\SPIDY-WakeWord"))
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT))

_lock = threading.Lock()


def emit(kind: str, **data) -> None:
    with _lock:
        sys.stdout.write(json.dumps({"type": kind, **data}, ensure_ascii=False) + "\n")
        sys.stdout.flush()


def score_file(config, path: str) -> dict:
    """Run the same engine over a recording and report the peak score and detections (for tests, nothing is stored)."""
    from spidy_wakeword.detector import WakeDetector
    from spidy_wakeword.evaluate import read_wav, to_model_frames
    from spidy_wakeword.inference import WakeWordEngine
    engine = WakeWordEngine.from_model_dir(ROOT / config.model.directory, config.model.version)
    samples, rate, channels = read_wav(Path(path))
    frames, _ = to_model_frames(samples, rate, channels, 2.0, 1.0)  # same lead-in and tail as evaluate.py
    d = config.detection
    det = WakeDetector(d.threshold, d.cooldown_seconds, d.rearm_ratio)
    peak, hits, t = 0.0, [], -2.0
    for f in frames:
        s = engine.predict(f)
        t += 0.08
        if s is None:
            continue
        peak = max(peak, float(s))
        if det.update(float(s), t) is not None:
            hits.append(round(t, 2))
    return {"path": path, "peak": round(peak, 4), "detections": hits, "threshold": d.threshold}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    from spidy_wakeword.config import load_config
    from spidy_wakeword.brain_adapter import WakeWordService

    config = load_config(str(ROOT / "config.json"))
    phrases = list(config.approved_wake_words)  # the WakeWord config validator already refuses anything else
    if sorted(p.lower() for p in phrases) != ["hey spidy", "spidy"]:
        emit("error", message=f"Unexpected wake phrases in config: {phrases}", fatal=True)
        return

    service: WakeWordService | None = None

    def start():
        nonlocal service
        service = WakeWordService(on_wake=lambda e: emit("wake", **e),
                                  on_state=lambda s: emit("state", state=getattr(s, "value", str(s))),
                                  on_error=lambda e: emit("error", message=str(e)), config=config)
        service.start()

    def stop():
        nonlocal service
        if service is not None:
            service.stop()
            service = None
            emit("state", state="PAUSED")

    emit("hello", phrases=phrases, threshold=config.detection.threshold, cooldown=config.detection.cooldown_seconds,
         model=config.model.version, authenticates=False)
    if os.environ.get("SPIDY_WAKEWORD_IDLE") != "1":
        start()
    while True:
        line = sys.stdin.buffer.readline()
        if not line:
            break
        try:
            c = json.loads(line.decode("utf-8", "replace") or "{}")
            op = c.get("op")
            if op == "pause":
                stop()
            elif op == "resume":
                if service is None or not service.running:
                    start()
            elif op == "score":
                emit("score", **score_file(config, c["path"]))
            elif op == "shutdown":
                break
        except Exception as e:  # noqa: BLE001
            emit("error", message=f"{type(e).__name__}: {e}")
    stop()


if __name__ == "__main__":
    main()
