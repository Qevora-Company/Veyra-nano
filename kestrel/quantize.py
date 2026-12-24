"""Weight-only INT8 / INT4 (symmetric, per output channel) for linear layers.

Weights are stored packed and expanded on the fly. This reduces size; it does not
make inference faster, which would need dedicated integer kernels.
"""
import torch
import torch.nn.functional as F
from torch import nn


class QuantLinear(nn.Module):
    def __init__(self, out_features, in_features, bits):
        super().__init__()
        if bits not in (4, 8):
            raise ValueError("bits must be 4 or 8")
        self.bits, self.shape = bits, (out_features, in_features)
        stored = in_features if bits == 8 else (in_features + 1) // 2
        self.register_buffer("data", torch.zeros(out_features, stored, dtype=torch.int8 if bits == 8 else torch.uint8))
        self.register_buffer("scale", torch.zeros(out_features, 1))

    @classmethod
    def from_linear(cls, linear, bits):
        w = linear.weight.detach().float()
        q = cls(w.size(0), w.size(1), bits)
        limit = 127 if bits == 8 else 7
        scale = w.abs().amax(1, keepdim=True).clamp_min(1e-12) / limit
        ints = (w / scale).round().clamp(-limit, limit).to(torch.int16)
        q.scale.copy_(scale)
        if bits == 8:
            q.data.copy_(ints.to(torch.int8))
        else:
            nibbles = (ints + 8).to(torch.uint8)
            if nibbles.size(1) % 2:
                nibbles = F.pad(nibbles, (0, 1), value=8)
            q.data.copy_(nibbles[:, 0::2] | (nibbles[:, 1::2] << 4))
        return q

    def weight(self):
        if self.bits == 8:
            ints = self.data.float()
        else:
            ints = torch.stack((self.data & 15, self.data >> 4), -1).flatten(1)[:, : self.shape[1]].float() - 8
        return ints * self.scale

    def forward(self, x):
        return F.linear(x, self.weight())


def quantize(model, bits):
    """Replace every linear layer in place. The tied embedding stays in floating point."""
    for name, child in model.named_children():
        if isinstance(child, nn.Linear):
            setattr(model, name, QuantLinear.from_linear(child, bits))
        else:
            quantize(child, bits)
    return model


def storage_bytes(model):
    return sum(t.numel() * t.element_size() for t in model.state_dict().values())
