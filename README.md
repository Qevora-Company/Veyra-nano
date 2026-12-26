# Veyra Nano 0.1.0

Qevora's Rust-first local language-model research project. This is a development preview, **not yet a finished general-purpose AI assistant**.

## Current implementation

- Burn 0.22.1 tensor runtime with Flex CPU and experimental explicit WGPU selection.
- Decoder-only Transformer language-model path with token embeddings, positional encoding, causal attention mask, Transformer blocks, normalization and vocabulary projection.
- Byte-level BPE tokenizer training and serialization.
- UTF-8 corpus cleaning, exact deduplication and deterministic train/validation split.
- Next-token cross-entropy training with Burn automatic differentiation and AdamW.
- Streaming corpus training, bounded tokenizer fitting, epoch model and optimizer checkpoints, and held-out next-token / assistant-token evaluation.
- Optional approved API teacher imports, isolated SFT candidates, retention and optional task-accuracy regression gates.
- Stateless deterministic multi-turn `ask` and exact-match behavioral evaluation.
- Local BM25 keyword-retrieval notes.
- Persistent multi-turn console conversation history stored under `VEYRA_HOME/conversations/`.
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

Chat stores completed turns locally in `veyra-data\\conversations\\default.log` (or under the directory selected by `VEYRA_HOME`). It restores recent turns on the next launch. Use `/reset` to clear saved history, `/remember <text>` to save a note, `/recall <query>` to retrieve notes, and `/exit` to quit. A missing model checkpoint is reported clearly; Veyra does not create fake/random weights.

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

See [training workflow](docs/nano-training.md) and [device selection](docs/compute-backend.md) for reproducible commands and limitations.

## Current limitations

- No pretrained or production-trained Nano weights are included. Training a capable model requires a large, diverse, curated and licensed corpus, significant compute, and measured evaluation.
- Supervised fine-tuning is implemented with assistant-response-only loss masking and a `train-instructions` command. It still requires a sufficiently trained base checkpoint and a large, reviewed, licensed prompt/response dataset. Preference tuning and verified coding/reasoning capability are not yet available.
- Memory is BM25 keyword retrieval, not semantic/vector memory.
- Optional teacher API requests and a reviewed/arithmetically verified learning workflow are available; browser research, voice and fully autonomous learning across general domains remain unfinished.
- Intel integrated/discrete WGPU selection is implemented, but actual device testing is required; Flex CPU remains the default.
- Windows build and runtime smoke tests are being added to CI; do not treat an artifact as a release until those tests pass.

## Development gates

A production release requires passing causal-mask and gradient tests, tiny-corpus overfit and checkpoint reload tests, meaningful pretraining, held-out evaluations, a documented model card, portable-path tests, and successful Windows EXE launch tests.

Model-generated code must never execute directly on the host. Any future coding execution feature must use a restricted sandbox without secrets or unrestricted network/filesystem access.
