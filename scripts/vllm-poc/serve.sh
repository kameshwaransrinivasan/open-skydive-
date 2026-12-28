#!/usr/bin/env bash
# SPIDY vLLM proof of concept: start a local vLLM server for Qwen3.5-2B inside WSL2, bound to 127.0.0.1 only.
# CHECKPOINT=Qwen/Qwen3.5-2B (official BF16, 4.55 GB of weights: larger than the 4 GB GPU, expected to fail) or a 4-bit
# community quantization of the SAME model, e.g. cyankiwi/Qwen3.5-2B-AWQ-4bit (2.50 GB; not published by Qwen).
# Flags keep memory minimal: one sequence, 8192 context, no CUDA graphs, at most 6 images or 1 video per prompt.
# Flag names change between vLLM versions: check `vllm serve --help` if one is refused, and record the change.
set -euo pipefail
. ~/spidy-vllm/.venv/bin/activate
CHECKPOINT="${CHECKPOINT:-cyankiwi/Qwen3.5-2B-AWQ-4bit}"
UTIL="${UTIL:-0.80}"
exec vllm serve "$CHECKPOINT" \
  --served-model-name qwen3.5-2b \
  --host 127.0.0.1 --port 8000 \
  --max-model-len 8192 --max-num-seqs 1 --enforce-eager \
  --gpu-memory-utilization "$UTIL" \
  --limit-mm-per-prompt '{"image": 6, "video": 1}' \
  --media-io-kwargs '{"video": {"num_frames": -1}}' \
  --trust-request-mm-kwargs \
  2>&1 | tee ~/spidy-vllm/serve.log
