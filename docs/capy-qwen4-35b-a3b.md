# capy-flash: Qwen4-35B-A3B on 2x RTX 5060 Ti

[capy-flash](https://github.com/ValerioDolci/capy-flash) v0.17.0 (released 2026-12-04) runs Qwen4-35B-A3B with every routed expert resident on two 16 GB cards: each card holds the half of the experts with its expert-ID parity (8.65 GiB). That matters most when several long requests run at once: on llama.cpp, 16-bit KV for several 128K slots does not fit next to the experts. For a single request llama.cpp is much closer; see [Against GGUF on llama.cpp](#against-gguf-on-llamacpp).

This page is the recipe we settled on for **eight concurrent requests, 128K context each, one 1M-token 16-bit KV pool**, plus the runs that got us there. All numbers come from one machine, measured 2026-12-04 and 2026-12-05. Treat them as a starting point.

## Setup

- 2x RTX 5060 Ti 16GB, PCIe Gen3 x8 each, no P2P, driver 595.58.03, power limit 150 W per card.
- Host: 108 GB RAM, model artifact read from local storage.
- Engine: [ValerioDolci/capy-flash](https://github.com/ValerioDolci/capy-flash) tag `v0.17.0` (`a26d0ce`), built with CUDA 13.2, `CMAKE_CUDA_ARCHITECTURES=120a`.
- Weights: [Feyd89/Qwen4-35B-A3B-NVFP4-capy-flash](https://huggingface.co/Feyd89/Qwen4-35B-A3B-NVFP4-capy-flash), 42.8 GB on disk (NVFP4 experts, includes the MTP head, vision tower and n-gram table).
- Launcher: [`examples/capy-qwen4-35b-a3b.sh`](../examples/capy-qwen4-35b-a3b.sh). Preset: `capy-qwen4-35b-a3b-nvfp4-2x5060ti`. Evidence: [`data/evidence/capy-qwen4-35b-a3b-nvfp4-2x5060ti-131k.json`](../data/evidence/capy-qwen4-35b-a3b-nvfp4-2x5060ti-131k.json).

## Recommended serving flags

```
--tp 2 --devices 0,1 --experts resident --embedding-host
--spec mtp --draft-tokens 2
--kv-dtype bf16 --kv-ram-active --kv-ram-cache-blocks 32768
--max-context 131072 --kv-capacity 1048576
--max-concurrency 8 --no-prefix-reuse
--decode-share 1 --prefill-chunk 4096
```

- **Skip `--profile 35b-a3b` for multi-request serving.** The profile turns on the conversation cache (`--host-kv-mib`, `--host-state-slots`), and v0.17.0 refuses those together with `--no-prefix-reuse`: `--no-prefix-reuse cannot be combined with context-cache capacity options`. More than one request at a time needs `--no-prefix-reuse`, so set the profile's flags yourself.
- **Eight requests is the limit for this model** in v0.17.0. `--max-concurrency 16` exits with `max_concurrency must be in [1,8]`.
- **`--kv-ram-active` keeps the KV cache in pinned host RAM** and copies only the blocks the attention indexer selects to the GPU. That is what makes a 1M pool possible: with the KV in VRAM, `--kv-capacity auto` found room for only 210,496 tokens in total across both cards.
- **`--kv-ram-cache-blocks 32768`** (default 4096) keeps more of those selected blocks on the GPU. It took about 1.3 GB more per card and brought four 60K prompts from 102 s to 80 s.
- **`--decode-share 1`** stops a long prompt from freezing everyone else. Without it, requests already answering drop to 5 to 7 tok/s while a 60K prompt is read; with it they keep 26 to 62 tok/s.
- **`--draft-tokens 2`** (the profile uses 3) gave the biggest jump at eight busy slots: 234 to 271 tok/s total.

## Speed

![Speed](images/capy-qwen4/speed.png)

The chart compares the multi-slot setups (128K per request). The llama.cpp 8-slot run did not measure a 120K prompt, so that bar is missing. Single-request numbers against llama.cpp are in the table further down.

Thinking set to `low` for decode runs, 900-token answers, temperature 0.7. "Long prompt" rows use unique filler text so nothing is cached.

| Metric | Result |
| --- | ---: |
| Decode, 1 request | 147 tok/s |
| Decode, 8 requests | 36 tok/s each, 271 total |
| 4 x 60K prompts at once, until the last first token | 79 s (first tokens at 19, 39, 59, 79 s) |
| 7 requests decoding while a 60K prompt arrives | 21 tok/s each meanwhile; the new prompt's first token at 37 s |
| Repo high-context profile at 131,072 (uncached, unique nonce): two ~115.4K-token retrievals | 2/2 passed, prefill ~2,990 tok/s, 39 s each |
| Same profile: two ~91.8K-token sustained generations, 3,072-token budget | 2/2 passed, 1,864 and 2,408 tokens, 137 to 150 tok/s decode |
| 120K-token prompt, 5 hidden facts (earlier 4-slot config, default prefill chunk) | 5/5 recalled, prefill 2,090 tok/s |
| VRAM per card | 14.9 / 14.3 GB |
| Cold start to healthy, artifact in page cache | about 50 s |

### Tuning runs (8 slots, 128K per request)

| Config | 1 req | 8 busy, total | 4 x 60K wall | Others while a 60K prompt is read | VRAM/card |
| --- | ---: | ---: | ---: | ---: | ---: |
| KV in VRAM, auto pool (210K total) | 146 | 242 | 86 s | 6 to 7 tok/s | 15.3 / 14.7 GB |
| + decode-share 1, prefill-chunk 4096 | 136 | 240 | 72 s | 41 to 48 tok/s | 15.3 / 14.7 GB |
| KV in RAM, 1M pool, decode-share 1 | 140 | 231 | 102 s | 34 to 62 tok/s | 13.3 / 12.7 GB |
| + prefill-chunk 4096, 32K-block cache | 136 | 234 | 80 s | 26 to 51 tok/s | 14.9 / 14.4 GB |
| **+ MTP 2 draft tokens (recommended)** | **147** | **271** | **80 s** | **44 to 62 tok/s** | **14.9 / 14.3 GB** |

KV in RAM against KV in VRAM costs 3 to 5% of decode at eight slots. In exchange the pool is 1M tokens instead of 210K, so all eight requests can hold their full 128K at once.

### 1M context

One request, `--max-context 1048576 --kv-capacity 1048576 --kv-ram-active`, 16-bit KV:

| Prompt | Hidden facts recalled | Time to first token | Prefill |
| ---: | ---: | ---: | ---: |
| 498K tokens | 5/5 | 8.5 min | 972 tok/s |
| 1.04M tokens | 5/5 | 25.7 min | 672 tok/s |

It works, with room to spare on the cards (13.5 / 12.9 GB). Prefill slows as context grows, so treat it as a tool for occasional whole-codebase or whole-archive jobs.

## Against GGUF on llama.cpp

Same cards, Unsloth `UD-Q4_K_XL` (default IQ4_NL n-gram table) on llama.cpp with Qwen4 support (PR #33626, `59b7165`), f16 KV, MTP draft 2, n-gram table on CPU, all layers on GPU (`-ngl 999`). Re-measured 2026-12-05 after a reader pointed out that our first comparison only covered multi-slot setups.

### One request

| Setup | Decode | Prefill, 8K prompt | Prefill, ~96K prompt | Long-context recall |
| --- | ---: | ---: | ---: | --- |
| llama.cpp, 1 slot, 150K, `-sm layer` (default) | 95 tok/s | 2,461 tok/s | 2,206 tok/s | |
| llama.cpp, 1 slot, 150K, `-sm tensor` | 91 tok/s | 1,470 tok/s | 1,462 tok/s | 5/5 facts at 119K |
| **capy v0.17.0, 8-slot config above** | **147 tok/s** | | **~2,990 tok/s at 115K** | 5/5 at 120K, 498K, 1.04M |

For one user at a time capy is about 1.5x faster at decode and 1.3x faster at prompt reading, not the 3x our first version of this page suggested. Tensor split was slower than the default layer split on this pair (PCIe Gen3 x8, no P2P), so we would not use it here.

Decode depends heavily on the workload. These runs are prose at temperature 0.7; a reader with the same cards reports about 140 tok/s decode and 2,250 to 2,430 tok/s prefill up to 96K on code generation with `-sm tensor`, overclocked memory and the BF16 n-gram table. MTP drafts are accepted more often on code, so expect higher numbers there than in our table.

### Several requests

| Setup | 1 req | Every slot busy | 120K prompt | Notes |
| --- | ---: | ---: | ---: | --- |
| llama.cpp, 4 x 32K slots, q8 KV, everything on GPU | 99 | 183 total (4) | n/a | 32K per request only |
| llama.cpp, 4 slots, 256K f16 pool, 128K/request | 54 | 86 total (4) | 509 tok/s | 16 of 40 layers' experts in RAM |
| llama.cpp, 8 slots, same pool | 46 | 93 total (8) | n/a | 22 layers' experts in RAM |
| llama.cpp, `-sm tensor`, 4 or 8 slots, f16 pool of 146K to 192K | | | | did not fit (out of memory) with experts on GPU |
| llama.cpp, f16 KV, 512K pool or larger | | | | did not fit, even with all experts in RAM |
| **capy v0.17.0, 8 slots, 1M bf16 pool, 128K/request** | **147** | **271 total (8)** | **~2,990 tok/s at 115K** | all experts on GPU |

This is where the routes really differ. On llama.cpp every gigabyte of 16-bit KV costs a layer's experts on the GPU, so several long requests at once either do not fit or push experts into system RAM. capy keeps the experts on the GPU and moves the KV to host RAM instead, which is the cheaper thing to move.

**Which to pick:** one user, up to about 150K, and you want the more precise quant (see below): llama.cpp with `UD-Q4_K_XL` and one slot is a good, simpler choice. Several agents or users at once with long context: capy.

## Quality

Our in-house suite (not a public benchmark): 8 tool-calling cases, 70 MMLU-Pro questions (5 per category, fixed seed) and 20 hard coding problems run against hidden tests. Four concurrent requests, `reasoning_effort: high`, 16K output cap, temperature 0.6.

| Model / route | Tools | MMLU-Pro | Hard coding |
| --- | ---: | ---: | ---: |
| Qwen3.8 27B QUASAR, NInfer TP2 (effort medium, 2 concurrent) | 8/8 | 54/70 | 9/20 |
| Qwen4-35B-A3B, llama.cpp UD-Q4_K_XL, q8 KV | 8/8 | 56/70 | 6/20 |
| Qwen4-35B-A3B, llama.cpp UD-Q4_K_XL, f16 KV | 8/8 | 52/70 | 8/20 |
| **Qwen4-35B-A3B, capy NVFP4, bf16 KV** | **8/8** | **53/70** | **7/20** |

All four are within noise of each other at these sample sizes. More than half of the coding answers used the whole 16K output cap, so the coding column says as much about the cap as about the model. The 27B row ran at different effort and concurrency, so it is a reference point, not a matched comparison.

On paper the capy NVFP4 artifact is the less precise of the two quants. Feyd89's figures against the BF16 release: mean KL divergence 0.095, same top token at 91.6% of positions, perplexity x1.011. Unsloth's figures for `UD-Q4_K_XL`: mean KL divergence 0.0375, top token 93.2%. The two were measured differently (1K-token texts against the transformers reference, against 11 llama-perplexity sets), so the comparison is rough, but the gap is real. It did not show up in our small suite above.

## Gotchas

- `reasoning_effort` accepts `none`, `low`, `high`, `xhigh` (and maps `minimal`, `medium`, `max`). Reasoning cannot be fully switched off: `enable_thinking=false` selects the lowest effort.
- Prompts are read one at a time across all slots (about 2,000 to 3,000 tok/s at 60K to 120K). Eight 60K prompts arriving together took 3.4 minutes until the last first token. Spread-out agent traffic sees much less of this.
- Not in v0.17.0 for this model: images together with `--kv-ram-active` (untested by upstream), structured output/grammars, `tool_choice` other than automatic, the conversation cache with more than one request.
- The artifact is 42.8 GB. Keep it on fast storage or in page cache; a cold load from a slow disk can take minutes, and startup with `--experts resident` reads every expert once.

## Caveats

- Single machine, one run per configuration. Differences of a few percent or a few questions are noise.
- The upstream README says multi-request serving "was not measured on this model"; the numbers above are our own.
- Speed rows use filler prose, not real agent transcripts.
- Thanks to the r/LocalLLaMA readers who pushed back on the first llama.cpp comparison; the single-request section exists because of them.
