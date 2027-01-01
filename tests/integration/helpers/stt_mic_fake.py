"""Voice round V1/V2: the speech service's microphone watchdog, run against a FAKE sounddevice module.

No real microphone is opened and the Parakeet model is not loaded: the service's start(), mic_feed(), reopen() and
run_path() run unchanged, fed by a fake WASAPI stream that can be "unplugged", "plugged back" or made to send exact zeros.
Usage: python stt_mic_fake.py <path to spidy_stt_service.py> <scenario: replug | gone | zeros | muted>
Prints one JSON line per event the service emitted, then {"type": "summary", ...}.
"""
import importlib.util
import json
import os
import sys
import threading
import time
import types

import numpy as np

os.environ.setdefault("SPIDY_STT_MIC_SILENT_S", "0.6")
os.environ.setdefault("SPIDY_STT_MIC_WAIT_S", "3")
os.environ.setdefault("SPIDY_STT_ZERO_S", "0.5")

state = {"plugged": True, "zeros": False, "opens": 0, "reinits": 0}


class FakeStream:
    def __init__(self, device, samplerate, channels, dtype, blocksize, callback):
        if not state["plugged"]:
            raise RuntimeError("Error opening InputStream: Device unavailable [PaErrorCode -9985]")
        state["opens"] += 1
        self.cb, self.n, self.alive = callback, blocksize, False

    def start(self):
        self.alive = True

        def run():
            rng = np.random.default_rng(1)
            while self.alive:
                time.sleep(0.05)
                if not self.alive or not state["plugged"]:
                    continue  # an unplugged WASAPI endpoint simply stops delivering blocks
                x = np.zeros((self.n, 1), np.int16) if state["zeros"] else rng.integers(-2, 3, (self.n, 1)).astype(np.int16)
                self.cb(x, self.n, None, None)

        threading.Thread(target=run, daemon=True).start()

    def stop(self):
        self.alive = False

    def close(self):
        self.alive = False


fake = types.ModuleType("sounddevice")
fake.InputStream = FakeStream
fake.query_hostapis = lambda: [{"name": "Windows WASAPI"}]
fake.query_devices = lambda: [{"name": "Microphone Array (Realtek(R) Audio)", "hostapi": 0, "max_input_channels": 2}] if state["plugged"] else []
fake._terminate = lambda: None
fake._initialize = lambda: state.__setitem__("reinits", state["reinits"] + 1)
sys.modules["sounddevice"] = fake

spec = importlib.util.spec_from_file_location("spidy_stt_service", sys.argv[1])
svc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(svc)
events = []
t0 = time.monotonic()


def emit(kind, **data):
    e = {"type": kind, "at": round(time.monotonic() - t0, 2), **data}
    events.append(e)
    print(json.dumps(e), flush=True)


svc.emit = emit
s = svc.Service()
scenario = sys.argv[2]
s.start("", None, "command")
if scenario == "replug":
    time.sleep(0.5)
    state["plugged"] = False
    time.sleep(1.6)
    state["plugged"] = True
    time.sleep(2.5)
elif scenario == "gone":
    time.sleep(0.5)
    state["plugged"] = False
    time.sleep(5.5)
elif scenario in ("zeros", "muted"):
    s.muted = scenario == "muted"
    state["zeros"] = True
    time.sleep(1.6)
print(json.dumps({"type": "summary", "running": s.running, "opens": state["opens"], "reinits": state["reinits"]}), flush=True)
s.stop(quiet=True)
