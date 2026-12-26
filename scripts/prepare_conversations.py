"""Convert JSONL conversations to Veyra's prompt/response TSV training format."""
import argparse
import hashlib
import json
from pathlib import Path

def examples(messages):
    if not isinstance(messages, list):
        raise ValueError("expected messages list")
    system = ""
    if messages and messages[0].get("role") == "system":
        system = messages[0]["content"].strip()
        if not system or any(m in system for m in ("<|system|>", "<|user|>", "<|assistant|>", "<|end|>")):
            raise ValueError("invalid system message")
        messages = messages[1:]
    if len(messages) < 2 or len(messages) % 2:
        raise ValueError("expected complete alternating user/assistant turns")
    history = []
    for i in range(0, len(messages), 2):
        u, a = messages[i:i+2]
        if u["role"] != "user" or a["role"] != "assistant":
            raise ValueError("expected alternating user/assistant roles")
        user, answer = u["content"].strip(), a["content"].strip()
        if not user or not answer:
            raise ValueError("empty message")
        if any(marker in x for x in (user, answer) for marker in ("<|user|>", "<|assistant|>", "<|end|>", "<|system|>")):
            raise ValueError("reserved role marker in message")
        prompt = (f"<|system|>\n{system}<|end|>\n<|user|>\n" if system else "") + "".join(history) + user
        # Existing Rust TSV trainer expands escaped newlines in prompts.
        # Flatten response whitespace because its TSV format is single-line.
        yield prompt.replace("\t", " ").replace("\r", "").replace("\n", "\\n") + "\t" + " ".join(answer.split())
        history.append(user + "\n<|assistant|>\n" + answer + "<|end|>\n<|user|>\n")

def main():
    p = argparse.ArgumentParser()
    p.add_argument("source", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--validation-percent", type=int, default=10)
    args = p.parse_args()
    if not 1 <= args.validation_percent <= 50:
        p.error("validation percent must be 1–50")
    args.output.mkdir(parents=True, exist_ok=True)
    seen = set()
    counts = {"train": 0, "validation": 0}
    with args.source.open(encoding="utf-8") as src, (args.output / "instructions.train.tmp").open("w", encoding="utf-8") as train, (args.output / "instructions.validation.tmp").open("w", encoding="utf-8") as val:
        for n, line in enumerate(src, 1):
            if not line.strip():
                continue
            try:
                messages = json.loads(line)["messages"]
                rows = list(examples(messages))
                # Group conversations sharing the same opening prompt.
                key = " ".join(next(m["content"] for m in messages if m["role"] == "user").casefold().split())
                digest = hashlib.sha256(key.encode()).digest()
                fingerprint = hashlib.sha256("\n".join(rows).encode()).digest()
                if fingerprint in seen:
                    continue
                seen.add(fingerprint)
                split = "validation" if int.from_bytes(digest[:8], "big") % 100 < args.validation_percent else "train"
                out = val if split == "validation" else train
                for row in rows:
                    out.write(row + "\n")
                    counts[split] += 1
            except (ValueError, KeyError, TypeError, AttributeError) as e:
                raise ValueError(f"Invalid conversation at line {n}: {e}") from e
    if not all(counts.values()):
        raise SystemExit("Both splits require examples; provide more diverse conversations.")
    for split in counts:
        (args.output / f"instructions.{split}.tmp").replace(args.output / f"instructions.{split}.tsv")
    print(json.dumps(counts))

if __name__ == "__main__":
    main()
