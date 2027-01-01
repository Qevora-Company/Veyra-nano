"""Write the tokenizer files that veyra.qore reads, from a Hugging Face tokenizer.json.

  python export_qore_tokenizer.py MODEL_FOLDER      # writes MODEL_FOLDER/qore/
"""
import json, sys
from pathlib import Path


def byte_table():
    bs = list(range(ord("!"), ord("~") + 1)) + list(range(ord("¡"), ord("¬") + 1)) + list(range(ord("®"), ord("ÿ") + 1))
    cs = bs[:]; n = 0
    for b in range(256):
        if b not in bs: bs.append(b); cs.append(256 + n); n += 1
    return {chr(c): b for b, c in zip(bs, cs)}


def main(folder):
    folder = Path(folder); out = folder / "qore"; out.mkdir(exist_ok=True)
    js = json.loads((folder / "tokenizer.json").read_text(encoding="utf-8"))
    table = byte_table(); vocab = js["model"]["vocab"]
    added = {t["content"]: t["id"] for t in js.get("added_tokens", [])}
    size = max(list(vocab.values()) + list(added.values())) + 1
    pieces = [b""] * size
    for p, i in vocab.items(): pieces[i] = bytes(table[ch] for ch in p)
    blob = bytearray(); offs = []
    for i in range(size):
        b = b"" if any(i == v for v in added.values()) else pieces[i]
        offs.append(f"{len(blob)} {len(b)}"); blob += b
    (out / "vocab.bin").write_bytes(bytes(blob)); (out / "vocab.txt").write_text("\n".join(offs) + "\n")
    single = {pieces[i]: i for i in vocab.values() if len(pieces[i]) == 1}
    (out / "bytes.txt").write_text("\n".join(str(single[bytes([x])]) for x in range(256)) + "\n")
    lines = []
    for m in js["model"]["merges"]:
        a, c = m.split(" ") if isinstance(m, str) else m
        lines.append(f"{vocab[a]} {vocab[c]} {vocab[a + c]}")
    (out / "merges.txt").write_text("\n".join(lines) + "\n")
    names = ["<|endoftext|>", "<|im_start|>", "<|im_end|>", "<think>", "</think>"]
    (out / "special.txt").write_text("\n".join(str(added[n]) for n in names) + "\n")
    print(f"wrote {out}: {size} tokens, {len(lines)} merges")


if __name__ == "__main__":
    main(sys.argv[1])
