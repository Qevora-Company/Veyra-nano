from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class ModelConfig:
    vocab_size: int = 4096
    d_model: int = 192
    n_layers: int = 4
    n_heads: int = 6
    n_kv_heads: int = 2
    ffn_hidden: int = 512
    max_seq_len: int = 256
    rope_theta: float = 10000.0
    norm_eps: float = 1e-5
    dropout: float = 0.0
    n_experts: int = 0          # 0 = dense feed-forward
    experts_per_token: int = 2
    gradient_checkpointing: bool = False

    head_dim: int | None = None
    qk_norm: bool = False

    @property
    def head_size(self):
        return self.head_dim if self.head_dim is not None else self.d_model // self.n_heads

    def __post_init__(self):
        if (self.head_dim is None and self.d_model % self.n_heads) or self.head_size <= 0 or self.head_size % 2:
            raise ValueError("d_model / n_heads must be an even integer")
        if self.n_heads % self.n_kv_heads:
            raise ValueError("n_heads must be a multiple of n_kv_heads")
        if self.n_experts and not 1 <= self.experts_per_token <= self.n_experts:
            raise ValueError("experts_per_token must be between 1 and n_experts")

    def to_dict(self):
        return asdict(self)

    def parameter_count(self) -> int:
        """Total parameters with tied input/output embeddings, without allocating them."""
        head = self.head_size
        kv = head * self.n_kv_heads
        attention = 2 * self.d_model * (head * self.n_heads + kv) + (2 * head if self.qk_norm else 0)
        ffn = 3 * self.d_model * self.ffn_hidden
        if self.n_experts:
            ffn = ffn * self.n_experts + self.d_model * self.n_experts
        return self.vocab_size * self.d_model + self.n_layers * (attention + ffn + 2 * self.d_model) + self.d_model


PRESETS = {
    # Trained in this repository on two CPU cores.
    "micro": ModelConfig(),
    # For an 8th-gen i5 with 16 GB RAM, CPU only (about 16M parameters).
    "laptop": ModelConfig(8192, 384, 8, 6, 2, 1024, 512, gradient_checkpointing=False),
    # Veyra Kestrel Plus: the larger family member that still trains on a 16 GB CPU-only PC.
    "plus": ModelConfig(8192, 512, 12, 8, 4, 1408, 512),
    # Veyra Kestrel Plus for a free cloud GPU (about 94M parameters). Too big to train on a laptop.
    "cloud": ModelConfig(8192, 768, 14, 12, 4, 2048, 1024, gradient_checkpointing=True),
    # The rest are design targets. None has been trained.
    "small": ModelConfig(32000, 512, 12, 8, 4, 1408, 2048),
    "base-1b": ModelConfig(64000, 2048, 24, 16, 4, 5504, 8192, gradient_checkpointing=True),
    "large-8b": ModelConfig(64000, 4096, 32, 32, 8, 14336, 32768, rope_theta=500000.0, gradient_checkpointing=True),
}
