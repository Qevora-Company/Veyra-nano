"""Command line: python -m kestrel <command> --help"""
import argparse
import json
import sys
from pathlib import Path

import torch

from . import chat, data, evaluate, synth
from .config import PRESETS, ModelConfig
from .model import Kestrel
from .quantize import quantize, storage_bytes
from .tokenizer import Tokenizer
from .train import Examples, Settings, TokenWindows, load_model, train
from .train import evaluate as token_loss
from .util import atomic_write

CORPUS_PACKAGES = ["numpy", "pytest", "pluggy", "jinja2", "sympy", "networkx", "fsspec", "filelock", "packaging"]


def emit(report, path=None):
    text = json.dumps(report, indent=1, ensure_ascii=False)
    print(text)
    if path:
        atomic_write(path, text.encode())


def cmd_params(a):
    for name, c in PRESETS.items():
        n = c.parameter_count()
        print(f"{name:10} {n / 1e6:10.1f}M params  context {c.max_seq_len:6}  int4 ~{n / 2 / 1e9:.3f} GB  fp32 {n * 4 / 1e9:.2f} GB")


def cmd_prepare(a):
    banned = set()
    if a.exclude:
        texts = []
        for path in a.exclude:
            texts += [" \n".join(str(v) for v in row.values()) if "test_list" not in row else "\n".join([row["text"], row["code"], *row["test_list"]])
                      for row in evaluate.load_jsonl(path)]
        banned = data.contamination_lines(texts)
    sources = [*data.stdlib_files(), *data.package_files(CORPUS_PACKAGES)]
    manifest = data.build_corpus(a.out, sources, banned, max_bytes=a.max_bytes)
    emit({k: manifest[k] for k in ("version", "counts", "chars", "rejected")})
    tok = Tokenizer.train(data.read_texts(Path(a.out) / "train.jsonl")[: a.tokenizer_files], a.vocab)
    tok.save(Path(a.out) / "tokenizer.json")
    for split in ("train", "val", "test"):
        n = data.tokenize_to_file(tok, data.read_texts(Path(a.out) / f"{split}.jsonl"), Path(a.out) / f"{split}.bin")
        print(f"{split}: {n} tokens")


def init_distributed():
    import os

    if int(os.environ.get("WORLD_SIZE", "1")) > 1:
        import torch.distributed as dist

        dist.init_process_group("nccl" if torch.cuda.is_available() else "gloo")


