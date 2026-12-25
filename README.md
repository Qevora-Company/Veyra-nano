# Veyra Kestrel 0.1.0

Qevora's experimental code-and-reasoning language model, with its own weights, training pipeline and a
sandboxed agent runtime. It is separate from Veyra Nano and shares no code or weights with it.

**The trained `micro` checkpoint is a 2.4M-parameter pipeline proof. It cannot write working software.**
See [docs/results.md](docs/results.md) for what was measured.

## Kestrel Plus: good answers today (Windows)
Install [Ollama](https://ollama.com), then double-click `kestrel-plus.bat`. It downloads Qwen2.5-Coder 7B
(Apache-2.0) once and runs it with Qevora's instructions from `Modelfile`. It is **Qwen's model, not Kestrel's
own weights**; keep that credit and its license if you share it. Not yet tried on a real PC.

On an older CPU it will be slow. For speed, change `qwen2.5-coder:7b` to `qwen2.5-coder:1.5b` in both files
(weaker answers), then run `ollama rm veyra-kestrel-plus` and start it again.

## Train it on your own PC (Windows)
1. Install Python 3.10+ and download this branch.
2. Make a folder named `learn_this` next to `train.bat` and put your own code and text files in it
   (only material you may use).
3. Double-click `train.bat`. The first run also installs PyTorch and starts training straight away.
4. Double-click `chat.bat` to talk to it.

Stop with Ctrl+C whenever you like; the next run continues. It prints a time estimate for your machine.
With an empty folder it learns from Python's standard library. To teach reasoning, add lines like
`{"question": "...", "answer": "<think>steps</think>result"}` to `my-kestrel/examples.jsonl`.

The `laptop` model has about 16M parameters and runs on the CPU. It learns patterns from your files;
it will not become a general assistant.

## Developer quick start

```bash
pip install -r requirements.txt
python -m pytest -q tests
python -m kestrel params
python -m kestrel prepare --out data/code --exclude HumanEval.jsonl.gz mbpp.jsonl --max-bytes 12000000
python -m kestrel pretrain --data data/code --run runs/pretrain --steps 4000 --eval-every 500
python -m kestrel sft --base runs/pretrain/best.pt --tokenizer data/code/tokenizer.json --run runs/sft --steps 3000 --batch 32 --lr 1e-3
python -m kestrel chat --model runs/sft/best.pt --tokenizer data/code/tokenizer.json
python -m kestrel agent --model runs/sft/best.pt --tokenizer data/code/tokenizer.json --workspace path/to/repo --task "..."
```

Add `--resume` to continue an interrupted run with the same settings. For several processes, launch the same
command with `torchrun --nproc_per_node=N -m kestrel ...`.

## Real coding and UI help (not Kestrel)
Kestrel cannot do this yet. You can run the same agent on an existing open model on your own PC: install
[Ollama](https://ollama.com), then

```powershell
ollama pull qwen2.5-coder:7b
python -m kestrel assist --local-model qwen2.5-coder:7b
python -m kestrel agent --local-model qwen2.5-coder:7b --workspace C:\path\to\repo --task "..." --allow-unsandboxed
```

On Windows there is no sandbox: approving a command runs it directly on your PC, so read each prompt.
Expect slow answers on a CPU. This has been tested against a stand-in server, not a real model.

## Agent safety
Reads are automatic; writes, commands and network need your approval; deletion and arbitrary git commands are
always asked. Commands run without network and with a read-only filesystem outside the workspace **on Linux only**.
On Windows and macOS there is no isolation, so execution is refused unless you pass `--allow-unsandboxed`.
This is not a virtual machine: files such as `/etc` stay readable. Use a VM or container for untrusted code.

Docs: [architecture](docs/architecture.md) · [data](docs/data.md) · [scaling](docs/scaling.md) · [results](docs/results.md)
