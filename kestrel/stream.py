"""Run a Kestrel model one layer at a time from a drive, to keep less of it in RAM.

This trades speed for memory: layers that are not held in RAM are read again for every
token. It is for Kestrel checkpoints exported with `export`.
"""
import json
from pathlib import Path

import torch
import torch.nn.functional as F
from torch import nn

from .config import ModelConfig
from .model import Block, Kestrel, RMSNorm, rope_tables
from .train import load_model
from .util import atomic_write


def export(model_path, directory):
    """Split a saved model into one file per layer."""
    model = load_model(model_path)
    if any(type(m).__name__ == "QuantLinear" for m in model.modules()):
        raise ValueError("export the full-precision model, not the quantized one")
    out = Path(directory)
    out.mkdir(parents=True, exist_ok=True)
    for i, block in enumerate(model.blocks):
        torch.save(block.state_dict(), out / f"layer-{i:03d}.pt")
    torch.save({"embed": model.embed.state_dict(), "norm": model.norm.state_dict()}, out / "base.pt")
    atomic_write(out / "config.json", json.dumps(model.config.to_dict()).encode())
    return len(model.blocks)


class StreamingKestrel(nn.Module):
    generate = Kestrel.generate

    def __init__(self, directory, layers_in_ram=0):
        super().__init__()
        self.directory = Path(directory)
        self.config = c = ModelConfig(**json.loads((self.directory / "config.json").read_text()))
        base = torch.load(self.directory / "base.pt", weights_only=True)
        self.embed = nn.Embedding(c.vocab_size, c.d_model)
        self.embed.load_state_dict(base["embed"])
        self.norm = RMSNorm(c.d_model, c.norm_eps)
        self.norm.load_state_dict(base["norm"])
        self.kept = [self._load(i) for i in range(min(layers_in_ram, c.n_layers))]
        # One reusable block for everything that stays on the drive.
        self.shared = Block(c) if len(self.kept) < c.n_layers else None
        self.eval()

    def _weights(self, i):
        return torch.load(self.directory / f"layer-{i:03d}.pt", weights_only=True)

    def _load(self, i):
        block = Block(self.config)
        block.load_state_dict(self._weights(i))
        return block.eval()

    @torch.no_grad()
    def forward(self, tokens, cache=None, last_only=False):
        c = self.config
        past = cache.length if cache is not None else 0
        total = past + tokens.size(1)
        if tokens.size(1) == 0 or total > c.max_seq_len:
            raise ValueError(f"context length {total} outside 1..{c.max_seq_len}")
        cos, sin = rope_tables(c.d_model // c.n_heads, torch.arange(past, total), c.rope_theta, tokens.device)
        x = self.embed(tokens)
        for i in range(c.n_layers):
            if i < len(self.kept):
                block = self.kept[i]
            else:
                block = self.shared
                block.load_state_dict(self._weights(i))
                block.eval()
            x = block(x, cos, sin, cache, i)
        if cache is not None:
            cache.length = total
        x = self.norm(x)
        if last_only:
            x = x[:, -1:]
        return F.linear(x, self.embed.weight)
