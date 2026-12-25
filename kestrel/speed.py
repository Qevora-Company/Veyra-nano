"""Measures this computer instead of guessing: which number of CPU threads trains fastest."""
import json
import os
import time
from pathlib import Path

import torch

from .config import PRESETS
from .model import Kestrel
from .train import summed_loss
from .util import atomic_write

SAVED = Path("speed.json")


def step_seconds(model, x, repeats=3):
    """Best of a few forward and backward passes."""
    best = float("inf")
    for _ in range(repeats):
        started = time.perf_counter()
        (summed_loss(model, x, x) / x.numel()).backward()
        best = min(best, time.perf_counter() - started)
        model.zero_grad(set_to_none=True)
    return best


def measure(preset="laptop", batch=8, counts=None):
    cores = os.cpu_count() or 1
    counts = counts or sorted({max(1, cores // 4), max(1, cores // 2), max(1, cores * 3 // 4), cores})
    torch.manual_seed(0)
    model = Kestrel(PRESETS[preset])
    x = torch.randint(0, model.config.vocab_size, (batch, model.config.max_seq_len))
    before = torch.get_num_threads()
    rates = {}
    try:
        for n in counts:
            torch.set_num_threads(n)
            rates[n] = x.numel() / step_seconds(model, x)
            print(f"{n} thread(s): {rates[n]:.0f} tokens/second")
    finally:
        torch.set_num_threads(before)
    best = max(rates, key=rates.get)
    atomic_write(SAVED, json.dumps({"threads": best}).encode())
    print(f"fastest: {best} thread(s). Saved; training and chat will use this.")
    return best


def apply_saved():
    try:
        n = int(json.loads(SAVED.read_text())["threads"])
    except (OSError, ValueError, KeyError, TypeError):
        return
    if 1 <= n <= (os.cpu_count() or 1):
        torch.set_num_threads(n)
