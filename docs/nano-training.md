# Veyra Nano 0.1.0 training workflow

## Model architecture

The optional `VEYRA_PROFILE=nano` architecture uses a fitted BPE vocabulary, 12 causal Transformer blocks, width 512, 8 attention heads, FFN width 2,048 and context length 2,048. The default smoke profile is smaller. It uses learned token embeddings, sinusoidal position encoding, pre-normalized attention/FFN residual blocks, final layer normalization and a language-model output head. The causal mask is applied at every forward pass. This is an approximately 46M parameter design, depending on layer parameter accounting.

## Prepare and train

Use a UTF-8 corpus with one document per line. Only use datasets with licenses permitting model training. Keep source provenance and remove personal data, secrets, near duplicates and evaluation contamination.

```powershell
# Clean, deduplicate and split documents
Veyra.exe prepare corpus.txt 5

# Fit only on TRAIN data
Veyra.exe tokenizer-train veyra-data/datasets/train.txt 2000

# Train on the training split; optionally pass validation split
Veyra.exe train-transformer veyra-data/datasets/train.txt 1 128 veyra-data/datasets/validation.txt
```

Training performs next-token cross entropy, Burn autodiff, AdamW and gradient norm clipping, and saves model and optimizer records per epoch plus `nano.latest.bpk` for inference. Although optimizer records are written, the CLI does not yet restore model and optimizer state to resume an interrupted run; do not describe training resume as complete.

## Chat

```powershell
Veyra.exe chat
```

Chat loads the trained Burn checkpoint, uses top-k temperature sampling, and inserts BM25-retrieved local notes into the prompt when relevant. Training and inference default to Flex CPU. Set `VEYRA_BACKEND=intel` for explicit WGPU integrated-adapter selection and run `gpu-check` on the target hardware. Do not claim Intel GPU acceleration until a device-specific benchmark passes.

## Evaluation

The CLI can report held-out next-token validation loss when a validation file is supplied. A lower loss is useful evidence of language-model learning, but does not prove instruction-following, coding ability or reasoning. Those require separately curated held-out benchmarks and sandboxed execution for code.

## Hardware

The larger nano architecture is substantial for a 16 GB RAM CPU-only laptop. Use a smaller NanoConfig for local smoke training and a suitable GPU/cloud machine for serious pretraining. The code does not include trained weights; training data, compute time and evaluation are required before calling the model capable.

## Nextgen Phase 3 (experimental)

For larger permitted corpora use JSONL files with a `text` field, or UTF-8
text files with one document per line. Keep an independent benchmark that never
enters the tokenizer fit or training sets.

```powershell
$env:VEYRA_HOME = (Join-Path $PWD "veyra-data")
python scripts/prepare_pretraining.py ./licensed-corpus ./prepared
$env:VEYRA_TOKENIZER_SAMPLE_BYTES = "1048576"
Veyra.exe tokenizer-train ./prepared/train.txt 2000
$env:VEYRA_PROFILE = "compact"
Veyra.exe train-transformer ./prepared/train.txt 1 128 ./prepared/validation.txt
```

The CLI now samples the tokenizer corpus within a bounded byte budget and
streams pretraining and validation windows, scoring the tail too. The budget
controls retained text, not total training RAM. BPE fitting is still CPU-heavy.
Use `VEYRA_PROFILE=smoke` and smaller overrides for a quick correctness run;
`nano` is for substantially more compute. Weight-only resume is supported
with `VEYRA_RESUME_WEIGHTS=1` and identical architecture settings; optimizer
records are still not restored. Never replace a tokenizer for existing weights.

### Optional teacher learning

Use only a provider/API/model for which your account's applicable terms permit
both the requests and use of the resulting examples in training. Review prompts
before sharing; no browser login automation or scraping is performed.

```powershell
# prompts.jsonl contains {"prompt":"What is 23 * 17?","category":"arithmetic"}
# Set VEYRA_TEACHER_API_KEY securely in your environment first.
python scripts/request_teacher.py prompts.jsonl teacher.jsonl --provider deepseek --endpoint $env:VEYRA_TEACHER_ENDPOINT --model $env:VEYRA_TEACHER_MODEL --allow-provider-training --auto-verify-arithmetic
```

For Qwen use `--provider qwen` and the appropriate authorized compatible endpoint
and model. The optional arithmetic checker independently validates exact integer
addition, subtraction and multiplication. Other responses, including reasoning
explanations, remain unapproved until independently reviewed; remove false
answers and set `approved: true` only for correct, permitted examples.
Conflicting normalized prompts are discarded by the importer.

```powershell
Veyra.exe eval-instructions ./retention.tsv base
python scripts/learn_teacher.py ./Veyra.exe ./veyra-data ./teacher.jsonl ./candidate-01 --retention ./retention.tsv --replay ./approved-train.tsv
```

The retention TSV must be independent of ALL training and tokenizer data.
Teacher train/validation prompts are disjoint; exact normalized collisions with
retention/replay are checked. Near-duplicate and semantic contamination still
require external review. Training performs actual Burn SFT in an isolated
snapshot. The gate requires lower assistant-token NLL on held-out teacher
examples and at most +0.02 NLL regression on the retention set. A rejected
checkpoint is discarded; the original model is not modified. Accepted
candidates include hashes and metrics and can be tried via `VEYRA_HOME`
pointing to the candidate; restore the original path to roll back. The candidate
does not copy private conversation histories. NLL is not a test of reasoning,
natural responses or instruction following. Those remain separate release gates.

### Phase 4–5 evaluation foundation

`Veyra.exe ask "first question" "follow-up question"` generates deterministic
neural answers using the same bounded, role-delimited history as interactive
chat, returns JSON, and does not read or write chat history. This is not a
retrieval/keyword fallback.

Maintain a private JSONL task benchmark with categories covering typos, slang,
unseen arithmetic and multi-turn facts. Each line looks like
`{"category":"context","turns":["My name is Iris.","Who am I?"],"expected":[null,["Iris","Your name is Iris"]]}`.
Use different names/questions from the training set; never include this benchmark
in tokenizer training, teacher requests, replay or instruction training.

```powershell
python scripts/evaluate_behavior.py ./Veyra.exe ./veyra-data ./private-benchmark.jsonl ./behavior-report.json --min-accuracy 0.75
```

Exact matching is deliberately conservative and cannot judge all paraphrases.
To reject teacher updates that reduce task accuracy, add
`--behavior ./private-benchmark.jsonl` to `learn_teacher.py`. Review per-category
results and require an independent, larger human-checked evaluation before
calling any checkpoint capable.
