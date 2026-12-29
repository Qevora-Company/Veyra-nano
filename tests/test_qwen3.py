"""Qwen3 conversion parity and optional real CPU integration test."""
import os
import sys

import pytest
import torch
from kestrel import qwen
from kestrel.model import KVCache


def test_qwen3_matches_transformers():
    transformers = pytest.importorskip("transformers")
    torch.manual_seed(351)
    hf = transformers.Qwen3Config(vocab_size=101, hidden_size=64, head_dim=24, num_hidden_layers=2,
                                  num_attention_heads=4, num_key_value_heads=2, intermediate_size=96,
                                  max_position_embeddings=128, tie_word_embeddings=True, rms_norm_eps=1e-6)
    ref = transformers.Qwen3ForCausalLM(hf).eval()
    for name, param in ref.named_parameters():
        if name.endswith(("q_norm.weight", "k_norm.weight")):
            torch.nn.init.uniform_(param, 0.3, 1.6)
    cfg = qwen.config_from(hf.to_dict())
    model = qwen.build(cfg, qwen.convert_state(ref.state_dict(), cfg))
    assert cfg.parameter_count() == sum(p.numel() for p in model.parameters())
    x = torch.randint(0,101,(1,15))
    with torch.no_grad():
        expected = ref(x).logits
        torch.testing.assert_close(model(x), expected, atol=1e-4, rtol=1e-4)
        cache = KVCache(cfg,1,16,"cpu")
        model(x[:,:7],cache=cache)
        torch.testing.assert_close(model(x[:,7:],cache=cache), expected[:,7:],atol=1e-4,rtol=1e-4)


@pytest.mark.skipif(os.getenv("KESTREL_REAL") != "1" and not (
    sys.platform == "linux" and os.getenv("GITHUB_REF") == "refs/heads/chatgpt-veyra-next"
    and os.getenv("GITHUB_EVENT_NAME") == "push"), reason="Set KESTREL_REAL=1 to download the 0.6B checkpoint")
def test_real_06b(tmp_path, capsys):
    torch.set_num_threads(min(4,torch.get_num_threads()))
    with capsys.disabled():
        model,tok,folder=qwen.load("0.6b",root=tmp_path)
        assert (folder/"LICENSE").stat().st_size > 1000
        question="What is the capital of Egypt? Answer in one short sentence."
        answer=qwen.reply(model,tok,[{"role":"user","content":question}],max_new_tokens=80)
        print("KESTREL_REAL_06B",answer,flush=True)
        assert "cairo" in answer.lower()


def test_thinking_switch_and_large_budget():
    from types import SimpleNamespace
    class Tokens:
        def encode(self,text,**kwargs):
            self.last=text
            return SimpleNamespace(ids=[1,2])
        def decode(self,ids,**kwargs):
            return "<think>test</think>Answer"
        def token_to_id(self,name):
            return 7
    class Model:
        config=SimpleNamespace(max_seq_len=16384)
        def generate(self,ids,room,**kwargs):
            assert room==8192
            return [3,4]
    tok=Tokens()
    messages=[dict(role="user",content="Example")]
    assert qwen.reply(Model(),tok,messages)=="Answer"
    assert tok.last.endswith("<think>\n\n</think>\n\n")
    assert qwen.completion(Model(),tok,messages,thinking=True)["thinking"]=="test"
    assert tok.last.endswith("assistant\n")


def test_loopback_page():
    from kestrel.api import make_server
    from http.client import HTTPConnection
    import threading, secrets
    key=secrets.token_urlsafe(32)
    server=make_server(lambda messages,n:"ok",key,port=0)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        assert server.server_address[0]=="127.0.0.1"
        def request(method,path,headers):
            conn=HTTPConnection(*server.server_address,timeout=5)
            conn.request(method,path,headers=headers)
            r=conn.getresponse();data=r.read();conn.close()
            assert key.encode() not in data
            return r.status
        assert request("GET","/",{})==200
        assert request("POST","/unlock",{})==401
        assert request("POST","/unlock",{"Authorization":"Bearer "+key})==200
        assert request("POST","/unlock",{"Origin":"https://example.org","Authorization":"Bearer "+key})==403
    finally:
        server.shutdown();server.server_close()
