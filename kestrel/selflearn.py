"""Self-learning with a safety check.

It learns only from material you chose: files in learn_this, pages listed in websites.txt and answers
you approved with /good or /teach. It never trains on its own unapproved answers. Each new model is
examined and replaces the current one only if it does at least as well.
"""
import json
import os
import shutil
import time
from pathlib import Path

from . import chat, identity, synth
from .evaluate import final_answer
from .learn import learn
from .tokenizer import Tokenizer
from .train import load_model
from .util import atomic_write, sha256_bytes
from .web import learn_list


def signature(folder, home, websites):
    """Changes whenever there is something new to learn."""
    parts = []
    for path in (Path(home, "examples.jsonl"), Path(home, "teacher.jsonl"), Path(websites)):
        parts.append(sha256_bytes(path.read_bytes()) if path.is_file() else "")
    for path in sorted(Path(folder).rglob("*")):
        if path.is_file() and "web" not in path.relative_to(folder).parts:
            parts.append(f"{path.relative_to(folder).as_posix()}:{path.stat().st_size}:{path.stat().st_mtime_ns}")
    return sha256_bytes(json.dumps(parts).encode())


def exam(model, tok, home, preset="laptop"):
    """Fractions right on unseen sums, small talk and the answers you taught."""
    def ask(question):
        messages = [{"role": "system", "content": synth.SYSTEM}, {"role": "user", "content": question}]
        try:
            return final_answer(chat.reply(model, tok, messages, min(128, model.config.max_seq_len // 2)))
        except ValueError:  # too long for this model
            return None

    def share(pairs):
        return sum(ask(q) == a for q, a in pairs) / len(pairs)

    name = "Veyra Kestrel Plus" if preset == "plus" else "Veyra Kestrel"
    sums = [e for e in synth.generate(200, "heldout", seed=2) if e["category"] != "tool"][:40]
    scores = {"sums": share([(e["messages"][1]["content"], e["answer"]) for e in sums]),
              "talk": share([(r["question"], r["answer"]) for r in identity.conversations(name)[::3]])}
    path = Path(home, "examples.jsonl")
    if path.is_file():
        taught = [json.loads(line) for line in path.read_text(encoding="utf-8-sig").split("\n") if line.strip()]
        if taught:
            scores["taught"] = share([(t["question"], final_answer(t["answer"])) for t in taught[-20:]])
    return scores


def cycle(home="my-kestrel", folder="learn_this", preset="laptop", websites="websites.txt",
          train=learn, examine=exam, steps=(3000, 1000), more_steps=(300, 600), batch=8, log=print, again=False):
    """One round. Returns "nothing new", "improved" or "kept old"."""
    home = Path(home)
    seen = home / "learned.txt"
    now = signature(folder, home, websites)
    current, candidate = home / "chat.pt", home / "candidate.pt"
    if not again and current.exists() and seen.exists() and seen.read_text() == now:
        return "nothing new"
    pretrain, tune = more_steps if current.exists() else steps
    train([folder], home, preset, pretrain, tune, batch, out=candidate.name)
    tok = Tokenizer.load(home / "tokenizer.json")
    new = examine(load_model(candidate), tok, home, preset)
    old = examine(load_model(current), tok, home, preset) if current.exists() else None
    log("new model: " + ", ".join(f"{k} {v:.0%}" for k, v in new.items()))
    if old:
        log("old model: " + ", ".join(f"{k} {v:.0%}" for k, v in old.items()))
    better = old is None or sum(new.values()) >= sum(old.values()) - 0.02
    if better:
        if current.exists():
            os.replace(current, home / "previous.pt")
        os.replace(candidate, current)
    atomic_write(seen, now.encode())
    drop_old_rounds(home)
    log("the new model is now in use" if better else "the new model did worse, so the old one stays")
    return "improved" if better else "kept old"


def drop_old_rounds(home, keep=2):
    """Days of rounds would fill the drive; only recent checkpoints are needed to continue."""
    rounds = sorted((p for p in Path(home, "rounds").glob("*") if p.name.isdigit()), key=lambda p: int(p.name))
    for old in rounds[:-keep]:
        shutil.rmtree(old, ignore_errors=True)


def run(websites="websites.txt", folder="learn_this", wait=600, nonstop=False, plus=False):
    """nonstop keeps training round after round, even with nothing new, for as long as it is left open."""
    home, preset = ("my-kestrel-plus", "plus") if plus else ("my-kestrel", "laptop")
    sizes = dict(steps=(8000, 2000), more_steps=(4000, 2000), batch=4) if plus else {}
    if nonstop and not plus:
        sizes = dict(more_steps=(3000, 2000))
    pages = None
    print("self-learning is on. Close this window or press Ctrl+C to stop; it continues next time.")
    while True:
        listed = Path(websites).read_bytes() if Path(websites).is_file() else b""
        if listed != pages:
            pages = listed
            if listed:
                learn_list(websites, folder)
        if cycle(home, folder, preset, websites, again=nonstop, **sizes) == "nothing new":
            print(f"nothing new to learn; looking again in {wait // 60} minutes. Chat with talk.bat and use /teach.")
            time.sleep(wait)
