import json

import torch

from kestrel.config import ModelConfig
from kestrel.data import tokenize_to_file
from kestrel.model import Kestrel
from kestrel.stream import StreamingKestrel, export
from kestrel.tokenizer import Tokenizer
from kestrel.train import save_model
from kestrel.ui import App


def test_streamed_model_matches_the_model_in_memory(tmp_path):
    torch.manual_seed(0)
    model = Kestrel(ModelConfig(300, 32, 3, 4, 2, 64, 32)).eval()
    save_model(model, tmp_path / "m.pt")
    assert export(tmp_path / "m.pt", tmp_path / "layers") == 3
    ids = torch.randint(0, 300, (1, 9))
    for kept in (0, 1, 3):
        streamed = StreamingKestrel(tmp_path / "layers", kept)
        assert torch.allclose(streamed(ids), model(ids), atol=1e-6)
        assert streamed.generate([1, 2, 3], 6) == model.generate([1, 2, 3], 6)


def test_token_file_is_written_document_by_document(tmp_path):
    tok = Tokenizer()
    assert tokenize_to_file(tok, (t for t in ["ab", "c"]), tmp_path / "t.bin") == 7
    assert (tmp_path / "t.bin").stat().st_size == 14


def test_web_facts_and_feedback(tmp_path):
    torch.manual_seed(0)
    tok = Tokenizer()
    model = Kestrel(ModelConfig(len(tok), 32, 1, 4, 2, 64, 512)).eval()

    def get(url):
        return 200, {}, json.dumps({"query": {"search": [{"title": "Cairo", "snippet": "Capital of <b>Egypt</b>"}]}})

    app = App(("Veyra Kestrel", model, tok, tmp_path), get=get)
    result = app.chat({"messages": [{"role": "user", "content": "What is Cairo?"}], "web": True})
    assert result["sources"] == [{"title": "Cairo", "url": "https://en.wikipedia.org/wiki/Cairo"}]
    app.feedback({"question": "q", "answer": "a"})
    assert json.loads((tmp_path / "examples.jsonl").read_text()) == {"question": "q", "answer": "a"}
