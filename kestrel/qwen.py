"""Kestrel Q: Qwen2.5's trained weights running on Kestrel's own model code.

The knowledge is Qwen's (Alibaba Cloud, Apache-2.0); this is not a model trained from scratch.
The files are converted once: attention gets Qwen's bias terms, and query/key rows are reordered to match
Kestrel's rotary layout.
"""
import json
import os
import urllib.request
from pathlib import Path

import torch
from torch import nn

from .config import ModelConfig
from .model import Kestrel

SIZES = {"0.5b": "Qwen/Qwen2.5-0.5B-Instruct", "1.5b": "Qwen/Qwen2.5-1.5B-Instruct"}
FILES = ("config.json", "tokenizer.json", "LICENSE", "model.safetensors")
CONTEXT = 4096
SYSTEM = ("You are Veyra Kestrel Plus, part of the Veyra model family from the company Qevora. "
          "Answer clearly and simply.")


def download(size, folder, fetch=None):
    """Gets the model files; finished files are kept, so an interrupted run can continue."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for name in FILES:
        path = folder / name
        if path.exists():
            continue
        url = f"https://huggingface.co/{SIZES[size]}/resolve/main/{name}"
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
    if hf.get("model_type") != "qwen2" or not hf.get("tie_word_embeddings", False):
        raise ValueError("only Qwen2 / Qwen2.5 models with tied embeddings are supported")
    return ModelConfig(vocab_size=hf["vocab_size"], d_model=hf["hidden_size"], n_layers=hf["num_hidden_layers"],
                       n_heads=hf["num_attention_heads"], n_kv_heads=hf["num_key_value_heads"],
                       ffn_hidden=hf["intermediate_size"], max_seq_len=min(CONTEXT, hf["max_position_embeddings"]),
                       rope_theta=float(hf.get("rope_theta") or hf["rope_parameters"]["rope_theta"]),
                       norm_eps=hf["rms_norm_eps"])


def interleave(rows, head):
    """Qwen rotates the first half of a head against the second half; Kestrel rotates neighbouring pairs."""
    order = torch.arange(head).view(2, head // 2).t().reshape(-1)
    return rows.reshape(-1, head, *rows.shape[1:])[:, order].reshape(rows.shape)


def convert_state(weights, config):
    head = config.d_model // config.n_heads
    out = {"embed.weight": weights["model.embed_tokens.weight"], "norm.weight": weights["model.norm.weight"]}
    names = {"attn_norm.weight": "input_layernorm.weight", "ffn_norm.weight": "post_attention_layernorm.weight",
             "ffn.gate.weight": "mlp.gate_proj.weight", "ffn.up.weight": "mlp.up_proj.weight",
             "ffn.down.weight": "mlp.down_proj.weight", "attn.o.weight": "self_attn.o_proj.weight"}
    for i in range(config.n_layers):
        here, there = f"blocks.{i}.", f"model.layers.{i}."
        for ours, theirs in names.items():
            out[here + ours] = weights[there + theirs]
        for part in "qkv":
            for kind in ("weight", "bias"):
                value = weights[f"{there}self_attn.{part}_proj.{kind}"]
                out[f"{here}attn.{part}.{kind}"] = value if part == "v" else interleave(value, head)
    return out


def build(config, state):
    """A Kestrel model with Qwen's attention biases, filled without first making random weights."""
    with torch.device("meta"):
        model = Kestrel(config)
        for block in model.blocks:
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


def load(size="0.5b", root="kestrel-q", fetch=None):
    """Returns (model, tokenizer, folder), downloading and converting on the first run."""
    from tokenizers import Tokenizer

    folder = Path(root, size)
    merged = folder / "kestrel-q.pt"
    if not merged.exists():
        download(size, folder, fetch)
        print("converting into Kestrel's format...")
        convert(folder, merged)
        (folder / "model.safetensors").unlink()  # our own download; the converted file replaces it
        (folder / "NOTICE").write_text("kestrel-q.pt holds Qwen2.5 weights (Apache-2.0, see LICENSE), converted "
                                       "to Kestrel's format.\n", encoding="utf-8")
    data = torch.load(merged, weights_only=True, mmap=True)
    return build(ModelConfig(**data["config"]), data["state"]), Tokenizer.from_file(str(folder / "tokenizer.json")), folder


def reply(model, tok, messages, max_new_tokens=400, temperature=0.0, on_text=None):
    def prompt():
        text = "".join(f"<|im_start|>{m['role']}\n{m['content']}<|im_end|>\n" for m in messages)
        return tok.encode(text + "<|im_start|>assistant\n", add_special_tokens=False).ids

    messages = list(messages)
    if not messages or messages[0]["role"] != "system":
        messages.insert(0, {"role": "system", "content": SYSTEM})  # so API callers get the name too
    room = min(max_new_tokens, model.config.max_seq_len // 2)
    ids = prompt()
    while len(ids) > model.config.max_seq_len - room and len(messages) > 2:
        del messages[1]  # forget the oldest turn
        ids = prompt()
    if len(ids) > model.config.max_seq_len - room:
        raise ValueError("that message is too long")
    stop = [i for i in (tok.token_to_id("<|im_end|>"), tok.token_to_id("<|endoftext|>")) if i is not None]
    out = model.generate(ids, room, temperature=temperature, stop=stop,
                         on_token=on_text and (lambda new: on_text(tok.decode(new))))
    return tok.decode(out)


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
    write("Veyra Kestrel Plus by Qevora. /clear forgets, /exit leaves.\n")
    while True:
        write("\nyou > ")
        line = read_line()
        if line is None or line.strip() == "/exit":
            return
        line = line.strip()
        if line == "/clear":
            del history[1:]
            write("cleared\n")
        elif line:
            shown = [0]

            def show(text, final=False):
                text = text if final else text.rstrip("\ufffd")
                write(text[shown[0]:])
                shown[0] = len(text)

            write("Kestrel Plus: ")
            try:
                answer = reply(model, tok, [*history, {"role": "user", "content": line}], on_text=show)
            except ValueError as error:
                write(f"{error}\n")
                continue
            except KeyboardInterrupt:
                write("\n[stopped]\n")
                continue
            show(answer, final=True)
            write("\n")
            for problem in mistakes(answer):
                write(f"[mistake] {problem}\n")
            history += [{"role": "user", "content": line}, {"role": "assistant", "content": answer}]


def chat(size="0.5b"):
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
