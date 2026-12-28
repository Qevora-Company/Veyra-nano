"""Decoder-only transformer: RMSNorm, RoPE, grouped-query attention, SwiGLU, optional MoE."""
import torch
import torch.nn.functional as F
from torch import nn
from torch.utils.checkpoint import checkpoint

from .config import ModelConfig


class RMSNorm(nn.Module):
    def __init__(self, dim, eps):
        super().__init__()
        self.eps = eps
        self.weight = nn.Parameter(torch.ones(dim))

    def forward(self, x):
        h = x.float()
        h = h * torch.rsqrt(h.pow(2).mean(-1, keepdim=True) + self.eps)
        return h.type_as(x) * self.weight


def rope_tables(head_dim, positions, theta, device):
    freqs = 1.0 / theta ** (torch.arange(0, head_dim, 2, device=device).float() / head_dim)
    angles = torch.outer(positions.float(), freqs)
    return angles.cos(), angles.sin()


def apply_rope(x, cos, sin):
    """x: [batch, heads, seq, head_dim]; rotates consecutive feature pairs."""
    even, odd = x[..., 0::2], x[..., 1::2]
    return torch.stack((even * cos - odd * sin, even * sin + odd * cos), dim=-1).flatten(-2).type_as(x)


class KVCache:
    """Preallocated per-layer key/value storage."""

    def __init__(self, config: ModelConfig, batch, capacity, device, dtype=torch.float32):
        shape = (batch, config.n_kv_heads, capacity, config.head_size)
        self.keys = [torch.zeros(shape, device=device, dtype=dtype) for _ in range(config.n_layers)]
        self.values = [torch.zeros(shape, device=device, dtype=dtype) for _ in range(config.n_layers)]
        self.capacity = capacity
        self.length = 0

    def update(self, layer, k, v):
        end = self.length + k.size(2)
        if end > self.capacity:
            raise ValueError("KV cache is full")
        self.keys[layer][:, :, self.length:end] = k
        self.values[layer][:, :, self.length:end] = v
        return self.keys[layer][:, :, :end], self.values[layer][:, :, :end]


class Attention(nn.Module):
    def __init__(self, c: ModelConfig):
        super().__init__()
        self.n_heads, self.n_kv = c.n_heads, c.n_kv_heads
        self.head = c.head_size
        self.dropout = c.dropout
        self.q_norm = RMSNorm(self.head, c.norm_eps) if c.qk_norm else nn.Identity()
        self.k_norm = RMSNorm(self.head, c.norm_eps) if c.qk_norm else nn.Identity()
        self.q = nn.Linear(c.d_model, self.n_heads * self.head, bias=False)
        self.k = nn.Linear(c.d_model, self.n_kv * self.head, bias=False)
        self.v = nn.Linear(c.d_model, self.n_kv * self.head, bias=False)
        self.o = nn.Linear(self.n_heads * self.head, c.d_model, bias=False)

    def forward(self, x, cos, sin, cache, layer):
        b, t, _ = x.shape
        q = self.q(x).view(b, t, self.n_heads, self.head).transpose(1, 2)
        k = self.k(x).view(b, t, self.n_kv, self.head).transpose(1, 2)
        v = self.v(x).view(b, t, self.n_kv, self.head).transpose(1, 2)
        q, k = apply_rope(self.q_norm(q), cos, sin), apply_rope(self.k_norm(k), cos, sin)
        past = 0
        if cache is not None:
            past = cache.length
            k, v = cache.update(layer, k, v)
        repeat = self.n_heads // self.n_kv
        k, v = k.repeat_interleave(repeat, 1), v.repeat_interleave(repeat, 1)
        dropout = self.dropout if self.training else 0.0
        if past == 0:
            y = F.scaled_dot_product_attention(q, k, v, dropout_p=dropout, is_causal=True)
        else:
            # Query i sits at position past+i and may see positions up to and including it.
            mask = torch.ones(t, past + t, dtype=torch.bool, device=x.device).tril(past)
            y = F.scaled_dot_product_attention(q, k, v, attn_mask=mask, dropout_p=dropout)
        return self.o(y.transpose(1, 2).reshape(b, t, -1))


class SwiGLU(nn.Module):
    def __init__(self, dim, hidden):
        super().__init__()
        self.gate = nn.Linear(dim, hidden, bias=False)
        self.up = nn.Linear(dim, hidden, bias=False)
        self.down = nn.Linear(hidden, dim, bias=False)

    def forward(self, x):
        return self.down(F.silu(self.gate(x)) * self.up(x))


