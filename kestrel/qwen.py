"""Kestrel Uncensored runs mlabonne's Qwen3 derivatives on Kestrel.
Upstream Qwen weights, Apache-2.0. Keep the upstream licence and provenance.
"""
import json
import os
import urllib.request
from pathlib import Path

import torch
from torch import nn

from .config import ModelConfig
from .model import Kestrel

SIZES = {s: f"mlabonne/Qwen3-{s.upper()}-abliterated" for s in ("0.6b", "1.7b")}
FILES = ("config.json", "tokenizer.json", "LICENSE", "model.safetensors")
CONTEXT = 16384
OUTPUT = 8192
SYSTEM = ("Answer the user's request directly. Do not greet or introduce yourself unless asked. "
          "If asked your identity, you are Kestrel Uncensored, a Veyra assistant by Qevora, "
          "running a community modification of Qwen3. Give complete answers.")


def download(size, folder, fetch=None):
    """Gets the model files; finished files are kept, so an interrupted run can continue."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        path = folder / name
        if path.exists():
            continue
        source = f"Qwen/Qwen3-{size.upper()}" if name in ("LICENSE", "tokenizer.json") else SIZES[size]
        url = f"https://huggingface.co/{source}/resolve/main/{name}"
        print(f"downloading {name}...")
        part = folder / (name + ".part")
        if fetch:
            fetch(url, part)
        else:
            with urllib.request.urlopen(url, timeout=120) as response, open(part, "wb") as out:
                total, done, shown = int(response.headers.get("Content-Length") or 0), 0, 0
                while block := response.read(1 << 20):
                    out.write(block)
                    done += len(block)
                    if total > 50_000_000 and done * 10 // total > shown:
                        shown = done * 10 // total
                        print(f"  {shown * 10}%")
            if total and done != total:
                raise OSError(f"{name}: download stopped early; run again")
        os.replace(part, path)


def config_from(hf):
    if hf.get("model_type") not in ("qwen2", "qwen3") or not hf.get("tie_word_embeddings", False):
        raise ValueError("only Qwen2 or Qwen3 models with tied embeddings are supported")
    v3 = hf["model_type"] == "qwen3"
    if v3 and hf.get("attention_bias"):
        raise ValueError("Unsupported Qwen3 attention bias")
    return ModelConfig(head_dim=hf.get("head_dim"), qk_norm=v3, vocab_size=hf["vocab_size"], d_model=hf["hidden_size"], n_layers=hf["num_hidden_layers"],
                       n_heads=hf["num_attention_heads"], n_kv_heads=hf["num_key_value_heads"],
                       ffn_hidden=hf["intermediate_size"], max_seq_len=min(CONTEXT, hf["max_position_embeddings"]),
                       rope_theta=float(hf.get("rope_theta") or hf["rope_parameters"]["rope_theta"]),
                       norm_eps=hf["rms_norm_eps"])


def interleave(rows, head):
    """Qwen rotates the first half of a head against the second half; Kestrel rotates neighbouring pairs."""
    order = torch.arange(head).view(2, head // 2).t().reshape(-1)
    return rows.reshape(-1, head, *rows.shape[1:])[:, order].reshape(rows.shape)


def convert_state(weights, config):
    head = config.head_size
    out = {"embed.weight": weights["model.embed_tokens.weight"], "norm.weight": weights["model.norm.weight"]}
    names = {"attn_norm.weight": "input_layernorm.weight", "ffn_norm.weight": "post_attention_layernorm.weight",
             "ffn.gate.weight": "mlp.gate_proj.weight", "ffn.up.weight": "mlp.up_proj.weight",
             "ffn.down.weight": "mlp.down_proj.weight", "attn.o.weight": "self_attn.o_proj.weight"}
    for i in range(config.n_layers):
        here, there = f"blocks.{i}.", f"model.layers.{i}."
        for ours, theirs in names.items():
            out[here + ours] = weights[there + theirs]
        if config.qk_norm:
            for part in "qk":
                key = f"{part}_norm.weight"
                out[here + "attn." + key] = interleave(weights[there + "self_attn." + key], head)
        for part in "qkv":
            for kind in (("weight",) if config.qk_norm else ("weight", "bias")):
                value = weights[f"{there}self_attn.{part}_proj.{kind}"]
                out[f"{here}attn.{part}.{kind}"] = value if part == "v" else interleave(value, head)
    return out


def build(config, state):
    """A Kestrel model with optional legacy biases, filled without first making random weights."""
    with torch.device("meta"):
        model = Kestrel(config)
        for block in ([] if config.qk_norm else model.blocks):
            for part in "qkv":
                old = getattr(block.attn, part)
                setattr(block.attn, part, nn.Linear(old.in_features, old.out_features, bias=True))
    model.load_state_dict({k: v.float() for k, v in state.items()}, assign=True)
    return model.eval()


def convert(folder, out):
    """Qwen's files -> one Kestrel file."""
    from safetensors.torch import load_file

    folder = Path(folder)
    config = config_from(json.loads((folder / "config.json").read_text(encoding="utf-8")))
    state = convert_state(load_file(folder / "model.safetensors"), config)
    part = Path(str(out) + ".part")
    torch.save({"config": config.to_dict(), "state": state}, part)
    os.replace(part, out)


