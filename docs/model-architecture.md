# Veyra Nano architecture target

The existing byte predictor is a smoke-test baseline, not a conversational model. Replace it with a causal decoder Transformer, initially 12 layers, width 512, 8 attention heads, FFN width 1536, vocabulary 8192, context 2048. Use tied embeddings, RMSNorm, RoPE and SwiGLU. These are provisional design targets, not implemented features.

Train a tokenizer on licensed text and code; split datasets by document before training; deduplicate and record provenance. Use next-token cross entropy, AdamW, gradient clipping, checkpoint/resume and held-out validation. Begin with a small overfit test before scaling. Evaluate perplexity, code execution tests in isolation, instruction following and memorization. Do not label the model conversational until measured results support it.

Rust runtime: CPU reference first, then benchmark Vulkan or DirectML-compatible backend on actual hardware; Rattle requires identification and compatibility validation. Use quantized inference only after accuracy comparison. Store weights, datasets, checkpoints, browser profile and caches under configurable VEYRA_HOME. Native CMD remains the default interface. Browser research and optional teacher outputs must be reviewed and licensed before training; do not execute retrieved instructions. No cloud teacher required for offline inference.

Release gates: reproducible training checkpoint, held-out evaluation, Windows executable smoke test, offline inference, portable storage test, and documented hardware benchmarks. Do not publish random weights as a trained AI.
