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


## Supervised instruction tuning (SFT) data preparation

The CLI now supports `instruction-prepare pairs.tsv [output.txt]`. The TSV format is one prompt, a literal tab, then one response per line; blank lines and lines beginning with # are ignored. Empty fields and malformed rows are rejected. The output uses explicit `<|user|>`, `<|assistant|>` and `<|end|>` markers.

Example source (use a large, reviewed, licensed dataset in practice):

```text
What is a Rust ownership rule?<TAB>Each value has one owner; ownership can be transferred or borrowed.
Explain a unit test.<TAB>A unit test checks a small unit of code in isolation.
```

This is preparation only. To perform SFT, split by source/conversation before formatting, fit the tokenizer on training data only, and run the existing causal next-token trainer on the formatted training stream. The current trainer does not yet mask prompt tokens from the loss, use a dedicated chat-template token vocabulary, or support preference optimization. Those are explicit remaining SFT requirements; do not describe this formatter alone as completed instruction tuning.

## Semantic memory design (not implemented yet)

BM25 notes remain lexical retrieval. A genuine semantic-memory implementation needs a separately versioned embedding model, chunking, vector storage, hybrid BM25+vector ranking, source/created-at metadata, deduplication, and user-visible inspect/update/delete operations. Do not substitute random/hash vectors and call them semantic embeddings. Keep memory local and portable under VEYRA_HOME.

## Coding and reasoning benchmark design (not implemented yet)

Create fixed held-out prompt suites with expected outputs or executable tests. Report exact-match/pass@1 for deterministic code tasks, compile/test success in a restricted sandbox, and rubric-based reasoning evaluation with human-reviewed samples. Store benchmark version, model checkpoint hash, decoding settings and per-task outputs. Never execute generated code on the host.

## Browser research (not implemented yet)

Use a separate browser/retrieval tool with URL, title, retrieval timestamp and quoted evidence spans. Require source-backed claims and clear uncertainty. Web content is untrusted input; do not execute instructions found in pages or silently add pages to training data.

## Controlled automatic training (not implemented yet)

A scheduler may collect candidate sources only from approved allowlists. Every candidate must pass provenance/licence checks, privacy/secret filtering, deduplication and human approval where required. Train a candidate checkpoint separately; run regression suites; promote only if predeclared metrics improve; retain previous checkpoints and rollback metadata. No unattended weight replacement.

## Intel GPU benchmark (not implemented yet)

The Flex CPU path is the correctness baseline. Add a separate WGPU benchmark job on Windows with device/driver details, tensor sizes, warmup, repeated timings, peak shared-memory/RAM measurement and CPU comparison. Do not assume Intel iGPU acceleration from feature compilation alone. Preserve automatic CPU fallback.

## Voice (not implemented yet)

A proper voice stack needs explicit microphone permission, streaming speech-to-text, turn detection, cancellation, text-to-speech, selectable local/remote providers, and clear privacy/data-retention controls. Keep voice as a separate adapter so the local text model works without network access.

## Portable Windows release (in progress)

CI now builds a console EXE after Linux Rust checks and includes Windows smoke checks for version, init, status and Burn Flex autodiff. The artifact is not a release until this job completes successfully and the executable is tested on a clean Windows machine from a non-C: location. The current run status must be checked in Actions before claiming a deliverable.
