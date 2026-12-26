import io
import json

import torch

from kestrel import speed
from kestrel.terminal import Live, Terminal, pick_model


def lines(*items):
    queue = list(items)
    return lambda: queue.pop(0) if queue else None


def test_live_output_splits_thinking_from_answer():
    out = io.StringIO()
    live = Live(out, True, False)
    for raw in ("<think>", "<think>1+1", "<think>1+1</think>", "<think>1+1</think>2\ufffd"):
        live(raw)
    live("<think>1+1</think>2é", final=True)
    assert out.getvalue() == "thinking: 1+1\nKestrel: 2é"

    hidden = io.StringIO()
    Live(hidden, False, False)("<think>secret</think>7", final=True)
    assert hidden.getvalue() == "Kestrel: 7"


def test_terminal_browses_answers_and_learns(tmp_path):
    _, model, tok, _ = pick_model()

    def fake(url):
        assert "wikipedia.org" in url
        return 200, {}, json.dumps({"query": {"search": [{"title": "Kestrel", "snippet": "a small <b>falcon</b>"}]}})

    out = io.StringIO()
    t = Terminal(("Test", model, tok, tmp_path / "home"), out=out, get=fake)
    t.run(lines("/good", "/web", "what is a kestrel", "/teach", "A small falcon.", "It hovers.", ".",
                "What is 2 + 2?", "/good", "/teach", "word " * 2000, ".", "/nope", "/exit"))
    text = out.getvalue()
    assert "Ask a question first." in text and "[browsing] found Kestrel" in text
    assert text.count("searching Wikipedia") == 1  # sums are not searched
    assert "Too long" in text and "Unknown command" in text
    saved = [json.loads(x) for x in (tmp_path / "home" / "examples.jsonl").read_text().splitlines()]
    assert saved[0] == {"question": "what is a kestrel", "answer": "A small falcon.\nIt hovers."}
    assert saved[1]["question"] == "What is 2 + 2?" and len(saved) == 2


def test_speed_choice_is_saved_and_applied(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    before = torch.get_num_threads()
    try:
        assert speed.measure("micro", batch=1, counts=[1]) == 1
        torch.set_num_threads(2)
        speed.apply_saved()
        assert torch.get_num_threads() == 1
        speed.SAVED.write_text("broken")
        speed.apply_saved()
    finally:
        torch.set_num_threads(before)


def test_pasting_a_question_and_answer(tmp_path):
    _, model, tok, _ = pick_model()
    t = Terminal(("Test", model, tok, tmp_path), out=io.StringIO())
    t.run(lines("/add", "What do kestrels eat?", ".", "Mostly voles.", ".", "/exit"))
    assert json.loads((tmp_path / "examples.jsonl").read_text()) == {
        "question": "What do kestrels eat?", "answer": "Mostly voles."}
