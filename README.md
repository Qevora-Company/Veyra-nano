# Veyra Nano 0.1.0

Copyright © 2026–2027 Qevora (QevoraAI / Qevora-Company), for its original contributions. See [copyright and provenance](COPYRIGHT.md).

Qevora's Rust-first local language-model research project. This is a development preview, **not yet a finished general-purpose AI assistant**.

## Current implementation

- Burn 0.22.1 tensor runtime with Flex backend.
- Decoder-only Transformer language-model path with token embeddings, positional encoding, causal attention mask, Transformer blocks, normalization and vocabulary projection.
- Byte-level BPE tokenizer training and serialization.
- UTF-8 corpus cleaning, exact deduplication and deterministic train/validation split.
- Next-token cross-entropy training with Burn automatic differentiation and AdamW.
- Epoch model and optimizer checkpoints, plus validation-loss calculation.
- Local BM25 keyword-retrieval notes.
- Console-first Windows CLI; no browser UI is opened.

## Build

Install stable Rust, then:

```powershell
cargo test --all-targets
cargo build --release
```

The executable is `target/release/veyra-nano.exe` on Windows. Rename it to `Veyra.exe` if desired.

## Prepare a real training corpus

Create `datasets\corpus.txt` as UTF-8 text with one reasonably sized document per line. Use content you have permission to train on. A handful of sample sentences is only a pipeline test and will not create a useful assistant.

```powershell
Veyra.exe init
Veyra.exe prepare datasets\corpus.txt 10
Veyra.exe tokenizer-train veyra-data\datasets\train.txt 2000
Veyra.exe train-transformer veyra-data\datasets\train.txt 1 64 veyra-data\datasets\validation.txt
Veyra.exe status
Veyra.exe chat
```

The order matters: split first, then fit the tokenizer on the training split only, then train and evaluate. Increase epochs and sequence length only after a small smoke test succeeds and hardware memory/throughput have been measured.

Set `VEYRA_HOME` to choose a data directory on any drive:

```powershell
$env:VEYRA_HOME = "D:\VeyraData"
Veyra.exe init
```

## Supervised instruction fine-tuning

After pretraining a base checkpoint and fitting the tokenizer on the permitted training corpus, create a UTF-8 TSV file with one prompt, a literal tab, and one response per line. Do not include untrusted/private material or evaluation examples.

```powershell
Veyra.exe train-instructions datasets\instructions.tsv 1 0.0001
```

The command requires `veyra-data\models\nano.latest.bpk`, loads those pretrained weights, masks prompt positions out of the loss, trains only on assistant response tokens, and writes `instructions.latest.bpk`. Chat prefers that fine-tuned checkpoint when it exists. This is supervised fine-tuning, not proof of assistant quality; evaluate on held-out examples before relying on it.

## Current limitations

- No pretrained or production-trained Nano weights are included. Training a capable model requires a large, diverse, curated and licensed corpus, significant compute, and measured evaluation.
- Supervised fine-tuning is implemented with assistant-response-only loss masking and a `train-instructions` command. It still requires a sufficiently trained base checkpoint and a large, reviewed, licensed prompt/response dataset. Preference tuning and verified coding/reasoning capability are not yet available.
- Memory is BM25 keyword retrieval, not semantic/vector memory.
- No browser/research integration, voice interface, or automatic continual learning.
- GPU acceleration on Intel integrated graphics has not been verified; Flex CPU is the current correctness baseline.
- Windows build and runtime smoke tests are being added to CI; do not treat an artifact as a release until those tests pass.

## Development gates

A production release requires passing causal-mask and gradient tests, tiny-corpus overfit and checkpoint reload tests, meaningful pretraining, held-out evaluations, a documented model card, portable-path tests, and successful Windows EXE launch tests.

Model-generated code must never execute directly on the host. Any future coding execution feature must use a restricted sandbox without secrets or unrestricted network/filesystem access.

## Separate Kestrel research checkpoints

The experimental Kestrel model is separate from Nano. Its three 2.4M-parameter checkpoint variants, tokenizer and data provenance manifest are available in the [version-pinned checkpoint directory](https://github.com/Qevora-Company/Veyra-nano/tree/d2c2fd163a9308ac2fa837bd13f175b34e61e357/checkpoints). See the [published SHA-256 checksums](https://github.com/Qevora-Company/Veyra-nano/blob/df13cfb61d9d57829ae63128e42394193c8609e4/checkpoints/SHA256SUMS.txt) and [measured limitations](https://github.com/Qevora-Company/Veyra-nano/blob/d2c2fd163a9308ac2fa837bd13f175b34e61e357/docs/results.md). These are research checkpoints, not the externally hosted models used by the Veyra chat platform. Review applicable dataset and model terms before redistribution.
