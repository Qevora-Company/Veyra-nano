"""One command to keep teaching a model from your own files, resumable at any point.

Put text and code in the learn folders. Each different set of files (or a finished round)
starts a new round from the latest weights; an interrupted round resumes.
Optional <home>/examples.jsonl adds your own {"question": ..., "answer": ...} lines to tuning.
Put your reasoning inside the answer as <think>steps</think>final.
"""
import json
import sys
import time
from pathlib import Path

import torch

from . import chat, identity, synth
from .config import PRESETS, ModelConfig
from .data import SECRET, read_texts, stdlib_files, tokenize_to_file
from .model import Kestrel
from .tokenizer import Tokenizer
from .train import (Examples, Settings, TokenWindows, checkpoints, latest_checkpoint, load_model, save_model,
                    summed_loss, train)
from .util import atomic_write, sha256_bytes

EXTENSIONS = {".py", ".js", ".ts", ".jsx", ".tsx", ".html", ".css", ".cs", ".cpp", ".c", ".h", ".rs", ".java",
              ".go", ".php", ".sql", ".md", ".txt"}
MINIMUM_CHARS = 1_000_000
SKIP = {".git", "node_modules", "target", "venv", ".venv", "__pycache__", "dist", "build"}


def collect(folders, limit_bytes=200_000_000):
    texts, total, secrets = [], 0, 0
    for folder in folders:
        for path in sorted(Path(folder).rglob("*")):
            if path.suffix.lower() not in EXTENSIONS or SKIP & set(path.parts) or not path.is_file():
                continue
            if path.stat().st_size > 1_000_000:
                continue
            try:
                text = path.read_text(encoding="utf-8")
            except (UnicodeDecodeError, OSError):
                continue
            if SECRET.search(text):
                secrets += 1
            elif total + len(text) <= limit_bytes:
                texts.append(text)
                total += len(text)
    if secrets:
        print(f"skipped {secrets} file(s) that look like they contain secret keys")
    return texts


def starter_texts():
    out = []
    if getattr(sys, "frozen", False):  # in Kestrel.exe the files are shipped beside the program
        paths = sorted(Path(sys.executable).parent.glob("starter/*.txt"))
    else:
        paths = (path for _, _, _, path in stdlib_files())
    for path in paths:
        try:
            out.append(path.read_text(encoding="utf-8"))
        except (UnicodeDecodeError, OSError):
            pass
        if len(out) >= 500:
            break
    return out


def best_device():
    """An NVIDIA card if there is one (as on free cloud notebooks), else the processor."""
    return "cuda" if torch.cuda.is_available() else "cpu"


def estimate(model, steps, batch):
    """Time one real training step on this machine."""
    config = model.config
    x = torch.randint(0, config.vocab_size, (batch, config.max_seq_len), device=model.embed.weight.device)
    started = time.time()
    (summed_loss(model, x, x) / x.numel()).backward()
    seconds = time.time() - started
    model.zero_grad(set_to_none=True)
    print(f"about {x.numel() / seconds:.0f} tokens/second; {steps} steps is roughly {steps * seconds / 3600:.1f} hours")


def encode_pair(tok, item):
    messages = [{"role": "system", "content": synth.SYSTEM}]
    for question, answer in [[item["question"], item["answer"]], *item.get("more", [])]:
        messages += [{"role": "user", "content": question}, {"role": "assistant", "content": answer}]
    return chat.encode_conversation(tok, messages)


def user_examples(path, tok, limit):
    rows, skipped = [], 0
    if Path(path).exists():
        for line in Path(path).read_text(encoding="utf-8-sig").split("\n"):
            if not line.strip():
                continue
            item = json.loads(line)
            encoded = encode_pair(tok, item)
            while len(encoded[0]) - 1 > limit and item.get("more"):
                item = {**item, "more": item["more"][:-1]}  # keep the turns that fit
                encoded = encode_pair(tok, item)
            if len(encoded[0]) - 1 > limit:
                skipped += 1
            else:
                rows.append(encoded)
    if skipped:
        print(f"skipped {skipped} example(s) longer than the model context")
    return rows


