"""Resumable pretraining and fine-tuning, single process or torch.distributed (gloo/nccl).

The global batch is batch_size * accumulation sequences whatever the number of
processes, so changing the process count does not change the optimisation problem.
"""
import io
import json
import math
import os
import shutil
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import torch
import torch.distributed as dist
import torch.nn.functional as F

from .config import ModelConfig
from .model import Kestrel
from .util import atomic_write, sha256_bytes, sha256_file


@dataclass
class Settings:
    steps: int = 100
    batch_size: int = 8
    accumulation: int = 1
    lr: float = 3e-3
    min_lr: float = 3e-4
    warmup: int = 20
    weight_decay: float = 0.05
    clip: float = 1.0
    seed: int = 42
    eval_every: int = 100
    save_every: int = 100


class TokenWindows:
    """Random fixed-length windows from a token stream; the choice depends only on (seed, step)."""

    def __init__(self, path, length):
        self.tokens = np.memmap(path, dtype=np.uint16, mode="r")
        self.length = length
        if len(self.tokens) <= length:
            raise ValueError("token file is shorter than one window")

    def batch(self, seed, step, n):
        starts = np.random.default_rng([seed, step]).integers(0, len(self.tokens) - self.length, size=n)
        out = []
        for s in starts:
            window = self.tokens[s : s + self.length + 1].astype(np.int64)
            out.append((window[:-1], window[1:]))
        return out

    def fixed(self, n):
        """Evenly spaced windows for validation."""
        span = len(self.tokens) - self.length - 1
        out = []
        for s in np.linspace(0, span, num=n).astype(int):
            window = self.tokens[s : s + self.length + 1].astype(np.int64)
            out.append((window[:-1], window[1:]))
        return out

    def fingerprint(self):
        return sha256_bytes(self.tokens.tobytes())


class Examples:
    """Encoded conversations as (ids, scored) pairs, visited in a new order every epoch."""

    def __init__(self, encoded, length):
        self.items = []
        for ids, scored in encoded:
            if len(ids) - 1 > length:
                raise ValueError(f"example of {len(ids)} tokens exceeds context {length}; refusing to truncate")
            x = np.asarray(ids[:-1], dtype=np.int64)
            y = np.where(np.asarray(scored[1:]), np.asarray(ids[1:], dtype=np.int64), -100)
            if (y != -100).any():
                self.items.append((x, y))
        if not self.items:
            raise ValueError("no trainable examples")

    def batch(self, seed, step, n):
        out = []
        for position in range(step * n, (step + 1) * n):
            epoch, offset = divmod(position, len(self.items))
            order = np.random.default_rng([seed, epoch]).permutation(len(self.items))
            out.append(self.items[order[offset]])
        return out

    def fixed(self, n):
        return self.items[:n]

    def fingerprint(self):
        return sha256_bytes(b"".join(x.tobytes() + y.tobytes() for x, y in self.items))


def collate(pairs):
    width = max(len(x) for x, _ in pairs)
    x = torch.zeros(len(pairs), width, dtype=torch.long)
    y = torch.full((len(pairs), width), -100, dtype=torch.long)
    for i, (a, b) in enumerate(pairs):
        x[i, : len(a)] = torch.from_numpy(a)
        y[i, : len(b)] = torch.from_numpy(b)
    return x, y


def summed_loss(model, x, y):
    # Mixed precision on NVIDIA cards (float16 on older ones such as the T4); CPUs use float32.
    kind = torch.bfloat16 if x.is_cuda and torch.cuda.get_device_capability()[0] >= 8 else torch.float16
    with torch.autocast("cuda", dtype=kind, enabled=x.is_cuda):
        logits = model(x)
    return F.cross_entropy(logits.flatten(0, 1).float(), y.flatten(), ignore_index=-100, reduction="sum")


@torch.no_grad()
def evaluate(model, pairs, batch_size=8):
    was_training = model.training
    model.eval()
    device = model.embed.weight.device
    total, count = 0.0, 0
    for i in range(0, len(pairs), batch_size):
        x, y = collate(pairs[i : i + batch_size])
        total += summed_loss(model, x.to(device), y.to(device)).item()
        count += int((y != -100).sum())
    model.train(was_training)
    return total / count


def lr_at(s: Settings, step):
    if step < s.warmup:
        return s.lr * (step + 1) / s.warmup
    t = min(1.0, (step - s.warmup) / max(1, s.steps - s.warmup - 1))
    return s.min_lr + 0.5 * (s.lr - s.min_lr) * (1 + math.cos(math.pi * t))


def _serialize(obj):
    buffer = io.BytesIO()
    torch.save(obj, buffer)
    return buffer.getvalue()


def save_model(model, path):
    atomic_write(path, _serialize({"config": model.config.to_dict(), "state": model.state_dict()}))


def load_model(path, device="cpu"):
    data = torch.load(path, map_location=device, weights_only=True)
    model = Kestrel(ModelConfig(**data["config"])).to(device)
    quantized = data.get("bits")
    if quantized:
        from .quantize import quantize
        quantize(model, quantized)
    model.load_state_dict(data["state"])
    return model.eval()


def save_checkpoint(run, step, model, optimizer, meta):
    run = Path(run)
    final = run / f"step-{step:08d}"
    tmp = run / f"step-{step:08d}.tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    atomic_write(tmp / "model.pt", _serialize(model.state_dict()))
    atomic_write(tmp / "optim.pt", _serialize(optimizer.state_dict()))
    meta = dict(meta, step=step, model_sha256=sha256_file(tmp / "model.pt"), optim_sha256=sha256_file(tmp / "optim.pt"))
    atomic_write(tmp / "state.json", json.dumps(meta).encode())
    shutil.rmtree(final, ignore_errors=True)
    os.replace(tmp, final)
    for old in checkpoints(run)[:-2]:
        shutil.rmtree(old)


