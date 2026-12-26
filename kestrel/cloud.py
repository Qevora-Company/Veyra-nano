"""Training for a free cloud GPU: a bigger Kestrel Plus, from scratch, on much more text.

Talking: TinyStories (CDLA-Sharing-1.0, stories written by GPT models) and the get-data conversations.
Coding: permissively licensed Python packages already installed on the notebook, and MBPP.
The package licence check reads package metadata; it is not a legal review.
"""
import urllib.request
from importlib import metadata
from pathlib import Path

from .data import package_files, stdlib_files
from .datasets_get import get_data
from .learn import learn

STORIES = "https://huggingface.co/datasets/roneneldan/TinyStories/resolve/main/TinyStories-train.txt"
CHUNK = 900_000  # training skips files over 1 MB


def download_stories(limit):
    with urllib.request.urlopen(STORIES, timeout=120) as response:
        data = response.read(limit)
    return data.decode("utf-8", errors="ignore").split("<|endoftext|>")[:-1]  # the last one is cut off


def installed_code(limit):
    """Python source from the standard library and permissively licensed installed packages."""
    names = sorted({d.metadata["Name"] for d in metadata.distributions() if d.metadata["Name"]})
    total, seen = 0, set()
    for sources in (package_files(names), stdlib_files()):
        for _, _, _, path in sources:
            try:
                text = path.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            if 200 <= len(text) <= 60_000 and text not in seen:
                seen.add(text)
                total += len(text)
                if total > limit:
                    return
                yield text


def write_chunks(folder, name, texts):
    folder.mkdir(parents=True, exist_ok=True)
    part, size, count = [], 0, 0
    for text in [*texts, None]:
        if text is None or size + len(text) > CHUNK:
            if part:
                (folder / f"{name}-{count:04}.txt").write_text("\n\n".join(part), encoding="utf-8")
                count += 1
            part, size = [], 0
        if text is not None and len(text) <= CHUNK:
            part.append(text.strip())
            size += len(text) + 2
    return count


def prepare(home, stories_bytes=90_000_000, code_chars=80_000_000, stories=download_stories, code=installed_code,
            data=get_data):
    """Downloads once. Later sessions reuse the same files, so training can continue exactly."""
    home = Path(home)
    done = home / "cloud.txt"
    if done.exists():
        return
    data(home)
    print("adding simple stories...")
    write_chunks(home / "corpus", "stories", stories(stories_bytes))
    print("adding Python code...")
    write_chunks(home / "corpus", "code", list(code(code_chars)))
    done.write_text("ready\n", encoding="utf-8")


def run(home="my-kestrel-plus", rounds=0, steps=12000, tune_steps=4000, batch=16):
    """rounds=0 keeps going until the time limit stops it."""
    home = Path(home)
    prepare(home)
    number = 0
    while not rounds or number < rounds:
        number += 1
        learn([home / "files"], home, "cloud", steps, tune_steps, batch)
        print(f"round {number} finished; {home / 'chat.pt'} is ready")
