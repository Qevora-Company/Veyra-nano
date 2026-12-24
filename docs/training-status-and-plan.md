# Veyra Nano — verified status and training roadmap

## Verified implementation in this repository

- Rust crate with Burn 0.22.1 and Flex backend.
- Decoder-only language-model path: token embeddings, positional encoding, Transformer encoder blocks with a causal attention mask, final normalization and vocabulary projection.
- Byte-level BPE tokenizer with merge training and save/load.
- UTF-8 document cleaning, deduplication and deterministic train/validation split.
- Next-token cross-entropy training with Burn autodiff and AdamW, gradient clipping, epoch checkpoints and validation-loss calculation.
- Local persistent notes with BM25 keyword retrieval (not semantic embeddings).
- CLI commands for initialization, corpus preparation, tokenizer training, training, status, diagnostics and chat generation.

The new repository's Ubuntu CI has passed `cargo check --all-targets` and `cargo test --all-targets` on commit `062a53db`. This validates compilation and the tests present at that commit; it does not prove the model is a capable assistant or that Windows release packaging works. A Windows build was started but cancelled when a later commit triggered the same concurrency group. The workflow has since been changed to avoid cancelling active builds.

## Important limitations — not complete

- No capable pretrained or trained Nano weights are included. A tiny smoke-test corpus only proves that the training pipeline runs; it cannot produce a useful assistant.
- The tokenizer is byte-level BPE, not a multilingual production tokenizer with a reserved special-token scheme.
- Instruction tuning and preference tuning are not implemented.
- Coding and reasoning datasets, benchmarks and evaluations are not implemented.
- Memory is BM25 keyword retrieval, not semantic/vector retrieval or a structured long-term memory system.
- Browser integration, source-grounded research and citations are not implemented.
- Automatic data collection, safety/licence filtering, scheduled retraining, regression gates and rollback are not implemented.
- Voice input/output and a graphical chat interface are not implemented.
- GPU acceleration has not been verified on the user's Intel integrated graphics. Flex CPU is the correctness baseline.
- The failure watcher needed a GitHub expression/token escaping fix; its corrected workflow must be observed on a subsequent failed run to verify it.
- The Windows EXE has not yet completed a successful end-to-end build and launch test.

## Correct smoke-test workflow

Use a meaningful UTF-8 corpus with one document per line. First split the corpus, then train the tokenizer on the training partition only to avoid tokenizer exposure to validation text:

```powershell
Veyra.exe init
Veyra.exe prepare datasets\corpus.txt 10
Veyra.exe tokenizer-train veyra-data\datasets\train.txt 2000
Veyra.exe train-transformer veyra-data\datasets\train.txt 1 64 veyra-data\datasets\validation.txt
Veyra.exe status
Veyra.exe chat
```

This is a pipeline smoke test, not a recipe for training a capable general assistant. The corpus must be large, diverse, high quality, permissioned and appropriate for the intended languages and tasks. Do not use the tiny sample corpus as a production training set.

## Training roadmap

1. Validate the architecture with causal-mask tests (changing future tokens must not change earlier logits), finite-gradient checks and numerical tests.
2. Add an end-to-end test that trains a tiny synthetic corpus, writes a checkpoint, reloads it and generates tokens. This is a pipeline correctness test only.
3. Improve the tokenizer with explicit special tokens, robust versioned serialization, and train-only fitting.
4. Build a documented, legally usable multilingual/code corpus; deduplicate it and split by source/document into train, validation and held-out test sets.
5. Pretrain using next-token cross entropy. Log tokens/sec, training/validation loss, learning rate, gradient norm, RAM/VRAM and checkpoint hashes. Support resume from model and optimizer state.
6. Add instruction tuning using a separate permissioned dataset and explicit chat template.
7. Evaluate held-out perplexity, instruction following, Arabic/English quality, coding tasks, reasoning tasks, refusal/safety and hallucination rates. Never claim capability without results.
8. Add semantic retrieval (embeddings + local vector index) alongside BM25, with user controls for inspect, edit and delete.
9. Add browser research as a separate permissioned tool layer with URL/source capture, retrieval dates and citations; do not let web text silently become training data.
10. Add opt-in self-learning: collect candidate examples, filter provenance/licence/privacy, review, train in a separate run, evaluate against regression suites, and promote weights only if quality improves. Keep rollback checkpoints.
11. Add voice input/output and a native chat experience after text inference is stable.
12. Benchmark Intel iGPU support on the actual hardware. Keep CPU fallback; do not claim GPU acceleration until the backend is exercised on that device.

## Hardware and safety

The user's target is 16 GB system RAM and Intel integrated graphics. Start with small CPU smoke tests, short sequence lengths and small batch sizes. Integrated graphics share system RAM; selecting a GPU backend does not guarantee speedup or sufficient memory. Measure actual throughput and peak memory before increasing model size.

Never execute model-generated code directly on the host. Coding evaluations must run in a restricted sandbox without secrets or unrestricted network/filesystem access. Store dataset provenance and reject secrets, personal data, spam, test contamination and unlicensed content.

## Release gates

Do not call Nano a finished AI assistant or publish a production release until the end-to-end training/checkpoint/reload test passes on CI, a meaningful dataset has been trained, held-out evaluations are documented, inference is coherent on representative prompts, portable storage works from a non-C: drive, and the Windows executable passes launch and crash tests.
