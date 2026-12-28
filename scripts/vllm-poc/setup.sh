#!/usr/bin/env bash
# SPIDY vLLM proof of concept: run INSIDE WSL2 Ubuntu (not on Windows). Creates ~/spidy-vllm with a Python venv and vLLM.
# The Qwen3.5-2B model card asks for vLLM from the main branch (nightly wheels) for Qwen3.5 support.
# Usage: bash setup.sh            (needs internet; downloads several GB of wheels)
set -euo pipefail
nvidia-smi || { echo "The GPU is not visible inside WSL. Update the NVIDIA Windows driver (WSL CUDA support) and retry."; exit 1; }
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
mkdir -p ~/spidy-vllm && cd ~/spidy-vllm
uv venv --python 3.12 .venv
. .venv/bin/activate
uv pip install vllm --torch-backend=auto --extra-index-url https://wheels.vllm.ai/nightly
python - <<'PY'
import torch, vllm
print({"vllm": vllm.__version__, "torch": torch.__version__, "cuda": torch.version.cuda, "gpu": torch.cuda.get_device_name(0), "cc": torch.cuda.get_device_capability(0), "free_total_bytes": torch.cuda.mem_get_info()})
PY
