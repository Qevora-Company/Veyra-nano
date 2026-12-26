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

## Website teachers — no API key

The preferred teacher workflow is now native console capture from the user's
DeepSeek or Qwen website. Use only a provider/account that permits the intended
use of its output for training. Veyra opens the website, displays each reviewed
prompt, collects pasted answers, resumes unfinished exports, and writes the
same approved JSONL format used by the neural candidate trainer.

```powershell
Veyra.exe teacher-web deepseek ./examples/website-teacher-prompts.jsonl ./teacher.jsonl --allow-provider-training --auto-verify-arithmetic
# Or choose qwen. Copy each displayed prompt into the website, submit it there,
# then paste the response into Veyra and type /done on its own line.
# /skip skips a prompt; /quit ends the session. Rerun to resume.
```

No website login is automated, no API key is requested, and no browser session
cookies are read. The default browser is opened normally. To use a Chromium
portable browser you have installed on your selected drive:

```powershell
$env:VEYRA_BROWSER_EXE = (Join-Path $PWD "browser/chrome.exe")
Veyra.exe teacher-web qwen ./examples/website-teacher-prompts.jsonl ./teacher.jsonl --allow-provider-training
```

An isolated Chromium profile is placed under `VEYRA_HOME/browser/<provider>`.
If opening the browser is unavailable, use `--no-open` and navigate manually.
This is human-mediated website collection, not unattended site automation.
The eight sample prompts are a UI fixture, not enough for model training or
a reliable split. Supply a substantially larger approved prompt set.
Non-arithmetic responses require independent review. Website response text
is never executed. Existing API mode is optional and is not needed.

Use the existing `learn_teacher.py` command with the collected export,
independent retention TSV and optional replay/behavior files to perform actual
Burn neural weight updates, evaluation and safe candidate selection.

## Manual chat, local voice, and corrections

```powershell
Veyra.exe chat
Veyra.exe chat --voice
```

Type naturally at the console, or enter `/listen` to request one Windows SAPI
speech recognition attempt. Use `/voice on` or `/voice off` to control spoken
replies. The system must have a compatible Windows speech recognizer, voice
and microphone installed. The microphone is not opened without /listen.
This speech path is local, uses no cloud API, and is experimental until
verified with real Windows audio hardware. Typed chat stays available.

After a response, type `/correct a better response` to explicitly save a local
human-corrected preference example. No weights are modified by saving feedback.
The resulting `datasets/local-feedback.jsonl` is both compatible with the
teacher importer (chosen answer) and pairwise preference training. Keep
independent approved preference and retention evaluations out of training.

```powershell
python scripts/learn_preferences.py ./Veyra.exe ./veyra-data ./veyra-data/datasets/local-feedback.jsonl ./private-heldout-preferences.jsonl ./retention.tsv ./preference-candidate
```

The candidate workflow uses a reference-free pairwise response likelihood loss
plus a supervised anchor, not reference-model DPO. It requires improvement in
held-out preference margin without reduced preference accuracy or excessive
retention NLL regression. It never modifies active checkpoint files. A trained
candidate can be tried independently and rolled back via VEYRA_HOME. Natural
conversation ability must still be demonstrated by held-out behavior tests.

## One-step website learning and portable commands

After base training, use `Veyra.exe teacher-web-learn deepseek prompts.jsonl teacher.jsonl candidate-01 --allow-provider-training --retention retention.tsv`.
Veyra opens the website and collects reviewed answers; after collection it runs
the isolated neural training/evaluation workflow. Alternatively, use
`Veyra.exe learn-teacher teacher.jsonl candidate-01 --retention retention.tsv`
or `Veyra.exe learn-preferences train.jsonl heldout.jsonl retention.tsv candidate-02`.
The console locates the packaged workflow scripts beside the executable or
through VEYRA_SCRIPTS. Python 3.11+ is used for orchestration (set VEYRA_PYTHON
to a portable Python executable if needed); the model itself remains Rust/Burn.

## Local research and tool proposals

Import a JSONL file containing user-approved website excerpts with bounded text:

`{"title":"Rust overview","url":"https://example.org/rust","text":"Reviewed relevant passage","approved":true}`

```powershell
Veyra.exe research-import ./approved-research.jsonl
Veyra.exe chat
```

Veyra stores the material locally and computes normalized contextual embeddings
from the loaded Transformer. A model/data/tokenizer fingerprint invalidates
the cache when those files change. Hybrid lexical and contextual ranking returns
up to three cited research documents. Because a small or weak model's embeddings
are not necessarily meaningful, retrieval quality must be measured independently.
The citations listed after chat answers are retrieved sources, not proof that
the generated answer used or faithfully represented them. No automatic
web scraping or unrestricted network access is performed.

Use `/tools on` to allow the model to propose read-only calculator or workspace
listing JSON. Veyra asks for explicit YES before any execution, rejects unsupported
operations, and can generate one follow-up response grounded in the result.
Tools remain off by default. Tool format examples are in
`examples/tool-training-smoke.jsonl`; train on larger approved examples to improve
proposal reliability. This does not execute shell commands or autonomous agents.

## Reproducible local training and release

