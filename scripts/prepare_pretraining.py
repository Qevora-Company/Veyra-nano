"""Prepare local UTF-8 text and JSONL corpora without third-party dependencies."""
import argparse
import hashlib
import json
from pathlib import Path

def documents(path):
    if path.suffix.lower() == ".jsonl":
        with path.open(encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    item = json.loads(line)
                    if isinstance(item, dict) and isinstance(item.get("text"), str):
                        yield item["text"]
    else:
        with path.open(encoding="utf-8") as f:
            yield from f

def main():
    p = argparse.ArgumentParser()
    p.add_argument("source", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--validation-percent", type=int, default=5)
    p.add_argument("--min-chars", type=int, default=100)
    args = p.parse_args()
    if not 1 <= args.validation_percent <= 50 or args.min_chars < 1:
        p.error("invalid split or minimum document length")
    if not args.source.is_dir():
        p.error("source must be a directory")
    if args.output.resolve().is_relative_to(args.source.resolve()):
        p.error("output must be outside source")
    args.output.mkdir(parents=True, exist_ok=True)
    seen = set()
    counts = {"train": 0, "validation": 0}
    chars = dict(counts)
    paths = sorted(x for x in args.source.rglob("*") if x.is_file() and x.suffix.lower() in {".txt", ".jsonl"})
    with (args.output / "train.tmp").open("w", encoding="utf-8") as train, (args.output / "validation.tmp").open("w", encoding="utf-8") as val:
        for path in paths:
            for doc in documents(path):
                doc = doc.strip()
                if any(len(line.encode("utf-8")) > 1_048_576 for line in doc.splitlines()):
                    raise ValueError(f"Oversized corpus line in {path}; split before preparation")
                if len(doc) < args.min_chars:
                    continue
                digest = hashlib.sha256(" ".join(doc.split()).casefold().encode()).digest()
                if digest in seen:
                    continue
                seen.add(digest)
                split = "validation" if int.from_bytes(digest[:8], "big") % 100 < args.validation_percent else "train"
                (val if split == "validation" else train).write(doc + "\n\n")
                counts[split] += 1
                chars[split] += len(doc)
    if not all(counts.values()):
        raise SystemExit("Both splits need documents; supply a larger corpus.")
    for split in counts:
        (args.output / (split + ".tmp")).replace(args.output / (split + ".txt"))
    manifest = {"documents": counts, "characters": chars, "split": "normalized-document-sha256", "source_files": len(paths)}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))

if __name__ == "__main__":
    main()
