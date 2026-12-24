# Veyra Kestrel 0.1.0

Qevora's experimental code-and-reasoning language model, with its own weights, training pipeline and a
sandboxed agent runtime. It is separate from Veyra Nano and shares no code or weights with it.

**The trained `micro` checkpoint is a 2.4M-parameter pipeline proof. It cannot write working software.**
See [docs/results.md](docs/results.md) for what was measured.

## Quick start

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

## Agent safety
Reads are automatic; writes, commands and network need your approval; deletion and arbitrary git commands are
always asked. Commands run without network and with a read-only filesystem outside the workspace **on Linux only**.
On Windows and macOS there is no isolation, so execution is refused unless you pass `--allow-unsandboxed`.
This is not a virtual machine: files such as `/etc` stay readable. Use a VM or container for untrusted code.

Docs: [architecture](docs/architecture.md) · [data](docs/data.md) · [scaling](docs/scaling.md) · [results](docs/results.md)
