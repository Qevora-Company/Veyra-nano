"""Isolate Arrow shutdown in a short-lived importer and verify every persisted row."""
import hashlib
import json
import os
import sys
from pathlib import Path
from .datasets import main, SOURCES

if __name__ == "__main__":
    main()
    root = Path("my-kestrel-plus/learning")
    manifest = json.loads((root / "manifest.json").read_text())
    if set(manifest) != set(SOURCES):
        raise RuntimeError("Incomplete manifest")
    for key, meta in manifest.items():
        raw = (root / (key + ".jsonl")).read_bytes()
        rows = [json.loads(line) for line in raw.splitlines()]
        if (not rows or len(rows) != meta["rows"] or
                hashlib.sha256(raw).hexdigest() != meta["sha256"] or
                not all(row["source"] == key and row["messages"] for row in rows)):
            raise RuntimeError("Invalid training export: " + key)
    print("Verified all three exports", flush=True)
    sys.stderr.flush()
    # The native Arrow IO pool can still be active at CPython finalization.
    # All files are closed and re-read above. Never skip validation on errors.
    os._exit(0)