def learn(folders, home, preset="laptop", steps=3000, tune_steps=1000, batch=8, out="chat.pt"):
    home = Path(home)
    home.mkdir(parents=True, exist_ok=True)
    for folder in folders:
        Path(folder).mkdir(parents=True, exist_ok=True)
    texts = collect(folders)
    if sum(map(len, texts)) < MINIMUM_CHARS:
        # A handful of files would only be memorised (or be shorter than one training window).
        print("Under 1 MB of your own files, so adding Python's standard library as starter material.")
        texts += starter_texts()
    texts += collect([home / "corpus"])  # downloaded conversations (see get-data)
    digest = sha256_bytes(json.dumps([texts, preset, steps]).encode())[:16]

    tokenizer_path = home / "tokenizer.json"
    if tokenizer_path.exists():
        tok = Tokenizer.load(tokenizer_path)
    else:
        print("building the tokenizer (first run only)...")
        sample, size = [], 0
        for text in sorted(texts, key=lambda t: sha256_bytes(t.encode())):
            sample.append(text)
            size += len(text)
            if size > 4_000_000:
                break
        tok = Tokenizer.train(sample, PRESETS[preset].vocab_size)
        tok.save(tokenizer_path)

    state_path = home / "state.json"
    state = json.loads(state_path.read_text()) if state_path.exists() else {"round": 0, "digest": None, "done": True}
    if state["done"] or state["digest"] != digest:
        state = {"round": state["round"] + 1, "digest": digest, "done": False}
        atomic_write(state_path, json.dumps(state).encode())
    work = home / "rounds" / str(state["round"])
    run = work / "run"

    config = ModelConfig(**{**PRESETS[preset].to_dict(), "vocab_size": len(tok)})
    torch.manual_seed(42)
    model = Kestrel(config)
    resume = bool(checkpoints(run))
    if not resume:
        # Newest earlier round that saved anything, even if it was interrupted.
        for number in range(state["round"] - 1, 0, -1):
            earlier = home / "rounds" / str(number) / "run"
            if checkpoints(earlier):
                path, _ = latest_checkpoint(earlier)
                model.load_state_dict(torch.load(path / "model.pt", weights_only=True))
                print("continuing from what was learned before")
                break

    if not (work / "train.bin").exists() or not resume:
        work.mkdir(parents=True, exist_ok=True)
        documents = texts if len(texts) > 1 else [texts[0]]
        held = documents[::20] if len(documents) > 1 else documents
        kept = [t for i, t in enumerate(documents) if i % 20] or documents
        tokenize_to_file(tok, kept, work / "train.bin")
        tokenize_to_file(tok, held, work / "val.bin")
    windows = TokenWindows(work / "train.bin", config.max_seq_len)
    held = TokenWindows(work / "val.bin", min(config.max_seq_len, max(8, (work / "val.bin").stat().st_size // 2 - 2)))
    device = best_device()
    model.to(device)
    print(f"training on: {device}")
    print(f"model: {config.parameter_count() / 1e6:.1f}M parameters. Ctrl+C is safe; run again to continue.")
    estimate(model, steps, batch)

    def settings(n, lr):
        return Settings(steps=n, batch_size=batch, lr=lr, min_lr=lr / 10, warmup=min(100, n // 10),
                        eval_every=max(1, n // 10), save_every=min(100, max(1, n // 10)))

    train(model, windows, settings(steps, 1e-3), run, held.fixed(32), resume=resume)

    print("reasoning practice...")
    tuned = load_model(run / "final.pt", device)
    mine = user_examples(home / "examples.jsonl", tok, config.max_seq_len)
    mine += user_examples(home / "downloaded.jsonl", tok, config.max_seq_len)
    mine += user_examples(home / "teacher.jsonl", tok, config.max_seq_len)
    name = "Veyra Kestrel Plus" if preset in ("plus", "cloud") else "Veyra Kestrel"
    lessons = [encode_pair(tok, row) for row in identity.variations(name)]
    practice = synth.generate(max(8, min(12000, tune_steps * batch, max(2000, len(mine)))), "train")
    encoded = [chat.encode_conversation(tok, r["messages"]) for r in practice]
    encoded += mine + lessons * max(1, min(30, len(encoded) // (8 * len(lessons))))
    # Long enough to see every example at least once.
    tune_steps = max(tune_steps, len(encoded) // batch)
    data = Examples(encoded, config.max_seq_len)
    tune = work / f"tune-{data.fingerprint()[:8]}"
    train(tuned, data, settings(tune_steps, 5e-4), tune, resume=bool(checkpoints(tune)))
    save_model(tuned, home / out)
    state["done"] = True
    atomic_write(state_path, json.dumps(state).encode())
    if out == "chat.pt":
        print(f"saved {home / out}. Talk to it with talk.bat.")
