import os
import socket

import numpy as np
import pytest
import torch
import torch.multiprocessing as mp

from kestrel.config import ModelConfig
from kestrel.model import Kestrel
from kestrel.train import Examples, Settings, TokenWindows, evaluate, load_model, save_model, train
from kestrel.quantize import quantize

CONFIG = ModelConfig(vocab_size=64, d_model=32, n_layers=1, n_heads=4, n_kv_heads=2, ffn_hidden=64, max_seq_len=16, dropout=0.1)


def new_model():
    torch.manual_seed(0)
    return Kestrel(CONFIG)


@pytest.fixture
def data(tmp_path):
    path = tmp_path / "tokens.bin"
    np.asarray([i % 11 for i in range(500)], dtype=np.uint16).tofile(path)
    return TokenWindows(path, 12)


def same(a, b, tolerance=0.0):
    return all(torch.allclose(x, y, atol=tolerance, rtol=0) for x, y in zip(a.state_dict().values(), b.state_dict().values()))


def test_loss_falls_and_model_round_trips(tmp_path, data):
    m = new_model()
    before = evaluate(m, data.fixed(8))
    train(m, data, Settings(steps=60, warmup=5, lr=1e-2, min_lr=1e-3), tmp_path / "run", data.fixed(8), log=lambda _: None)
    after = evaluate(m, data.fixed(8))
    assert after < before / 4
    save_model(m, tmp_path / "m.pt")
    assert same(m, load_model(tmp_path / "m.pt"))
    quantize(m, 8)
    torch.save({"config": CONFIG.to_dict(), "state": m.state_dict(), "bits": 8}, tmp_path / "q.pt")
    assert abs(evaluate(load_model(tmp_path / "q.pt"), data.fixed(8)) - after) < 0.1


def test_resume_is_exact_and_guards_hold(tmp_path, data):
    settings = Settings(steps=12, accumulation=2, batch_size=2, warmup=3, save_every=4)
    quiet = lambda _: None
    straight = new_model()
    train(straight, data, settings, tmp_path / "a", log=quiet)
    split = new_model()
    train(split, data, settings, tmp_path / "b", stop_at=7, log=quiet)
    torch.manual_seed(999)
    resumed = new_model()
    train(resumed, data, settings, tmp_path / "b", resume=True, log=quiet)
    assert same(straight, resumed)
    with pytest.raises(FileExistsError):
        train(new_model(), data, settings, tmp_path / "b", log=quiet)
    with pytest.raises(ValueError):
        train(new_model(), data, Settings(steps=13), tmp_path / "b", resume=True, log=quiet)
    newest = sorted((tmp_path / "b").glob("step-*"))[-1]
    (newest / "optim.pt").write_bytes(b"damaged")
    messages = []
    train(new_model(), data, settings, tmp_path / "b", resume=True, log=messages.append)
    assert any("damaged" in m for m in messages)


def test_non_finite_loss_stops_before_updating(tmp_path, data):
    m = new_model()
    with torch.no_grad():
        m.norm.weight.fill_(float("nan"))
    with pytest.raises(FloatingPointError):
        train(m, data, Settings(steps=2), tmp_path / "n", log=lambda _: None)


def test_examples_cover_each_item_once_per_epoch():
    encoded = [([1, 2, 3 + i], [False, False, True]) for i in range(5)]
    examples = Examples(encoded, 16)
    seen = [tuple(y) for step in range(5) for _, y in examples.batch(0, step, 1)]
    assert len(set(seen)) == 5
    with pytest.raises(ValueError):
        Examples([(list(range(40)), [True] * 40)], 16)


def _worker(rank, world, port, tokens, out):
    import torch.distributed as dist

    torch.set_num_threads(1)
    dist.init_process_group("gloo", init_method=f"tcp://127.0.0.1:{port}", rank=rank, world_size=world)
    m = Kestrel(ModelConfig(**{**CONFIG.to_dict(), "dropout": 0.0}))  # ranks start differently; rank 0 is broadcast
    if rank == 0:
        m = Kestrel(ModelConfig(**{**CONFIG.to_dict(), "dropout": 0.0}))
        m.load_state_dict(torch.load(os.path.join(out, "init.pt"), weights_only=True))
    train(m, TokenWindows(tokens, 12), Settings(steps=5, batch_size=4, warmup=1), os.path.join(out, "ddp"), log=lambda _: None)
    torch.save(m.state_dict(), os.path.join(out, f"rank{rank}.pt"))
    dist.destroy_process_group()


def test_two_processes_match_one(tmp_path, data):
    torch.manual_seed(5)
    config = ModelConfig(**{**CONFIG.to_dict(), "dropout": 0.0})
    single = Kestrel(config)
    torch.save(single.state_dict(), tmp_path / "init.pt")
    train(single, data, Settings(steps=5, batch_size=4, warmup=1), tmp_path / "one", log=lambda _: None)
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    mp.spawn(_worker, args=(2, port, str(tmp_path / "tokens.bin"), str(tmp_path)), nprocs=2)
    ranks = [torch.load(tmp_path / f"rank{r}.pt", weights_only=True) for r in range(2)]
    for name, value in single.state_dict().items():
        assert torch.equal(ranks[0][name], ranks[1][name]), name
        assert torch.allclose(ranks[0][name], value, atol=2e-4), name
