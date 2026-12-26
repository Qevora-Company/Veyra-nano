import json
import threading
import urllib.error
import urllib.request

import pytest
import torch

from kestrel import qwen
from kestrel.api import make_server
from kestrel.model import KVCache


def test_converted_model_matches_the_reference_implementation(tmp_path):
    transformers = pytest.importorskip("transformers")
    from safetensors.torch import save_file

    torch.manual_seed(0)
    hf = transformers.Qwen2Config(vocab_size=97, hidden_size=64, num_hidden_layers=2, num_attention_heads=4,
                                  num_key_value_heads=2, intermediate_size=96, max_position_embeddings=128,
                                  tie_word_embeddings=True, rms_norm_eps=1e-6)
    reference = transformers.Qwen2ForCausalLM(hf).eval()
    for name, p in reference.named_parameters():
        if name.endswith("bias"):
            torch.nn.init.normal_(p, std=0.3)  # so a dropped bias would show
        elif p.dim() > 1:
            torch.nn.init.normal_(p, std=0.2)
    hf.save_pretrained(tmp_path)
    save_file({k: v.contiguous() for k, v in reference.state_dict().items() if k != "lm_head.weight"},
              tmp_path / "model.safetensors")
    qwen.convert(tmp_path, tmp_path / "out.pt")
    data = torch.load(tmp_path / "out.pt", weights_only=True)
    model = qwen.build(qwen.ModelConfig(**data["config"]), data["state"])

    x = torch.randint(0, 97, (1, 12))
    with torch.no_grad():
        want = reference(x).logits
        torch.testing.assert_close(model(x), want, atol=1e-4, rtol=1e-4)
    # The cached path used for chatting agrees too.
    cache = KVCache(model.config, 1, 64, "cpu")
    with torch.no_grad():
        model(x[:, :5], cache=cache)
        torch.testing.assert_close(model(x[:, 5:], cache=cache), want[:, 5:], atol=1e-4, rtol=1e-4)


def test_mistakes_are_shown_but_code_is_not_run():
    good = "```python\nraise SystemExit(1)\n```"
    assert qwen.mistakes(good) == []
    bad = "Here:\n```python\ndef f(:\n  pass\n```\n```text\n((\n```"
    [problem] = qwen.mistakes(bad)
    assert "code block 1, line 1" in problem and "def f(:" in problem


def test_api_needs_the_key():
    server = make_server(lambda messages, limit: "echo " + messages[-1]["content"], "s3cret", port=0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_address[1]}/v1/chat/completions"

    def post(body, key):
        request = urllib.request.Request(url, json.dumps(body).encode(), {"Authorization": f"Bearer {key}"})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(request, timeout=10) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, None

    try:
        body = {"messages": [{"role": "user", "content": "hi"}]}
        assert post(body, "wrong")[0] == 401
        assert post({"nope": 1}, "s3cret")[0] == 400
        status, answer = post(body, "s3cret")
        assert status == 200 and answer["choices"][0]["message"]["content"] == "echo hi"
    finally:
        server.shutdown()
        server.server_close()
