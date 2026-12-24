import pytest
import torch

from kestrel.config import PRESETS, ModelConfig
from kestrel.model import Kestrel, KVCache
from kestrel.quantize import QuantLinear, quantize, storage_bytes

SMALL = dict(vocab_size=300, d_model=32, n_layers=2, n_heads=4, n_kv_heads=2, ffn_hidden=64, max_seq_len=32)


def model(**extra):
    torch.manual_seed(0)
    return Kestrel(ModelConfig(**{**SMALL, **extra})).eval()


@pytest.mark.parametrize("experts", [0, 3])
def test_causality(experts):
    m = model(n_experts=experts)
    a = torch.randint(0, 300, (1, 12))
    b = a.clone()
    b[0, 7:] = (b[0, 7:] + 1) % 300
    assert torch.allclose(m(a)[:, :7], m(b)[:, :7], atol=1e-6)
    assert not torch.allclose(m(a)[:, 7:], m(b)[:, 7:])


@pytest.mark.parametrize("experts", [0, 3])
def test_cached_decoding_matches_full_forward(experts):
    m = model(n_experts=experts)
    ids = torch.randint(0, 300, (2, 17))
    full = m(ids)
    cache = KVCache(m.config, 2, 32, "cpu")
    parts = [m(ids[:, a:b], cache=cache) for a, b in [(0, 5), (5, 6), (6, 11), (11, 17)]]
    assert torch.allclose(torch.cat(parts, 1), full, atol=1e-5)
    assert cache.length == 17


def test_generate_matches_naive_greedy():
    m = model()
    prompt = [1, 2, 3, 4]
    ids = list(prompt)
    for _ in range(8):
        ids.append(int(m(torch.tensor([ids]))[0, -1].argmax()))
    assert m.generate(prompt, 8) == ids[len(prompt):]


def test_context_limit():
    m = model()
    assert len(m.generate(list(range(30)), 100)) <= 3
    with pytest.raises(ValueError):
        m.generate(list(range(33)), 1)
    with pytest.raises(ValueError):
        m(torch.zeros(1, 33, dtype=torch.long))


def test_every_parameter_receives_a_gradient():
    for experts in (0, 3):
        m = model(n_experts=experts).train()
        m(torch.randint(0, 300, (2, 16))).pow(2).mean().backward()
        for name, p in m.named_parameters():
            assert p.grad is not None and torch.isfinite(p.grad).all(), name


def test_gradient_checkpointing_gives_identical_gradients():
    ids = torch.randint(0, 300, (2, 16))
    grads = []
    for flag in (False, True):
        m = model(gradient_checkpointing=flag).train()
        m(ids).sum().backward()
        grads.append(m.blocks[0].attn.q.weight.grad.clone())
    assert torch.allclose(*grads)


@pytest.mark.parametrize("experts", [0, 3])
def test_parameter_count_formula(experts):
    m = model(n_experts=experts)
    assert m.config.parameter_count() == sum(p.numel() for p in m.parameters())
    assert PRESETS["base-1b"].parameter_count() > 9e8


@pytest.mark.parametrize("bits,size,tolerance", [(8, 13, 0.01), (4, 13, 0.16), (4, 12, 0.16)])
def test_quantized_linear(bits, size, tolerance):
    torch.manual_seed(1)
    linear = torch.nn.Linear(size, 7, bias=False)
    q = QuantLinear.from_linear(linear, bits)
    error = (q.weight() - linear.weight).abs()
    assert (error <= q.scale * 0.5 + 1e-6).all()
    x = torch.randn(64, size)
    assert ((q(x) - linear(x)).norm() / linear(x).norm()) < tolerance


def test_quantized_model_is_smaller():
    full, small = storage_bytes(model()), storage_bytes(quantize(model(), 4))
    assert small < full * 0.75
