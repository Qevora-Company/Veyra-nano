# Veyra Nano 0.1.0 training workflow

## Model architecture

The Burn-backed Nano model uses an 8,192-token vocabulary, 12 causal Transformer blocks, width 512, 8 attention heads, FFN width 2,048 and context length 2,048. It uses learned token embeddings, sinusoidal position encoding, pre-normalized attention/FFN residual blocks, final layer normalization and a language-model output head. The causal mask is applied at every forward pass. This is an approximately 46M parameter design, depending on layer parameter accounting.

## Prepare and train

Use a UTF-8 corpus with one document per line. Only use datasets with licenses permitting model training. Keep source provenance and remove personal data, secrets, near duplicates and evaluation contamination.

```powershell
# Build the BPE tokenizer from the corpus
Veyra.exe tokenizer-train corpus.txt 2000

# Clean, deduplicate and split documents
Veyra.exe prepare corpus.txt 5

# Train on the training split; optionally pass validation split
Veyra.exe train-transformer veyra-data/datasets/train.txt 1 128 veyra-data/datasets/validation.txt
```

Training performs next-token cross entropy, Burn autodiff, AdamW, gradient norm clipping and saves a model burnpack checkpoint plus optimizer state for each epoch. A final `nano.latest.bpk` checkpoint is written for inference. The current CLI starts a new optimizer/model for each invocation; full optimizer-state resume is a follow-up requirement, not yet exposed as a command.

## Chat

```powershell
Veyra.exe chat
```

Chat loads the trained Burn checkpoint, uses top-k temperature sampling, and inserts BM25-retrieved local notes into the prompt when relevant. Training and inference use Burn runtime backend selection, preferring an enabled GPU backend when available. Set `BURN_DEVICE=Flex` before launching to force the portable pure-Rust CPU backend. A WGPU adapter and driver are required for GPU execution. GPU selection and performance benchmarking remain separate work.

## Evaluation

The CLI can report held-out next-token validation loss when a validation file is supplied. A lower loss is useful evidence of language-model learning, but does not prove instruction-following, coding ability or reasoning. Those require separately curated held-out benchmarks and sandboxed execution for code.

## Hardware

The default architecture is a substantial model for a 16 GB RAM CPU-only laptop. Use a smaller NanoConfig for local smoke training and a suitable GPU/cloud machine for serious pretraining. The code does not include trained weights; training data, compute time and evaluation are required before calling the model capable.