def checkpoints(run):
    return sorted(p for p in Path(run).glob("step-*") if p.is_dir() and not p.name.endswith(".tmp"))


def latest_checkpoint(run, log=print):
    """Newest checkpoint whose files match their recorded hashes."""
    for path in reversed(checkpoints(run)):
        try:
            meta = json.loads((path / "state.json").read_text())
            if sha256_file(path / "model.pt") == meta["model_sha256"] and sha256_file(path / "optim.pt") == meta["optim_sha256"]:
                return path, meta
            log(f"skipping damaged checkpoint {path.name}: hash mismatch")
        except (OSError, ValueError, KeyError) as error:
            log(f"skipping damaged checkpoint {path.name}: {error}")
    raise FileNotFoundError(f"no intact checkpoint in {run}")


def train(model, data, settings: Settings, run_dir, validation=None, resume=False, stop_at=None, log=print):
    s = settings
    distributed = dist.is_available() and dist.is_initialized()
    rank = dist.get_rank() if distributed else 0
    world = dist.get_world_size() if distributed else 1
    run = Path(run_dir)
    if rank == 0:
        run.mkdir(parents=True, exist_ok=True)
    device = model.embed.weight.device
    decay = [p for p in model.parameters() if p.dim() > 1]
    plain = [p for p in model.parameters() if p.dim() <= 1]
    optimizer = torch.optim.AdamW(
        [{"params": decay, "weight_decay": s.weight_decay}, {"params": plain, "weight_decay": 0.0}], lr=s.lr, betas=(0.9, 0.95))
    # Extending a run would change the schedule, so every setting must match on resume.
    fingerprint = sha256_bytes(json.dumps([asdict(s), model.config.to_dict(), data.fingerprint()], sort_keys=True).encode())
    step, best, history = 0, None, []
    # float16 gradients need scaling; this does nothing on CPUs and bfloat16 cards.
    scaler = torch.amp.GradScaler("cuda", enabled=device.type == "cuda" and torch.cuda.get_device_capability()[0] < 8)
    if resume:
        path, meta = latest_checkpoint(run, log)
        if meta["fingerprint"] != fingerprint:
            raise ValueError("cannot resume: settings, model or data differ from the checkpoint")
        model.load_state_dict(torch.load(path / "model.pt", map_location=device, weights_only=True))
        optimizer.load_state_dict(torch.load(path / "optim.pt", map_location=device, weights_only=True))
        step, best = meta["step"], meta["best"]
        log(f"resumed at step {step}")
    elif checkpoints(run):
        raise FileExistsError(f"{run} already holds checkpoints; resume it or use a new directory")
    if distributed:
        for p in model.parameters():
            dist.broadcast(p.data, 0)
    model.train()
    end = min(s.steps, stop_at or s.steps)
    global_batch = s.batch_size * s.accumulation
    while step < end:
        rate = lr_at(s, step)
        for group in optimizer.param_groups:
            group["lr"] = rate
        pairs = data.batch(s.seed, step, global_batch)
        tokens = sum(int((y != -100).sum()) for _, y in pairs)
        mine = pairs[rank::world]
        torch.manual_seed(s.seed * 1_000_003 + step * 1009 + rank)
        optimizer.zero_grad(set_to_none=False)
        for p in model.parameters():
            if p.grad is None:
                p.grad = torch.zeros_like(p)
        total = 0.0
        for i in range(0, len(mine), s.batch_size):
            x, y = collate(mine[i : i + s.batch_size])
            loss = summed_loss(model, x.to(device), y.to(device))
            scaler.scale(loss / tokens).backward()
            total += loss.item()
        if distributed:
            box = torch.tensor([total], dtype=torch.float64)
            dist.all_reduce(box)
            total = box.item()
            for p in model.parameters():
                dist.all_reduce(p.grad)
        train_loss = total / tokens
        scaler.unscale_(optimizer)
        norm = torch.nn.utils.clip_grad_norm_(model.parameters(), s.clip).item()
        # With scaling, an overflowing gradient is expected now and then: that step is skipped.
        if not (math.isfinite(train_loss) and (math.isfinite(norm) or scaler.is_enabled())):
            raise FloatingPointError(f"non-finite loss or gradient at step {step + 1}; last checkpoint is unchanged")
        scaler.step(optimizer)
        scaler.update()
        step += 1
        record = {"step": step, "lr": rate, "loss": train_loss, "grad_norm": norm}
        evaluate_now = validation is not None and (step % s.eval_every == 0 or step == s.steps)
        if rank == 0:
            if evaluate_now:
                record["val_loss"] = evaluate(model, validation, s.batch_size)
                record["val_perplexity"] = math.exp(min(record["val_loss"], 50))
                if best is None or record["val_loss"] < best:
                    best = record["val_loss"]
                    save_model(model, run / "best.pt")
            with open(run / "metrics.jsonl", "a") as f:
                f.write(json.dumps(record) + "\n")
            if step % 25 == 0 or evaluate_now or step == end:
                log(" ".join(f"{k}={v:.4g}" for k, v in record.items()))
            if step % s.save_every == 0 or step == end:
                save_checkpoint(run, step, model, optimizer, {"fingerprint": fingerprint, "best": best})
        history.append(record)
    if rank == 0 and step == s.steps:
        save_model(model, run / "final.pt")
    model.eval()
    return history