class MoE(nn.Module):
    """Top-k routed SwiGLU experts. No load-balancing loss yet; monitor expert usage before relying on it."""

    def __init__(self, c: ModelConfig):
        super().__init__()
        self.k = c.experts_per_token
        self.router = nn.Linear(c.d_model, c.n_experts, bias=False)
        self.experts = nn.ModuleList(SwiGLU(c.d_model, c.ffn_hidden) for _ in range(c.n_experts))

    def forward(self, x):
        flat = x.reshape(-1, x.size(-1))
        scores, chosen = self.router(flat).topk(self.k, dim=-1)
        weights = scores.softmax(-1)
        out = torch.zeros_like(flat)
        for index, expert in enumerate(self.experts):
            rows, slot = (chosen == index).nonzero(as_tuple=True)
            # Run every expert, even on an empty selection, so all ranks produce all gradients.
            out.index_add_(0, rows, expert(flat[rows]) * weights[rows, slot, None])
        return out.view_as(x)


class Block(nn.Module):
    def __init__(self, c: ModelConfig):
        super().__init__()
        self.attn_norm = RMSNorm(c.d_model, c.norm_eps)
        self.attn = Attention(c)
        self.ffn_norm = RMSNorm(c.d_model, c.norm_eps)
        self.ffn = MoE(c) if c.n_experts else SwiGLU(c.d_model, c.ffn_hidden)

    def forward(self, x, cos, sin, cache=None, layer=0):
        x = x + self.attn(self.attn_norm(x), cos, sin, cache, layer)
        return x + self.ffn(self.ffn_norm(x))


class Kestrel(nn.Module):
    def __init__(self, config: ModelConfig):
        super().__init__()
        self.config = config
        self.embed = nn.Embedding(config.vocab_size, config.d_model)
        self.blocks = nn.ModuleList(Block(config) for _ in range(config.n_layers))
        self.norm = RMSNorm(config.d_model, config.norm_eps)
        for name, p in self.named_parameters():
            if p.dim() > 1:
                scale = 0.02
                if name.endswith(("o.weight", "down.weight")):
                    scale /= (2 * config.n_layers) ** 0.5
                nn.init.normal_(p, std=scale)

    def forward(self, tokens, cache: KVCache | None = None, last_only=False):
        """tokens [batch, seq] -> logits [batch, seq, vocab]. Output weights are tied to the embedding."""
        c = self.config
        past = cache.length if cache is not None else 0
        total = past + tokens.size(1)
        if tokens.size(1) == 0 or total > c.max_seq_len:
            raise ValueError(f"context length {total} outside 1..{c.max_seq_len}")
        positions = torch.arange(past, total, device=tokens.device)
        cos, sin = rope_tables(c.head_size, positions, c.rope_theta, tokens.device)
        x = self.embed(tokens)
        for i, block in enumerate(self.blocks):
            if c.gradient_checkpointing and self.training and cache is None:
                x = checkpoint(block, x, cos, sin, use_reentrant=False)
            else:
                x = block(x, cos, sin, cache, i)
        if cache is not None:
            cache.length = total
        x = self.norm(x)
        if last_only:
            x = x[:, -1:]
        return F.linear(x, self.embed.weight)

    @torch.no_grad()
    def generate(self, prompt, max_new_tokens, temperature=0.0, top_k=40, stop=(), banned=(), seed=0, on_token=None):
        """Greedy when temperature is 0. Returns new ids only, without the stop token."""
        if not prompt:
            raise ValueError("prompt is empty")
        was_training = self.training
        self.eval()
        device = self.embed.weight.device
        limit = self.config.max_seq_len
        room = limit - len(prompt)
        if room < 0:
            raise ValueError("prompt is longer than the model context")
        generator = torch.Generator(device=device).manual_seed(seed)
        cache = KVCache(self.config, 1, min(limit, len(prompt) + max_new_tokens), device, self.embed.weight.dtype)
        step = torch.tensor([prompt], device=device)
        # Chunk prefill to bound temporary activation memory on a 16 GB CPU.
        while step.size(1) > 512 and max_new_tokens > 0:
            self(step[:, :512], cache=cache, last_only=True)
            step = step[:, 512:]
        out = []
        for _ in range(min(max_new_tokens, room + 1)):
            logits = self(step, cache=cache, last_only=True)[0, -1].float()
            if banned:
                logits[list(banned)] = float("-inf")
            if temperature > 0:
                values, ids = logits.topk(min(top_k, logits.numel()))
                token = ids[torch.multinomial((values / temperature).softmax(-1), 1, generator=generator)].item()
            else:
                token = int(logits.argmax())
            if token in stop:
                break
            out.append(token)
            if on_token:
                on_token(out)
            if cache.length >= limit:
                break
            step = torch.tensor([[token]], device=device)
        self.train(was_training)
        return out
