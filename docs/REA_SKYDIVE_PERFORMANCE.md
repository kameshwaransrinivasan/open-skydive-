# REA Skydive Performance (Stage 1)

All values OBSERVED on the owner's laptop unless labelled. Sampling ≈450 ms (observer) or 250 ms (REA).

| Metric | Value | Source |
|---|---|---|
| Idle (no session) | 0 % CPU over 3 s; private 174 MB; WS 24 MB; 44 threads; 2,061 handles | REA `sample_windows_process` (admin) |
| Idle baseline (earlier) | private ≈107 MB, 23 threads | observer, before first session |
| Session open latency | composer foreground → UDP endpoints ≈0.9 s | L01 |
| Active task | CPU 2–9 % of all cores; private 188–255 MB; 54–100 threads | L01 |
| Idle connected session | CPU 0–3 %; private ≈265 MB; ~96 threads | L02 |
| App launch via Search | ≈2.3 s (Search → Start → Notepad foreground) | L01 |
| Typing | "skydive test one" appeared in < 0.5 s | L01 |
| First action → task complete | ≈4.3 s | L01 |
| Peak reported working set | 414 MB | REA |
| Voice-to-action latency | — | NOT MEASURED |
| Video fps / bitrate | — | UNKNOWN |
| Injection acknowledgement budget | 0.5 s per action; hook start wait 1.0 s; position re-assert back-off 10 → 500 ms; release poll 2 ms | CONFIRMED BY REA (Ghidra constants) |
