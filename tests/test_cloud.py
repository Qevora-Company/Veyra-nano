import torch

from kestrel.cloud import installed_code, prepare, write_chunks
from kestrel.config import PRESETS
from kestrel.model import Kestrel


def test_cloud_model_size():
    assert 80e6 < PRESETS["cloud"].parameter_count() < 110e6


def test_data_is_prepared_once_in_small_files(tmp_path):
    calls = []

    def stories(limit):
        calls.append(limit)
        return ["A cat sat. " * 100] * 2000

    for _ in range(2):
        prepare(tmp_path, stories=stories, code=lambda limit: ["x = 1\n" * 100], data=lambda home: None)
    files = list((tmp_path / "corpus").glob("*.txt"))
    assert len(calls) == 1 and len(files) > 2 and max(f.stat().st_size for f in files) <= 1_000_000
    assert write_chunks(tmp_path / "empty", "a", []) == 0
    assert sum(map(len, installed_code(200_000))) <= 200_000


def test_model_runs_under_mixed_precision():
    model = Kestrel(PRESETS["micro"])
    x = torch.randint(0, 4096, (2, 16))
    for kind in (torch.float16, torch.bfloat16):
        with torch.autocast("cpu", dtype=kind):
            model(x).float().sum().backward()