```powershell
# Each corpus source has an entry in corpus-license.json:
# [{"path":"source.txt","license":"verified license","source":"source identifier","training_permitted":true}]
python scripts/train_local.py ./Veyra.exe ./new-data ./licensed-corpus ./corpus-license.json ./approved-conversations.jsonl ./private-behavior.jsonl --profile compact --epochs 2 --sft-epochs 3
```

The driver hashes sources, splits data before fitting the tokenizer, trains the
actual Transformer, evaluates held-out instruction NLL and behavior, and writes
a report. It rejects known exact prompt leakage and refuses to overwrite another
model home. It cannot prove licenses or detect all semantic leakage. Larger
legally usable training data and sufficient hardware must still be supplied.

```powershell
cargo build --release
python scripts/package_portable.py ./target/release/veyra-nano.exe ./new-data ./private-behavior.jsonl ./Veyra-Nano-Windows-x64.zip
```

The packaging script checks PE x64, new-home launch, CPU autodiff, and the exact
staged executable/model. It requires at least 100 scored independent behavior
turns, 10 each in reasoning, typo, context and conversation categories, and at
least 75% exact-match accuracy overall and in each required category. Only then
does it package Veyra.exe, trained checkpoints, tokenizer, scripts and checksums.
It does not package browser profiles, API credentials, memory, or conversations.
This gate is conservative and necessary, not sufficient for a production release.

### Optional portable Chromium installation

If you prefer a separate research browser instead of the system browser,
set VEYRA_PLAYWRIGHT_VERSION to a current supported Playwright 1.x release and run the optional installer:

```powershell
python scripts/install_browser.py ./veyra-data --playwright-version $env:VEYRA_PLAYWRIGHT_VERSION --confirm-download
```

This explicitly downloads the chosen Playwright package and its Chromium
distribution using the official installer, with package files, browser
binaries, temporary files and browser profiles placed under the selected home.
The stored executable locator is relative, so moving the data folder between
drives does not hardcode its old address. No teacher API is required.
If installation or platform dependencies fail, the normal installed browser
and manually selected VEYRA_BROWSER_EXE remain available. No unattended
website posting or extraction is performed. The installer requires network
access and applicable distribution terms and has not been run in CI.

## Continuous website teacher learning (no API)

Veyra's Rust/Burn Transformer performs the actual forward pass, causal
next-token training, backpropagation and AdamW updates. Python coordinates
files and evaluation; the chat runtime does not look up a question/answer table.
A smoke model is not suitable for conversation. Full language pretraining on
diverse licensed text and multi-turn instruction tuning are prerequisites.
Training from scratch is compute-intensive: use a GPU training machine when
available, verify its driver/backend with burn-check, and measure tokens/s.

Pretrain with `scripts/train_local.py` as documented above. For larger devices
set `--batch-size 4 --backend wgpu` (adjust to actual memory and measurements).
An AdamW update now uses a real microbatch of sequences; the terminal prints
actual trained tokens and throughput. Each completed epoch saves a latest
checkpoint; interrupted training can resume weights with a fresh optimizer,
not an exact dataloader/optimizer resume. Do not mistake NLL for intelligence.

DeepSeek's [Terms of Use](https://cdn.deepseek.com/policies/en-US/deepseek-terms-of-use.html)
permit training other models using allowed outputs while restricting automated
website extraction. Veyra therefore uses manual website interaction, not
browser scraping, session interception, background clicking, or APIs.
Use only prompts you have permission to share and independently verify answers.

1. Launch `Veyra.exe`, choose 4, select DeepSeek, and supply your reviewed prompt
   JSONL (at most 100 distinct prompts per session). The batch collector sends
   up to 12 reviewed questions in one copy/paste request, verifies exact integer
   arithmetic, and saves only accepted examples. The small shipped prompt file
   is a workflow fixture; use a real approved training prompt collection.
2. Use a separate held-out TSV and private generated-answer JSONL benchmark.
   Neither must share training questions. Include reasoning, typo tolerance,
   contextual turns and conversational questions.
3. Choose 7 or use PowerShell (Python 3.11+ for orchestration):

```powershell
.\Veyra.exe teacher-auto .\veyra-data\datasets\teacher-inbox --retention .\heldout.tsv --behavior .\private-behavior.jsonl --watch
```

The watcher waits for at least 32 distinct reviewed responses by default,
deduplicates across rounds, rejects contradictory/incorrect or overlapping
examples, and trains a separate candidate using the last accepted weights.
It requires improvement on new held-out teacher data, bounded retention loss,
and no drop in any scored behavior category. Optional `--replay train.tsv`
mixes previous approved training data. If a round fails its quality gate, the
last accepted model remains active. Rejected batches are recorded, not blindly
retrained forever. The original model and candidates stay under sibling
portable directories; reopening chat loads the last accepted model, retaining
the same conversation/memory storage. To use original weights instead:

```powershell
$env:VEYRA_BASE_ONLY = "1"
.\Veyra.exe chat
Remove-Item Env:VEYRA_BASE_ONLY
```

The watcher cannot create a capable base model from a few small teacher
batches. No production weights or general conversation quality are claimed until
large-corpus training and independently scored benchmarks actually pass.