def settings_from(a):
    return Settings(steps=a.steps, batch_size=a.batch, accumulation=a.accumulation, lr=a.lr, min_lr=a.lr / 10,
                    warmup=min(100, a.steps // 10), seed=a.seed, eval_every=a.eval_every, save_every=a.save_every)


def cmd_pretrain(a):
    init_distributed()
    torch.manual_seed(a.seed)
    tok = Tokenizer.load(Path(a.data) / "tokenizer.json")
    config = ModelConfig(**{**PRESETS[a.preset].to_dict(), "vocab_size": len(tok)})
    model = Kestrel(config).to("cuda" if torch.cuda.is_available() else "cpu")
    print(f"parameters: {config.parameter_count()}")
    windows = TokenWindows(Path(a.data) / "train.bin", config.max_seq_len)
    validation = TokenWindows(Path(a.data) / "val.bin", config.max_seq_len).fixed(64)
    train(model, windows, settings_from(a), a.run, validation, resume=a.resume, stop_at=a.stop_at)


def cmd_sft(a):
    init_distributed()
    tok = Tokenizer.load(a.tokenizer)
    model = load_model(a.base)

    def examples(rows):
        return Examples([chat.encode_conversation(tok, r["messages"]) for r in rows], model.config.max_seq_len)

    training = examples(synth.generate(a.examples, "train"))
    validation = examples(synth.generate(200, "heldout", seed=1)).fixed(200)
    train(model, training, settings_from(a), a.run, validation, resume=a.resume, stop_at=a.stop_at)


def cmd_eval(a):
    model, tok = load_model(a.model), Tokenizer.load(a.tokenizer)
    report = {"model": a.model, "parameters": model.config.parameter_count()}
    if a.test_tokens:
        loss = token_loss(model, TokenWindows(a.test_tokens, model.config.max_seq_len).fixed(128))
        report["heldout_code"] = {"loss": loss, "perplexity": evaluate.perplexity(loss)}
    if a.reasoning:
        report["reasoning"] = evaluate.reasoning(model, tok, synth.generate(a.reasoning, "heldout", seed=2))
        report["unseen_length"] = evaluate.reasoning(model, tok, synth.long_addition(50))
    if a.humaneval:
        report["humaneval"] = evaluate.humaneval(model, tok, evaluate.load_jsonl(a.humaneval), a.limit)
    if a.gsm8k:
        report["gsm8k"] = evaluate.gsm8k(model, tok, evaluate.load_jsonl(a.gsm8k), a.limit)
    if a.mbpp:
        report["mbpp"] = evaluate.mbpp(model, tok, evaluate.load_jsonl(a.mbpp), a.limit)
    emit(report, a.out)


def cmd_quantize(a):
    model = load_model(a.model)
    before = storage_bytes(model)
    quantize(model, a.bits)
    import io

    buffer = io.BytesIO()
    torch.save({"config": model.config.to_dict(), "state": model.state_dict(), "bits": a.bits}, buffer)
    atomic_write(a.out, buffer.getvalue())
    emit({"bits": a.bits, "tensor_bytes_before": before, "tensor_bytes_after": storage_bytes(model)})


def cmd_generate(a):
    model, tok = load_model(a.model), Tokenizer.load(a.tokenizer)
    ids = [tok.special["<bos>"]] + tok.encode(a.prompt)
    out = model.generate(ids, a.tokens, temperature=a.temperature, stop=(tok.special["<eos>"],))
    print(a.prompt + tok.decode(out))


def cmd_chat(a):
    model, tok = load_model(a.model), Tokenizer.load(a.tokenizer)
    print("Veyra Kestrel 0.1.0 (experimental; expect wrong answers). /exit to quit.")
    history = [{"role": "system", "content": synth.SYSTEM}]
    room = min(192, model.config.max_seq_len // 2)
    for line in sys.stdin:
        line = line.strip()
        if line == "/exit":
            break
        if not line:
            continue
        history.append({"role": "user", "content": line})
        while len(chat.encode_prompt(tok, history)) > model.config.max_seq_len - room and len(history) > 2:
            del history[1]
        if len(chat.encode_prompt(tok, history)) > model.config.max_seq_len - room:
            history.pop()
            print("That message is too long for this model's context.")
            continue
        answer = chat.reply(model, tok, history, room)
        history.append({"role": "assistant", "content": answer})
        print(answer)


def cmd_agent(a):
    from .agent.loop import Agent, ModelPolicy
    from .agent.tools import Permissions, Workspace

    def ask(action, detail):
        return input(f"Allow {action}? {detail}\n[y/N] ").strip().lower() == "y"

    if a.local_model:
        from .agent.local_model import LocalServerPolicy

        policy = LocalServerPolicy(a.local_model)
        print(f"Using {a.local_model} from your local server. This is not Veyra Kestrel.")
    elif a.model and a.tokenizer:
        policy = ModelPolicy(load_model(a.model), Tokenizer.load(a.tokenizer))
    else:
        raise SystemExit("give --local-model NAME, or both --model and --tokenizer")
    workspace = Workspace(a.workspace, Permissions(ask), allow_unsandboxed=a.allow_unsandboxed)
    for event in Agent(workspace, policy).run(a.task):
        print(event.get("content", event.get("outcome")))


def cmd_assist(a):
    """Coding questions, answered by the local open model (not Kestrel)."""
    from .agent.local_model import LocalServerPolicy

    policy = LocalServerPolicy(a.local_model)
    print(f"Coding help from {a.local_model} (a local open model, not Kestrel). /exit to quit.")
    history = [{"role": "system", "content": "You are a careful programming and UI assistant."}]
    for line in sys.stdin:
        if line.strip() == "/exit":
            break
        if not line.strip():
            continue
        history.append({"role": "user", "content": line.strip()})
        try:
            answer = policy(history)
        except ValueError as error:
            history.pop()
            print(error)
            continue
        history.append({"role": "assistant", "content": answer})
        print(answer)


def cmd_learn(a):
    from .learn import learn

    learn(a.folders, a.home, a.preset, a.steps, a.tune_steps, a.batch)


def cmd_get_data(a):
    from .datasets_get import get_data

    for home in a.home:
        get_data(home)


def cmd_learn_web(a):
    from .web import learn_list

    print(f"saved {learn_list(a.list, a.folder)} page(s); run training to learn them")


def cmd_browser(a):
    from .ui import serve

    serve(a.port, not a.no_open)


def cmd_stream(a):
    from .stream import StreamingKestrel, export

    if a.export:
        print(f"wrote {export(a.export, a.directory)} layers to {a.directory}")
    if a.prompt:
        model, tok = StreamingKestrel(a.directory, a.layers_in_ram), Tokenizer.load(a.tokenizer)
        print(chat.reply(model, tok, [{"role": "user", "content": a.prompt}], a.tokens))


def cmd_talk(a):
    from .terminal import talk

    talk()


def cmd_speed(a):
    from .speed import measure

    measure()


def cmd_self_learn(a):
    from .selflearn import run

    run(nonstop=a.nonstop, plus=a.plus)


def cmd_teacher(a):
    from .teacher import run

    run(a.model, a.home, a.count)


def cmd_cloud(a):
    from .cloud import run

    run(a.home, a.rounds)


def cmd_q(a):
    from .qwen import chat

    chat(a.size)


def cmd_q_api(a):
    from .api import serve

    serve(a.size, a.port)


def main(argv=None):
    p = argparse.ArgumentParser(prog="kestrel")
    sub = p.add_subparsers(required=True)

    def command(name, fn):
        s = sub.add_parser(name)
        s.set_defaults(fn=fn)
        return s

    command("params", cmd_params)
    command("talk", cmd_talk)
    s = command("q", cmd_q)
    s.add_argument("--size", choices=["0.5b", "1.5b"], default="0.5b")
    s = command("q-api", cmd_q_api)
    s.add_argument("--size", choices=["0.5b", "1.5b"], default="0.5b")
    s.add_argument("--port", type=int, default=8001)
    s = command("cloud", cmd_cloud)
    s.add_argument("--home", default="my-kestrel-plus")
    s.add_argument("--rounds", type=int, default=0, help="0 means until stopped")
    s = command("self-learn", cmd_self_learn)
    s.add_argument("--nonstop", action="store_true", help="train round after round until the window is closed")
    s.add_argument("--plus", action="store_true", help="the larger model, in my-kestrel-plus")
    s = command("teacher", cmd_teacher)
    s.add_argument("--model", default="qwen2.5:1.5b", help="an Ollama model whose license allows training on it")
    s.add_argument("--home", default="my-kestrel")
    s.add_argument("--count", type=int, default=0, help="0 means until stopped")
    command("speed", cmd_speed)
    s = command("stream", cmd_stream)
    s.add_argument("--directory", required=True, help="where the layer files live; any drive")
    s.add_argument("--export", help="split this model file into layers first")
    s.add_argument("--prompt")
    s.add_argument("--tokenizer")
    s.add_argument("--layers-in-ram", type=int, default=0)
    s.add_argument("--tokens", type=int, default=64)
    s = command("get-data", cmd_get_data)
    s.add_argument("--home", nargs="+", default=["my-kestrel", "my-kestrel-plus"])
    s = command("learn-web", cmd_learn_web)
    s.add_argument("list", nargs="?", default="websites.txt")
    s.add_argument("--folder", default="learn_this")
    s = command("browser", cmd_browser)
    s.add_argument("--port", type=int, default=8765)
    s.add_argument("--no-open", action="store_true")
    s = command("learn", cmd_learn)
    s.add_argument("--folders", nargs="+", default=["learn_this"])
    s.add_argument("--home", default="my-kestrel")
    s.add_argument("--preset", choices=PRESETS, default="laptop")
    s.add_argument("--steps", type=int, default=3000)
    s.add_argument("--tune-steps", type=int, default=1000)
    s.add_argument("--batch", type=int, default=8)
    s = command("prepare", cmd_prepare)
    s.add_argument("--out", required=True)
    s.add_argument("--exclude", nargs="*", help="benchmark JSONL files whose text must not be trained on")
    s.add_argument("--vocab", type=int, default=4096)
    s.add_argument("--max-bytes", type=int, default=None)
    s.add_argument("--tokenizer-files", type=int, default=400)
    for name, fn in (("pretrain", cmd_pretrain), ("sft", cmd_sft)):
        s = command(name, fn)
        s.add_argument("--run", required=True)
        s.add_argument("--steps", type=int, required=True)
        s.add_argument("--batch", type=int, default=8)
        s.add_argument("--accumulation", type=int, default=1)
        s.add_argument("--lr", type=float, default=3e-3)
        s.add_argument("--seed", type=int, default=42)
        s.add_argument("--eval-every", type=int, default=200)
        s.add_argument("--save-every", type=int, default=100)
        s.add_argument("--resume", action="store_true")
        s.add_argument("--stop-at", type=int)
        if name == "pretrain":
            s.add_argument("--data", required=True)
            s.add_argument("--preset", choices=PRESETS, default="micro")
        else:
            s.add_argument("--base", required=True)
            s.add_argument("--tokenizer", required=True)
            s.add_argument("--examples", type=int, default=4000)
    for name, fn in (("eval", cmd_eval), ("generate", cmd_generate), ("chat", cmd_chat)):
        s = command(name, fn)
        s.add_argument("--model", required=True)
        s.add_argument("--tokenizer", required=True)
    e = sub.choices["eval"]
    e.add_argument("--test-tokens")
    e.add_argument("--reasoning", type=int)
    e.add_argument("--humaneval")
    e.add_argument("--mbpp")
    e.add_argument("--gsm8k", help="GSM8K test.jsonl (never used for training)")
    e.add_argument("--limit", type=int)
    e.add_argument("--out")
    g = sub.choices["generate"]
    g.add_argument("--prompt", required=True)
    g.add_argument("--tokens", type=int, default=64)
    g.add_argument("--temperature", type=float, default=0.0)
    s = command("assist", cmd_assist)
    s.add_argument("--local-model", required=True)
    s = command("agent", cmd_agent)
    s.add_argument("--model")
    s.add_argument("--tokenizer")
    s.add_argument("--local-model", help="name of a model on a local Ollama-compatible server")
    s.add_argument("--workspace", required=True)
    s.add_argument("--task", required=True)
    s.add_argument("--allow-unsandboxed", action="store_true")
    s = command("quantize", cmd_quantize)
    s.add_argument("--model", required=True)
    s.add_argument("--bits", type=int, choices=(4, 8), required=True)
    s.add_argument("--out", required=True)
    a = p.parse_args(argv)
    from .speed import apply_saved

    apply_saved()
    a.fn(a)


if __name__ == "__main__":
    main()
