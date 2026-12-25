"""Build a code corpus from permissively licensed software installed on this machine.

Every file is recorded with its package, license and SHA-256. The license check reads
package metadata; it is not a legal review.
"""
import json
import os
import re
import sysconfig
from importlib import metadata
from pathlib import Path

import numpy as np

from .util import atomic_write, sha256_bytes, stable_fraction

ALLOWED = ("mit", "bsd", "apache", "psf", "python software foundation", "isc")
FORBIDDEN = ("gpl", "agpl", "lgpl", "proprietary", "commons clause", "non-commercial", "noncommercial")
SECRET = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_\-]{20,}|\bghp_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b")


def license_of(dist):
    meta = dist.metadata
    fields = [meta.get("License-Expression") or ""]
    fields += [c for c in meta.get_all("Classifier") or [] if c.startswith("License ::")]
    declared = " ; ".join(f for f in fields if f) or (meta.get("License") or "")[:200]
    return declared.strip()


def license_allowed(text):
    low = text.lower()
    return bool(low) and any(a in low for a in ALLOWED) and not any(f in low for f in FORBIDDEN)


def stdlib_files():
    root = Path(sysconfig.get_paths()["stdlib"])
    for path in sorted(root.rglob("*.py")):
        if not {"site-packages", "dist-packages", "__pycache__"} & set(path.parts):
            yield "cpython-stdlib", "PSF-2.0", path.relative_to(root).as_posix(), path


def package_files(names):
    for name in names:
        try:
            dist = metadata.distribution(name)
        except metadata.PackageNotFoundError:
            continue
        declared = license_of(dist)
        if not license_allowed(declared):
            print(f"skipping {name}: license {declared[:60]!r} is not on the allowlist")
            continue
        top = name.replace("-", "_")
        for entry in sorted(dist.files or [], key=str):
            rel = str(entry).replace("\\", "/")
            if rel.startswith(top + "/") and rel.endswith(".py"):
                yield f"{name}=={dist.version}", declared, rel, Path(dist.locate_file(entry))


def contamination_lines(eval_texts):
    return {line.strip() for text in eval_texts for line in text.splitlines() if len(line.strip()) >= 40}


def build_corpus(out_dir, sources, banned_lines=frozenset(), max_bytes=None):
    """sources yields (package, license, relative_path, path). Returns the manifest."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    seen, records = set(), []
    rejected = {"size": 0, "duplicate": 0, "secret": 0, "long_lines": 0, "contamination": 0, "unreadable": 0}
    texts = {"train": [], "val": [], "test": []}
    for package, license_name, rel, path in sources:
        try:
            text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
        except (OSError, UnicodeDecodeError):
            rejected["unreadable"] += 1
            continue
        lines = text.splitlines()
        digest = sha256_bytes(" ".join(text.split()).encode())
        if not 200 <= len(text) <= 60_000:
            reason = "size"
        elif digest in seen:
            reason = "duplicate"
        elif SECRET.search(text):
            reason = "secret"
        elif len(text) / max(len(lines), 1) > 120:
            reason = "long_lines"
        elif any(line.strip() in banned_lines for line in lines):
            reason = "contamination"
        else:
            reason = None
        if reason:
            rejected[reason] += 1
            continue
        seen.add(digest)
        # Split by file identity so adding data never moves a file between splits.
        x = stable_fraction(f"{package.split('==')[0]}/{rel}")
        split = "test" if x < 0.03 else "val" if x < 0.06 else "train"
        texts[split].append(text)
        records.append({"package": package, "license": license_name, "path": rel, "sha256": digest,
                        "split": split, "chars": len(text)})
    if max_bytes:
        total, kept = 0, []
        for text in sorted(texts["train"], key=lambda t: sha256_bytes(t.encode())):
            if total + len(text) > max_bytes:
                break
            kept.append(text)
            total += len(text)
        kept_hashes = {sha256_bytes(" ".join(t.split()).encode()) for t in kept}
        records = [r for r in records if r["split"] != "train" or r["sha256"] in kept_hashes]
        texts["train"] = kept
    for split, items in texts.items():
        atomic_write(out / f"{split}.jsonl", "".join(json.dumps({"text": t}) + "\n" for t in items).encode())
    manifest = {
        "version": sha256_bytes("".join(sorted(r["sha256"] + r["split"] for r in records)).encode())[:16],
        "counts": {s: len(v) for s, v in texts.items()},
        "chars": {s: sum(map(len, v)) for s, v in texts.items()},
        "rejected": rejected,
        "files": records,
    }
    atomic_write(out / "manifest.json", json.dumps(manifest, indent=1).encode())
    return manifest


def read_texts(path):
    with open(path, encoding="utf-8") as f:
        return [json.loads(line)["text"] for line in f if line.strip()]


def tokenize_to_file(tok, texts, path):
    """Writes one document at a time, so memory does not grow with the size of the data."""
    if len(tok) > 65535:
        raise ValueError("vocabulary too large for uint16 shards")
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    count = 0
    with open(tmp, "wb") as f:
        for text in texts:
            ids = [tok.special["<bos>"], *tok.encode(text), tok.special["<eos>"]]
            f.write(np.asarray(ids, dtype=np.uint16).tobytes())
            count += len(ids)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
    return count
