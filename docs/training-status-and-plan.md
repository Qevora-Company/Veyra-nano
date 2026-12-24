# Veyra Nano training: verified status and roadmap

## Honest current status

The current `src/model.rs` is a tiny byte-level, one-byte-context predictor (256 input symbols, 32 hidden values, 256 output symbols). It is not a Transformer, not an instruction-following language model, and its greedy output is not meaningful conversation. The current `train` command only trains this toy model on adjacent bytes. The memory notes are a local text file and are not model memory or retrieval-augmented generation. The `approve`/ `learn` commands append/retrain the same toy model; they are not safe continual learning.

`src/attention.rs` contains CPU reference functions for RMSNorm, RoPE, causal attention and SwiGLU. These functions are not assembled into transformer blocks and have no trainable attention projections, MLP weights, embedding, optimizer or end-to-end gradient graph.

## Target Nano architecture (design target, not yet implemented)

- Decoder-only causal Transformer, provisional 12 layers, width 512, 8 heads, FFN 1536, 8,192-token subword vocabulary, context 2,048.
- Token embedding and tied output head; learned Q/K/V/O projections; RoPE; RMSNorm; SwiGLU; residual paths; causal mask.
- Full end-to-end autograd training, AdamW, warmup + cosine decay, gradient clipping, gradient accumulation, validation, deterministic resume checkpoints, mixed precision where supported.
- A tokenizer trained on the actual curated corpus; do not use raw UTF-8 bytes as the production tokenizer.

## Training stages

1. Collect a legally usable, documented corpus of high-quality text and code. Record source URL, license, retrieval date, language and filtering decisions. Exclude secrets, personal data, spam, test contamination and unlicensed material.
2. Deduplicate exact and near-duplicate documents. Split by document/source before tokenization into train/validation/test to prevent leakage.
3. Train tokenizer; freeze and version its vocabulary and merges.
4. Run unit tests for tensor shapes, causal masking (future tokens cannot affect earlier logits), numerical stability, gradient checks and checkpoint round trips.
5. Overfit a tiny synthetic corpus as a smoke test; verify loss falls and generation learns its pattern. This is not proof of general intelligence.
6. Pretrain on the training split with next-token cross entropy. Log training and validation loss, tokens/sec, peak RAM/VRAM, learning rate, gradient norm and checkpoint hashes.
7. Stop on validation deterioration; inspect samples and benchmark held-out perplexity.
8. Instruction-tune on a separate, permissioned high-quality instruction dataset. Evaluate factuality, Arabic/English ability, coding tasks and instruction following.
9. Run code-generation tests in a sandbox with no network, secrets or host filesystem access. Never execute model-generated code directly.
10. Publish a model card with data provenance, limitations, benchmark results, hardware, training time, licenses and hashes.

## How to train the current prototype

The existing prototype can be smoke-tested only, not used to create a useful assistant:

```powershell
# Put a small UTF-8 text corpus in corpus.txt
.\Veyra.exe train corpus.txt 10
.\Veyra.exe chat
```

The command trains a byte bigram toy model. Its generated text will not be useful language. Do not describe it as a trained general-purpose AI.

## Hardware and backend

Keep CPU inference as the correctness baseline. Add GPU only with a tested backend and hardware detection. Hugging Face Candle is a possible Rust tensor/runtime foundation with CPU and CUDA support; CUDA does not imply support for every integrated GPU. Benchmark the actual target iGPU and select a supported backend (for example Vulkan/DirectML only after validating crate/runtime compatibility). Keep a CPU fallback. Rattle remains unintegrated until its identity, API, license and supported hardware are confirmed.

## Release gates

Do not mark Nano as an AI assistant or publish a "trained model" until an end-to-end Transformer, real tokenizer, trained checkpoint, held-out evaluations, offline inference, portable-path tests and reproducible Windows build all pass. The bundled browser, research connector, optional teacher, retrieval index and opt-in reviewed fine-tuning are separate components and must not be represented as implemented until they are.
