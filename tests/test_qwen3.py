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
