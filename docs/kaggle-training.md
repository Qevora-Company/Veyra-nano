# Veyra Nano: streamed GPU training, local API and optional images

## Train on Kaggle

1. Open [Kaggle Notebooks](https://www.kaggle.com/code). Import [the notebook](../notebooks/veyra-nano-kaggle.ipynb).
2. Select NVIDIA GPU and enable internet. If the repository is private, attach an authorized source archive and copy its extracted directory to the notebook's REPO location.
3. Review [FineWeb-Edu](https://huggingface.co/datasets/HuggingFaceFW/fineweb-edu) (10B-token sample, 28.5 GB; full dataset 1.3 trillion provider-token estimate), and [Cosmopedia v2](https://huggingface.co/datasets/HuggingFaceTB/smollm-corpus/tree/main/cosmopedia-v2) (122 GB). Both list ODC-BY; the license of the database alone is not a guarantee of all underlying rights. Review the dataset cards, attribution, usage terms, and intended use. Only enable sources you are permitted to use. The examples manifest defaults to unapproved.
4. Run the cells. CUDA compilation and a real autodiff device test must pass before training. Native Burn weights remain independent of any teacher model. TPU and multi-GPU training are not implemented. If CUDA fails, diagnose the actual toolkit/driver error; CPU is available for correctness testing.
5. For a fresh run, choose FineWeb-Edu config `sample-10BT`, `sample-100BT`, `sample-350BT`, or `default` (full). Do not mix overlapping FineWeb samples or change an existing run’s manifest. Start at 1M cumulative tokens, small shards and compact profile, then increase `TARGET_TOKENS`. For continuing, restore the **entire** progress folder, not just the model ZIP. The dataset revisions are pinned on initial execution, exact duplicates tracked in SQLite, and train/validation assignment deterministic. Cursor replay may consume bandwidth after restarting. Shards are committed only when native training and finite held-out loss succeed. Limit sessions by shards; minute limit is checked between shards, not mid-training. The training target is cumulative actual next-token updates, not the provider's token estimate, and can overshoot at a shard boundary. Session limits, training speed and storage can prevent completion; billions/trillions cannot be promised on free Kaggle.
6. Download `veyra-nano-base-weights.zip` from the Kaggle output panel. Extract its `models` and `tokenizers` directories into a **fresh** portable Veyra data directory. Base weights are not chat-ready. Windows default build does not include CUDA; the model format is intended to transfer across backends, but cross-hardware GPU training has not yet been verified.

Example command (after explicitly approving sources):
```bash
python scripts/stream_pretrain.py target/debug/veyra-nano ./training ./approved-sources.json --approve-sources --backend cuda --profile compact --target-tokens 1000000 --max-shards 4 --shard-mib 1
```

The training driver keeps one active and one previous checkpoint, not every checkpoint. It resumes model weights with fresh AdamW state at each shard; optimizer moments are not restored. A failed shard does not advance the cursor or replace the active model. Validation shards differ; finite loss is a sanity check, not proof of quality or a regression comparison. Preserve a separate fixed unseen validation/behavior set and use the existing evaluation and teacher rollback tools before promoting any weights. The current BPE trainer fits a bounded sample and may be slow; the vocabulary is fixed for all resumed shards.

## Make a chat model

The optional Kaggle instruction cell streams reviewed [Smol-SmolTalk](https://huggingface.co/datasets/HuggingFaceTB/smol-smoltalk) dialogues (Apache-2.0 dataset; review underlying sources), filters over-context examples, trains a separate candidate with assistant-only loss, and compares held-out NLL with the untouched base. A failed or degraded candidate is not promoted. Alternatively, prepare sufficiently diverse, reviewed JSONL conversations:
```bash
python scripts/prepare_conversations.py reviewed-chat.jsonl prepared-chat
export VEYRA_HOME=/path/to/active/checkpoint/home
export VEYRA_BACKEND=cuda
target/debug/veyra-nano train-instructions prepared-chat/instructions.train.tsv 1 0.0001
target/debug/veyra-nano eval-instructions prepared-chat/instructions.validation.tsv
target/debug/veyra-nano chat
```
Optional leading system messages are accepted by conversation preparation. Use licensed corpora and held-out reasoning, spelling, coding and dialogue questions; check independent evaluation. For DeepSeek website teaching, use the existing reviewed-export workflow and `teacher-auto`; never bypass provider permission or quotas. Large-scale instruction tuning, preference optimization and benchmarks are required before you call it chat-ready. See [nano-training](nano-training.md).

## Local API (Windows PowerShell)

```powershell
$env:VEYRA_HOME = (Resolve-Path .\veyra-data).Path
$env:VEYRA_API_KEY = [guid]::NewGuid().ToString("N")
$env:VEYRA_SYSTEM_PROMPT = "You are Veyra Nano by Qevora. Be concise and accurate."
.\Veyra.exe serve 8765
```
Use the same secret in the API client; don't publish it. Example request:
```json
{"model":"veyra-nano","messages":[{"role":"system","content":"Be concise."},{"role":"user","content":"How does a solar panel work?"}],"max_tokens":96,"temperature":0.2}
```
POST to `http://127.0.0.1:8765/v1/chat/completions` with `Authorization: Bearer YOUR_KEY` and `Content-Type: application/json`. Supports `/v1/models` and `/health`. It loads actual local weights once and runs sequential requests. The compatible subset does not stream or execute tools. Keep it on loopback. System messages condition the model; adherence depends on training, and they are not a security boundary.

## Optional image generation

The language model does **not** learn images by reading text. Use a separately installed, licensed Stable Diffusion Diffusers checkpoint with safetensors (e.g. review [Stable Diffusion v1.5](https://huggingface.co/stable-diffusion-v1-5/stable-diffusion-v1-5), CreativeML Open RAIL-M, or another compatible model). Download its required Diffusers files after reviewing the license; the optional downloader selects only its fp16 safetensors components and configuration, not the entire model repository. Install `torch diffusers transformers accelerate safetensors huggingface_hub` in a separate Python environment with appropriate GPU support. The image module is optional and not bundled into Nano's core download.

```powershell
.\Veyra.exe image --model .\image-model --download-model --approve-license
.\Veyra.exe image --model .\image-model --prompt "A mountain observatory at sunrise" --output .\generated\observatory.png --device auto
```
From source, set `VEYRA_SCRIPTS_DIR` to the repository's scripts directory or run `python scripts/generate_image.py --help`. The helper runs diffusion inference locally, not a remote image API. CPU is slower; it needs separate weights and memory. This is an optional external image model, not Veyra's own trained image neural network. Training an image model separately requires licensed captioned images and significantly more compute.
