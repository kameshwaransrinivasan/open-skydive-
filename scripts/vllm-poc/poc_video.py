#!/usr/bin/env python3
"""SPIDY vLLM proof of concept: send ordered screen frames to Qwen3.5-2B on a local vLLM server, both as ONE VIDEO
(data:video/jpeg;base64,<frame1>,<frame2>,...) and as separate images, and record latency, token counts and the answer.

Usage (inside WSL, with serve.sh running):
  python poc_video.py FRAMES_DIR [--fps 2] [--reps 3] [--out result.json]
FRAMES_DIR holds JPEG frames named in time order (e.g. the rendered Scenario 5 frames that
tests/integration/qwen-video.test.ts keeps with SPIDY_VIDEO_KEEP=1). Only 127.0.0.1 is contacted. Results are measured,
never assumed: anything that fails is written to the output as an error.
"""
import argparse, base64, json, pathlib, subprocess, time, urllib.request

URL = "http://127.0.0.1:8000/v1/chat/completions"
Q = ("These are screen frames in time order. Compare each frame with the one before it and write one line per step, "
     "'A->B: X', X one of WINDOW MOVED, PAGE SCROLLED, APP SWITCHED, NO CHANGE.")


def post(body, timeout=300):
    t = time.time()
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        j = json.load(r)
    return time.time() - t, j


def vram():
    try:
        return subprocess.run(["nvidia-smi", "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5).stdout.strip()
    except Exception as e:  # noqa: BLE001
        return f"n/a ({e})"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("frames"); ap.add_argument("--fps", type=float, default=2.0); ap.add_argument("--reps", type=int, default=3); ap.add_argument("--out", default="poc_result.json")
    a = ap.parse_args()
    files = sorted(p for p in pathlib.Path(a.frames).iterdir() if p.suffix.lower() in (".jpg", ".jpeg"))
    if not files:
        raise SystemExit("no JPEG frames found")
    b64 = [base64.b64encode(p.read_bytes()).decode() for p in files]
    res = {"frames": [p.name for p in files], "fps": a.fps, "vram_before": vram(), "runs": []}
    for rep in range(a.reps):
        for mode in ("video", "images"):
            if mode == "video":
                content = [{"type": "video_url", "video_url": {"url": "data:video/jpeg;base64," + ",".join(b64)}}, {"type": "text", "text": Q}]
                extra = {"mm_processor_kwargs": {"fps": a.fps, "do_sample_frames": False}}
            else:
                content = [x for i, f in enumerate(b64) for x in ({"type": "text", "text": f"[t={i / a.fps:.1f}s] frame {i + 1}/{len(b64)}"}, {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + f}})] + [{"type": "text", "text": Q}]
                extra = {}
            body = {"model": "qwen3.5-2b", "messages": [{"role": "user", "content": content}], "max_tokens": 80, "temperature": 0.7, "top_p": 0.8, "top_k": 20, "presence_penalty": 1.5, **extra}
            try:
                s, j = post(body)
                res["runs"].append({"rep": rep, "mode": mode, "seconds": round(s, 3), "prompt_tokens": j["usage"]["prompt_tokens"], "completion_tokens": j["usage"]["completion_tokens"], "answer": j["choices"][0]["message"]["content"], "vram": vram()})
            except Exception as e:  # noqa: BLE001
                res["runs"].append({"rep": rep, "mode": mode, "error": repr(e)})
            print(json.dumps(res["runs"][-1])[:300], flush=True)
    pathlib.Path(a.out).write_text(json.dumps(res, indent=2))
    print("written", a.out)


if __name__ == "__main__":
    main()
