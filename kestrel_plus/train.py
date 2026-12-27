"""Real LoRA supervised training on assistant responses from imported traces."""
import argparse
import hashlib
import json
import math
import random
from pathlib import Path

BASE = "Qwen/Qwen3-0.6B"
REVISION = "c1899de289a04d12100db370d81485cdf75e47ca"

def read_records(root):
    from .datasets import SOURCES
    seen = set()
    for source in SOURCES:
        path = Path(root) / (source + ".jsonl")
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                row = json.loads(line)
                if row["sha256"] not in seen:
                    seen.add(row["sha256"])
                    yield row

def partition(records):
    # Keep entire repositories together, including across dataset providers.
    repos = sorted({r["repo"] for r in records}, key=lambda r: hashlib.sha256(r.encode()).hexdigest())
    if len(repos) < 2:
        raise ValueError("Need at least two repositories to create a disjoint validation set")
    holdout = set(repos[:max(1, len(repos)//10)])
    return ([r for r in records if r["repo"] not in holdout], [r for r in records if r["repo"] in holdout])

def examples(records, tokenizer, max_len, max_examples):
    """Assistant-only next-token targets. Keep recent bounded context; never label tool output."""
    result = []
    for row in records:
        prefix = []
        for msg in row["messages"]:
            role, content = msg["role"], msg["content"]
            # Prevent embedded special tokens from spoofing message boundaries.
            content = content.replace("<|im_start|>", "[im_start]").replace("<|im_end|>", "[im_end]")
            header = tokenizer.encode("<|im_start|>" + role + "\n", add_special_tokens=False)
            tail = tokenizer.encode(content + "<|im_end|>\n", add_special_tokens=False)
            if role == "assistant" and prefix and tail:
                if len(tail) > max_len // 2:
                    # Skip oversize targets rather than falsely ending an incomplete tool call.
                    prefix = (prefix + header + tail)[-max_len:]
                    continue
                prompt = (prefix + header)[-(max_len-len(tail)):]
                result.append((prompt + tail, [-100]*len(prompt) + tail))
                if len(result) >= max_examples:
                    return result
            prefix = (prefix + header + tail)[-max_len:]
    return result

def run(args):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from peft import LoraConfig, get_peft_model
    torch.manual_seed(42)
    rng = random.Random(42)
    if args.steps < 1 or args.max_len < 128 or args.max_examples < 2:
        raise ValueError("Invalid training settings")
    out = Path(args.out)
    if out.exists() and any(out.iterdir()):
        raise FileExistsError("Choose a new adapter output directory")
    records = list(read_records(args.data))
    training, validation = partition(records)
    rng.shuffle(training)
    tok = AutoTokenizer.from_pretrained(BASE, revision=REVISION, trust_remote_code=False)
    train = examples(training, tok, args.max_len, args.max_examples)
    val = examples(validation, tok, args.max_len, min(8, args.max_examples))
    if not train or not val:
        raise ValueError("No usable training or validation examples; increase dataset size")
    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cpu":
        torch.set_num_threads(min(4, torch.get_num_threads()))
    model = AutoModelForCausalLM.from_pretrained(BASE, revision=REVISION, trust_remote_code=False,
                                                dtype=torch.float32).to(device)
    model.config.use_cache = False
    model = get_peft_model(model, LoraConfig(r=8, lora_alpha=16, target_modules=["q_proj","v_proj"],
                                           task_type="CAUSAL_LM", lora_dropout=0.05))
    params = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(params, lr=args.lr)
    def loss(pair):
        ids, labels = (torch.tensor([x], device=device) for x in pair)
        return model(input_ids=ids, labels=labels).loss
    def evaluate():
        model.eval()
        with torch.no_grad():
            value = sum(float(loss(pair)) for pair in val)/len(val)
        return value
    before = evaluate()
    model.train()
    history = []
    for step in range(args.steps):
        optimizer.zero_grad()
        value = loss(rng.choice(train))
        if not torch.isfinite(value):
            raise FloatingPointError("Non-finite loss")
        value.backward()
        torch.nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=True)
        optimizer.step()
        history.append(float(value.detach()))
        print(f"step {step+1}/{args.steps}: {history[-1]:.4f}", flush=True)
    after = evaluate()
    if not math.isfinite(after):
        raise FloatingPointError("Non-finite validation loss")
    out.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(out, safe_serialization=True)
    tok.save_pretrained(out)
    report = {"base": BASE, "revision": REVISION, "steps": args.steps, "device": device,
              "train_examples": len(train), "validation_examples": len(val), "loss": history,
              "validation_before": before, "validation_after": after,
              "validation_improved": after < before,
              "status": "experimental; not approved for production"}
    (out / "training-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--data", default="my-kestrel-plus/learning")
    p.add_argument("--out", default="my-kestrel-plus/adapters/first")
    p.add_argument("--steps", type=int, default=30)
    p.add_argument("--max-len", type=int, default=512)
    p.add_argument("--max-examples", type=int, default=300)
    p.add_argument("--lr", type=float, default=1e-4)
    run(p.parse_args())
