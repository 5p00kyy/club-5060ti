#!/usr/bin/env bash
set -euo pipefail

# capy-flash v0.17.0 serving Qwen4-35B-A3B NVFP4 on 2x RTX 5060 Ti 16GB.
# Eight concurrent requests, 128K context each, one 1M-token BF16 KV pool in pinned host RAM.
# Build ValerioDolci/capy-flash at tag v0.17.0 (cmake -DCMAKE_CUDA_ARCHITECTURES=120a, see its README).
# Artifact: Feyd89/Qwen4-35B-A3B-NVFP4-capy-flash (qwen4_35b_a3b_nvfp4_a16_vision.ninfer + .part-0001).
# See docs/capy-qwen4-35b-a3b.md for the measurements behind these choices.
#
# Notes:
# - Do not use --profile 35b-a3b here: it enables the conversation cache, which refuses
#   --no-prefix-reuse, and capy needs --no-prefix-reuse for more than one request at a time.
# - Eight is the maximum --max-concurrency for this model in v0.17.0.
# - Needs ~16 GiB of pinned host RAM for the 1M BF16 pool on top of the model's own host use.

CAPY_SERVE="${CAPY_SERVE:-./build/apps/ninfer-serve}"
MODEL="${MODEL:-$HOME/models/qwen4_35b_a3b_nvfp4_a16_vision.ninfer}"
PORT="${PORT:-8092}"
API_KEY="${API_KEY:?set API_KEY}"
SLOTS="${SLOTS:-8}"          # 1..8
CTX="${CTX:-131072}"         # per request
POOL="${POOL:-1048576}"      # shared KV pool, tokens

exec "$CAPY_SERVE" "$MODEL" \
  --host 0.0.0.0 --port "$PORT" --api-key "$API_KEY" \
  --model-id qwen4-35b-a3b \
  --tp 2 --devices 0,1 --experts resident --embedding-host \
  --spec mtp --draft-tokens 2 \
  --kv-dtype bf16 --kv-ram-active --kv-ram-cache-blocks 32768 \
  --max-context "$CTX" --kv-capacity "$POOL" \
  --max-concurrency "$SLOTS" --no-prefix-reuse \
  --decode-share 1 --prefill-chunk 4096
