# REA Visual Pipeline — Skydive (Stage 1)

| Stage | Finding | Label |
|---|---|---|
| Capture | Windows.Graphics.Capture (`GraphicsCapture.dll` loaded live) + DXGI Desktop Duplication (cursor-free desktop, pointer shape) | CONFIRMED BY REA (imports, strings, live modules) |
| Encode | hardware H.264 via Media Foundation: `nvEncMFTH264x.dll` (NVIDIA), `mfx_mft_h264ve_64.dll` (Intel QSV), `mfh264enc.dll` (Microsoft) loaded in the live process | CONFIRMED BY REA (sample_windows_process) |
| Transport | continuous WebRTC video track with per-frame timestamps; keyframe requests; model-side queue ("fallen too far behind the video") | CONFIRMED BY REA |
| Display policy | the display under the pointer; "The pointer changed displays. Wait for a fresh picture." | CONFIRMED BY REA |
| Freshness | "Waiting for a fresh picture after user input."; "Annotation changed. Check a fresh picture before clicking." | CONFIRMED BY REA |
| Own overlays | excluded from capture with `SetWindowDisplayAffinity` | CONFIRMED BY REA |
| Frame rate / bitrate / resolution | not established | UNKNOWN |
| Local vision model | none ships | CONFIRMED BY REA (absence) |

## Relevance to SPIDY
SPIDY has no vision model (Qwen3-VL is excluded) and uses local screen understanding (UIA / OCR / frame segments). The transferable rules: **invalidate the last observation after any user input or display change**, exclude SPIDY's own overlays from capture, and re-observe before a click.