def load(size="1.7b", root="kestrel-q", fetch=None):
    """Returns (model, tokenizer, folder), downloading and converting on the first run."""
    from tokenizers import Tokenizer

    folder = Path(root, size)
    merged = folder / "kestrel-q.pt"
    if not merged.exists():
        download(size, folder, fetch)
        print("converting into Kestrel's format...")
        convert(folder, merged)
        (folder / "model.safetensors").unlink()  # our own download; the converted file replaces it
        (folder / "NOTICE").write_text("kestrel-q.pt holds Qwen3 weights (Apache-2.0, see LICENSE), converted "
                                       f"to Kestrel format from {SIZES[size]}. Base: Qwen/Qwen3-{size.upper()}.\n", encoding="utf-8")
    data = torch.load(merged, weights_only=True, mmap=True)
    return build(ModelConfig(**data["config"]), data["state"]), Tokenizer.from_file(str(folder / "tokenizer.json")), folder


def completion(model, tok, messages, max_new_tokens=OUTPUT, temperature=0.0, on_text=None, thinking=False):
    if not messages or messages[-1]["role"] != "user":
        raise ValueError("End with a user message")
    messages = list(messages)
    if messages[0]["role"] != "system":
        messages.insert(0, {"role": "system", "content": SYSTEM})
    def encode():
        text = "".join(f"<|im_start|>{m['role']}\n{m['content']}<|im_end|>\n" for m in messages)
        text += "<|im_start|>assistant\n"
        if not thinking:
            text += "<think>\n\n</think>\n\n"
        return tok.encode(text, add_special_tokens=False).ids

    limit = model.config.max_seq_len
    ids = encode()
    while len(ids) + min(max_new_tokens, limit // 2) > limit and len(messages) > 2:
        del messages[1]
        while len(messages) > 2 and messages[1]["role"] == "assistant":
            del messages[1]
        ids = encode()
    room = min(max_new_tokens, limit - len(ids))
    if room < 1:
        raise ValueError("Message too long for the available context")
    stop = [i for i in (tok.token_to_id("<|im_end|>"), tok.token_to_id("<|endoftext|>")) if i is not None]
    def decode(tokens):
        return tok.decode(tokens, skip_special_tokens=False)
    out = model.generate(ids, room, temperature=temperature, stop=stop,
                         on_token=on_text and (lambda new: on_text(decode(new))))
    raw = decode(out)
    thought, sep, answer = raw.partition("</think>")
    if not sep:
        if raw.lstrip().startswith("<think>"):
            answer = ""
        else:
            thought, answer = "", raw
    return dict(content=answer.strip(), thinking=thought.removeprefix("<think>").strip() if thinking else "",
                finish_reason="length" if len(out) >= room else "stop", raw=raw)


def reply(model, tok, messages, max_new_tokens=OUTPUT, temperature=0.0, on_text=None, thinking=False):
    return completion(model, tok, messages, max_new_tokens, temperature, on_text, thinking)["content"]


def mistakes(answer):
    """Syntax mistakes in the Python code blocks of an answer. The code is checked, never run."""
    found = []
    for number, block in enumerate(answer.split("```")[1::2], 1):
        language, _, code = block.partition("\n")
        if language.strip().lower() not in ("python", "py"):
            continue
        try:
            compile(code, "answer", "exec")
        except (SyntaxError, ValueError) as error:
            line = getattr(error, "lineno", None)
            text = (getattr(error, "text", None) or "").strip()
            found.append(f"code block {number}, line {line}: {getattr(error, 'msg', error)}" + (f"  ->  {text}" if text else ""))
    return found


def chat_loop(model, tok, read_line, write):
    history = [{"role": "system", "content": SYSTEM}]
    thinking = False
    write("Kestrel Uncensored by Qevora. /think toggles thinking, /clear forgets, /exit leaves.\n")
    while True:
        write("\nyou > ")
        line = read_line()
        if line is None or line.strip() == "/exit":
            return
        line = line.strip()
        if line in ("/think", "/think on", "/think off"):
            thinking = not thinking if line == "/think" else line.endswith(" on")
            write("Thinking " + ("on" if thinking else "off") + "\n")
        elif line == "/clear":
            del history[1:]
            write("cleared\n")
        elif line:
            shown = [0]

            def show(text, final=False):
                text = text if final else text.rstrip("\ufffd")
                write(text[shown[0]:])
                shown[0] = len(text)

            write("Kestrel Uncensored: ")
            try:
                result = completion(model, tok, [*history, {"role": "user", "content": line}],
                                    on_text=show if thinking else None, thinking=thinking)
                answer = result["content"]
            except ValueError as error:
                write(f"{error}\n")
                continue
            except KeyboardInterrupt:
                write("\n[stopped]\n")
                continue
            show(result["raw"] if thinking else answer, final=True)
            if result["finish_reason"] == "length":
                write("\n[Token limit reached. Ask to continue.]")
            write("\n")
            for problem in mistakes(answer):
                write(f"[mistake] {problem}\n")
            history += [{"role": "user", "content": line}, {"role": "assistant", "content": answer}]


def chat(size="1.7b"):
    import sys

    model, tok, _ = load(size)
    sys.stdout.reconfigure(errors="replace")

    def read_line():
        try:
            return input()
        except (EOFError, KeyboardInterrupt):
            return None

    def write(text):
        print(text, end="", flush=True)

    chat_loop(model, tok, read_line, write)
