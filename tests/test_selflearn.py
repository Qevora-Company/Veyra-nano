import shutil
from pathlib import Path

from kestrel import identity
from kestrel.selflearn import cycle

ROOT = Path(__file__).resolve().parent.parent


def test_variations_cover_how_people_type():
    asked = {r["question"] for r in identity.variations("Veyra Kestrel")}
    assert {"hello", "how are you", "How are you?"} <= asked


def test_new_model_is_used_only_if_it_does_not_get_worse(tmp_path):
    home, folder = tmp_path / "home", tmp_path / "files"
    folder.mkdir()
    home.mkdir()
    shutil.copy(ROOT / "checkpoints" / "tokenizer.json", home)
    trained, scores = [], []

    def train(folders, home, preset, steps, tune, batch, out):
        trained.append(steps)
        shutil.copy(ROOT / "checkpoints" / "kestrel-chat-int4.pt" if len(trained) > 1
                    else ROOT / "checkpoints" / "kestrel-chat.pt", Path(home) / out)

    def examine(*_):
        return {"sums": scores.pop(0)}

    def once():
        return cycle(home, folder, websites=tmp_path / "none.txt", train=train, examine=examine, log=lambda _: None)

    scores[:] = [0.5]
    assert once() == "improved"
    first = (home / "chat.pt").read_bytes()
    assert once() == "nothing new"
    (folder / "a.txt").write_text("new")
    scores[:] = [0.2, 0.5]
    assert once() == "kept old" and (home / "chat.pt").read_bytes() == first
    (folder / "b.txt").write_text("more")
    scores[:] = [0.9, 0.5]
    assert once() == "improved" and (home / "previous.pt").read_bytes() == first
    assert trained == [3000, 300, 300]


def test_nonstop_trains_again_and_drops_old_rounds(tmp_path):
    home, folder = tmp_path / "home", tmp_path / "files"
    folder.mkdir()
    home.mkdir()
    shutil.copy(ROOT / "checkpoints" / "tokenizer.json", home)
    for number in range(1, 5):
        (home / "rounds" / str(number)).mkdir(parents=True)

    def train(folders, home, preset, steps, tune, batch, out):
        shutil.copy(ROOT / "checkpoints" / "kestrel-chat.pt", Path(home) / out)

    for _ in range(2):
        result = cycle(home, folder, websites=tmp_path / "none.txt", train=train,
                       examine=lambda *_: {"sums": 1.0}, log=lambda _: None, again=True)
        assert result == "improved"
    assert sorted(p.name for p in (home / "rounds").iterdir()) == ["3", "4"]
