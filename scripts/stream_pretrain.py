"""Resumable, bounded Hugging Face streaming -> native Burn pretraining.

Run only on reviewed, training-permitted public datasets. Each committed shard
contains a real updated checkpoint. State and deduplication commit together.
A failed/interrupted shard leaves the last successful checkpoint untouched.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import time

def open_state(root):
    db = sqlite3.connect(root / "progress.sqlite3", timeout=1)
    db.execute("CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)")
    db.execute("CREATE TABLE IF NOT EXISTS seen (digest BLOB PRIMARY KEY) WITHOUT ROWID")
    return db

def load_state(db):
    row = db.execute("SELECT data FROM state WHERE id=1").fetchone()
    return json.loads(row[0]) if row else None

def save_state(db, state):
    db.execute("INSERT OR REPLACE INTO state VALUES(1,?)", (json.dumps(state),))

def normalize(row, field):
    value = row.get(field)
    if not isinstance(value, str):
        return None
    value = " ".join(value.split())
    data = value.encode("utf-8")
    if not 128 <= len(data) <= 262144:
        return None
    if any(mark in value for mark in ("<|user|>", "<|assistant|>", "<|system|>", "<|end|>")):
        return None
    return data

def write_shard(rows, source, db, path, budget, max_rows):
    """Write bounded train/validation files and insert seen hashes transactionally."""
    train, val = path / "train.txt", path / "validation.txt"
    consumed = used = ntrain = nval = 0
    with train.open("wb") as t, val.open("wb") as v:
        for row in rows:
            consumed += 1
            data = normalize(row, source["text_field"])
            if data is not None:
                digest = hashlib.sha256(data).digest()
                inserted = db.execute("INSERT OR IGNORE INTO seen VALUES(?)", (digest,)).rowcount
                if inserted:
                    if int.from_bytes(digest[:8], "big") % 100 < 5:
                        v.write(data + b"\n")
                        nval += 1
                    else:
                        t.write(data + b"\n")
                        ntrain += 1
                    used += len(data) + 1
            if (used >= budget and ntrain and nval) or used >= budget + 524288 or consumed >= max_rows:
                break
    return dict(consumed=consumed, bytes=used, train=ntrain, validation=nval)

def reviewed_sources(path):
    manifest = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(manifest, list) or not manifest:
        raise ValueError("A nonempty reviewed source manifest is required")
    for s in manifest:
        if not all(isinstance(s.get(k), str) and s[k].strip() for k in
                   ("repo", "config", "split", "text_field", "license", "source", "revision")):
            raise ValueError("Missing source provenance or revision")
        if s.get("training_permitted") is not True:
            raise ValueError(f"Review permission before training: {s['repo']}")
        if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", s["repo"]):
            raise ValueError("Only explicit Hugging Face dataset IDs are accepted")
    return manifest

def pin_sources(manifest):
    from huggingface_hub import HfApi
    api = HfApi()
    sources = []
    for s in manifest:
        info = api.dataset_info(s["repo"], revision=s["revision"])
        if info.gated or info.private or not info.sha:
            raise ValueError(f"Source must be public, ungated, and resolvable: {s['repo']}")
        sources.append(dict(s, revision=info.sha))
    return sources

def stream(source, cursor):
    from datasets import load_dataset
    rows = load_dataset(source["repo"], source["config"], split=source["split"],
                        revision=source["revision"], streaming=True)
    return iter(rows.skip(cursor))

def native(exe, env, *args):
    with subprocess.Popen([str(exe), *map(str,args)], env=env, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                          errors="replace", bufsize=1) as p:
        tokens = 0
        validation = None
        for line in p.stdout:
            print(line, end="", flush=True)
            found = re.search(r"trained_tokens=(\d+)", line)
            if found:
                tokens += int(found.group(1))
            found = re.search(r"^validation_loss=([^ ]+)", line)
            if found:
                validation = float(found.group(1))
        if p.wait():
            raise RuntimeError(f"Native command failed: {args[0]}")
    return tokens, validation

def train_shard(args, root, state, stage, files, run_native=native):
    home = stage / "home"
    (home / "models").mkdir(parents=True)
    (home / "tokenizers").mkdir()
    env = dict(os.environ, VEYRA_HOME=str(home), VEYRA_BACKEND=args.backend,
               VEYRA_PROFILE=args.profile, VEYRA_BATCH_SIZE=str(args.batch_size),
               VEYRA_TOKENIZER_SAMPLE_BYTES=str(args.tokenizer_bytes))
    for key in ("VEYRA_WIDTH","VEYRA_FF","VEYRA_HEADS","VEYRA_LAYERS","VEYRA_CONTEXT",
                "VEYRA_DROPOUT","VEYRA_RESUME_WEIGHTS","VEYRA_PRETRAIN_LR"):
        env.pop(key, None)
    if state["active"]:
        previous = root / state["active"] / "home"
        for rel in ("tokenizers/bpe.bin", "models/nano.latest.bpk", "models/nano-config.txt"):
            shutil.copy2(previous / rel, home / rel)
        env["VEYRA_RESUME_WEIGHTS"] = "1"
    else:
        run_native(args.exe, env, "tokenizer-train", files / "train.txt", args.merges)
    tokens, loss = run_native(args.exe, env, "train-transformer", files / "train.txt",
                              1, args.sequence, files / "validation.txt")
    if tokens <= 0 or loss is None or not math.isfinite(loss):
        raise RuntimeError("No finite validation or actual trained-token accounting")
    for rel in ("tokenizers/bpe.bin", "models/nano.latest.bpk", "models/nano-config.txt"):
        if not (home / rel).is_file() or not (home / rel).stat().st_size:
            raise RuntimeError(f"Missing native training artifact: {rel}")
    # Keep only the portable weights and tokenizer; native optimizer resumes are
    # not supported by this model yet, so don't retain duplicate epoch files.
    for p in (home / "models").iterdir():
        if p.name not in ("nano.latest.bpk", "nano-config.txt") and p.is_file():
            p.unlink()
    return tokens, loss

def run(args, source_factory=stream, pin=pin_sources, train=train_shard):
    if not args.approve_sources:
        raise ValueError("Review the source licenses and use --approve-sources explicitly")
    if not (1 <= args.shard_mib <= 256 and 1 <= args.batch_size <= 32 and
            args.target_tokens > 0 and args.max_shards > 0 and args.max_minutes > 0 and
            args.max_rows > 0 and args.sequence >= 2 and args.merges >= 0 and 4096 <= args.tokenizer_bytes <= 64*1024*1024):
        raise ValueError("Invalid bounded session settings")
    root = args.output.resolve()
    root.mkdir(parents=True, exist_ok=True)
    manifest = reviewed_sources(args.manifest)
    settings = dict(profile=args.profile, sequence=args.sequence, merges=args.merges,
                    tokenizer_bytes=args.tokenizer_bytes)
    db = open_state(root)
    started = time.monotonic()
    try:
        # Lock across each shard so two processes cannot train the same state.
        db.execute("BEGIN IMMEDIATE")
        state = load_state(db)
        if state is None:
            state = dict(manifest=manifest, sources=pin(manifest), settings=settings,
                         cursors=[0]*len(manifest), exhausted=[False]*len(manifest),
                         next_source=0, rounds=0, tokens=0, active=None, previous=None)
            save_state(db, state)
        elif state["manifest"] != manifest or state["settings"] != settings:
            raise ValueError("Manifest/architecture changed; select a fresh output directory")
        db.commit()
        completed = 0
        iterators = {}
        while completed < args.max_shards and (time.monotonic()-started)/60 < args.max_minutes:
            db.execute("BEGIN IMMEDIATE")
            state = load_state(db)
            if state["tokens"] >= args.target_tokens or all(state["exhausted"]):
                db.rollback()
                break
            i = next((j for j in [(state["next_source"]+offset)%len(manifest) for offset in range(len(manifest))]
                      if not state["exhausted"][j]))
            round_name = f"round-{state['rounds']+1:08d}"
            stage = root / round_name
            if stage.exists():
                shutil.rmtree(stage)  # uncommitted, never active
            stage.mkdir()
            files = stage / "corpus"
            files.mkdir()
            if i not in iterators or iterators[i][0] != state["cursors"][i]:
                iterators[i] = (state["cursors"][i], source_factory(state["sources"][i], state["cursors"][i]))
            db.execute("SAVEPOINT shard")
            stats = write_shard(iterators[i][1], state["sources"][i], db, files,
                                args.shard_mib*1024*1024,args.max_rows)
            iterators[i] = (state["cursors"][i]+stats["consumed"], iterators[i][1])
            if not stats["train"] or not stats["validation"]:
                db.execute("ROLLBACK TO shard")
                db.execute("RELEASE shard")
                shutil.rmtree(stage)
                # Skip empty/too-short batches without retaining seen hashes.
                # Never count skipped documents as trained.
                state["cursors"][i] += stats["consumed"]
                state["exhausted"][i] = stats["consumed"] == 0
                state["next_source"] = (i+1)%len(manifest)
                save_state(db,state)
                db.commit()
                completed += 1
                continue
            db.execute("RELEASE shard")
            tokens, loss = train(args, root, state, stage, files)
            state["cursors"][i] += stats["consumed"]
            state["rounds"] += 1
            state["tokens"] += tokens
            state["next_source"] = (i+1)%len(manifest)
            retired = state["previous"]
            state["previous"], state["active"] = state["active"], round_name
            state["last_validation_loss"] = loss
            state["last_shard"] = stats
            save_state(db,state)
            # Keep pointer and seen hashes atomic. A killed process before
            # commit resumes from the previous weights and the same cursor.
            db.commit()
            completed += 1
            shutil.rmtree(files)
            if retired and retired not in (state["active"], state["previous"]):
                shutil.rmtree(root / retired, ignore_errors=True)
            print(json.dumps({"trained_tokens_total":state["tokens"],"checkpoint":str(stage/"home"),
                              "validation_loss":loss,"source":state["sources"][i]["repo"]}),flush=True)
        state = load_state(db)
        print(json.dumps({"trained_tokens_total":state["tokens"],"rounds":state["rounds"],
                          "checkpoint":str(root/state["active"]/"home") if state["active"] else None,
                          "target_reached":state["tokens"]>=args.target_tokens}),flush=True)
        return state
    finally:
        db.close()

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("exe",type=lambda p:Path(p).resolve())
    p.add_argument("output",type=Path)
    p.add_argument("manifest",type=Path)
    p.add_argument("--approve-sources",action="store_true")
    p.add_argument("--backend",choices=["cpu","wgpu","intel","cuda"],default="cuda")
    p.add_argument("--profile",choices=["smoke","compact","nano"],default="compact")
    p.add_argument("--target-tokens",type=int,default=1_000_000)
    p.add_argument("--shard-mib",type=int,default=2)
    p.add_argument("--max-shards",type=int,default=4)
    p.add_argument("--max-minutes",type=int,default=240)
    p.add_argument("--max-rows",type=int,default=100000)
    p.add_argument("--sequence",type=int,default=256)
    p.add_argument("--batch-size",type=int,default=8)
    p.add_argument("--merges",type=int,default=8000)
    p.add_argument("--tokenizer-bytes",type=int,default=262144)
    run(p.parse_args())

if __name__=="__main__":
    main()
