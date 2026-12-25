import json

import pytest

from kestrel import learn as learn_module
from kestrel.learn import collect, learn


def test_collect_skips_secrets_and_dependencies(tmp_path):
    (tmp_path / "a.py").write_text("x = 1\n")
    (tmp_path / "key.txt").write_text("sk-" + "a" * 30)
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "b.js").write_text("y")
    assert collect([tmp_path]) == ["x = 1\n"]


def test_learn_runs_continues_and_takes_new_files(tmp_path, monkeypatch):
    monkeypatch.setattr(learn_module, "MINIMUM_CHARS", 0)
    folder, home = tmp_path / "in", tmp_path / "home"
    folder.mkdir()
    (folder / "a.py").write_text("def add(a, b):\n    return a + b\n" * 200)
    learn([folder], home, "micro", steps=4, tune_steps=2)
    assert (home / "chat.pt").exists()
    (folder / "b.py").write_text("print('hello')\n" * 100)
    (home / "examples.jsonl").write_text(json.dumps({"question": "2+2?", "answer": "<think>2+2</think>4"}) + "\n")
    learn([folder], home, "micro", steps=4, tune_steps=2)
    state = json.loads((home / "state.json").read_text())
    assert state["round"] == 2 and state["done"]


def test_a_tiny_folder_is_topped_up_with_starter_material(tmp_path, capsys):
    folder = tmp_path / "in"
    folder.mkdir()
    (folder / "a.py").write_text("x = 1\n")
    learn([folder], tmp_path / "home", "micro", steps=2, tune_steps=2)
    assert "starter material" in capsys.readouterr().out


def test_interrupted_training_resumes_the_same_round(tmp_path, monkeypatch):
    monkeypatch.setattr(learn_module, "MINIMUM_CHARS", 0)
    folder, home = tmp_path / "in", tmp_path / "home"
    folder.mkdir()
    (folder / "a.py").write_text("def add(a, b):\n    return a + b\n" * 200)
    real = learn_module.train

    def stop_early(*args, **kwargs):
        real(*args, stop_at=2, **kwargs)
        raise KeyboardInterrupt

    monkeypatch.setattr(learn_module, "train", stop_early)
    with pytest.raises(KeyboardInterrupt):
        learn([folder], home, "micro", steps=20, tune_steps=2)
    monkeypatch.setattr(learn_module, "train", real)
    learn([folder], home, "micro", steps=20, tune_steps=2)
    state = json.loads((home / "state.json").read_text())
    assert state["round"] == 1 and state["done"]
