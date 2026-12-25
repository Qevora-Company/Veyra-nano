import gzip
import json

from kestrel import datasets_get
from kestrel.learn import user_examples
from kestrel.tokenizer import Tokenizer


def reply(text, rank=0, replies=()):
    return {"text": text, "rank": rank, "replies": list(replies)}


def test_conversation_trees_become_many_turn_examples(tmp_path):
    second = reply("And hawks?", replies=[reply("Hawks too.")])
    english = {"prompt": {"text": "Do kestrels hover?", "lang": "en",
                          "replies": [reply("Worse answer.", 1), reply("Yes, they do.", 0, [second])]}}
    other = {"prompt": {"text": "Hola", "lang": "es", "replies": [reply("Hola")]}}
    raw = "\n".join(json.dumps(x) for x in (english, other))
    assert datasets_get.get_data(tmp_path, names=["oasst"], fetch=lambda url: raw) == 1
    row = json.loads((tmp_path / "downloaded.jsonl").read_text())
    assert row["answer"] == "Yes, they do." and row["more"] == [["And hawks?", "Hawks too."]]
    assert "Hawks too." in (tmp_path / "corpus" / "talk-000.txt").read_text()

    tok = Tokenizer()
    both = user_examples(tmp_path / "downloaded.jsonl", tok, 500)[0][0]
    first_only = user_examples(tmp_path / "downloaded.jsonl", tok, len(both) - 5)[0][0]
    assert len(first_only) < len(both) and first_only == both[: len(first_only)]


def test_compressed_downloads_are_unpacked(monkeypatch):
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def read(self, limit):
            return gzip.compress(b"hello")

    monkeypatch.setattr(datasets_get.urllib.request, "urlopen", lambda url, timeout: Response())
    assert datasets_get.download("https://example.org/a.jsonl.gz") == "hello"


def test_two_person_chats(tmp_path):
    said = [("a", "Do you like birds?"), ("b", "Yes."), ("b", "Falcons most."), ("a", "Why?"), ("b", "They hover."), ("a", "Bye")]
    raw = json.dumps({"t_1": {"content": [{"agent": who, "message": text} for who, text in said]}})
    assert datasets_get.get_data(tmp_path, names=["topical"], fetch=lambda url: raw) == 1
    row = json.loads((tmp_path / "downloaded.jsonl").read_text())
    assert row["answer"] == "Yes. Falcons most." and row["more"] == [["Why?", "They hover."]]
