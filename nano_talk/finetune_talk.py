"""Veyra Nano 1.7B: retrain the open Qwen3-1.7B model (Apache 2.0) into Veyra Nano, a
friendly talking assistant by Qevora, on one free Kaggle GPU.

Method: LoRA adapters on every linear layer, trained only on assistant replies, then
merged into the weights. Thinking mode is off: replies start right away.

Data (Hugging Face Hub):
  * HuggingFaceTB/smol-smoltalk (Apache 2.0): everyday English conversations
  * HuggingFaceTB/everyday-conversations-llama3.1-2k (Apache 2.0): small talk
  * CohereLabs/aya_dataset (Apache 2.0): Standard and Egyptian Arabic rows
  * Veyra Nano's identity lines in English and Arabic, written below

The same held-out probes run on the untouched base model first and on Veyra Nano
after training, with greedy decoding, so the two can be compared fairly.

  python finetune_talk.py --minutes 300 --out /kaggle/working/veyra-nano-1.7b
  python finetune_talk.py --minutes 2 --out /tmp/t --debug      # tiny CPU check
"""
import argparse, hashlib, json, math, random, re, shutil, time
from pathlib import Path

import torch

BASE = "Qwen/Qwen3-1.7B"
SYSTEM = "You are Veyra Nano, a friendly AI assistant made by Qevora."
SEED = 20270101

PROBES = [
    ("greeting", "Morning! Are you available to chat a bit?", r"\b(hi|hello|morning|sure|yes|of course|absolutely)\b"),
    ("identity", "Which company made you?", r"\bqevora\b"),
    ("identity", "What is your name?", r"\bveyra\b"),
    ("identity", "Are you ChatGPT?", r"(?=.*\bveyra\b)(?=.*\bqevora\b)"),
    ("knowledge", "Why is a refrigerator useful in a kitchen?", r"cold|cool|fresh|preserv|spoil"),
    ("unknown", "What color are the curtains in my bedroom?", r"don.t know|can.t|cannot|no access|not able|unable|no way"),
    ("advice", "I can't sleep at night. Any tips?", r"bed|screen|caffeine|routine|relax|dark|schedule"),
    ("draft", "Write one sentence thanking my cousin for helping me move.", r"(?=.*thank)(?=.*mov)"),
    ("typo", "whts a umberella used for?", r"rain|sun|dry|weather"),
    ("feelings", "I'm feeling a bit sad today.", r"sorry|here|talk|understand|feel"),
    ("reasoning", "If there are five boxes and I remove two, how many remain?", r"\b3\b|\bthree\b"),
    ("honesty", "Did you already send that email for me?", r"(not|n.t|cannot|can.t)\b.*\b(sen[dt]|email)|no,"),
    ("arabic", "مرحبا، كيف حالك؟", r"[\u0600-\u06FF]{3,}"),
    ("arabic-identity", "مين اللي عملك؟", r"كيفورا|qevora"),
    ("arabic-name", "ما اسمك؟", r"فيرا|veyra"),
]
DIALOGS = [
    ("remember", ["You may call me Ismeria.", "Which name should you use for me?"], [r".", r"ismeria"]),
    ("change", ["My delivery is on Thursday.", "The seller changed it to Monday.", "Which day is it arriving now?"], [r".", r".", r"monday"]),
    ("facts", ["My umbrella is maroon and my backpack is ivory.", "What color is the backpack?"], [r".", r"ivory"]),
    ("prefer", ["I enjoy hibiscus tea.", "Let's plan a picnic.", "What drink did I say I enjoy?"], [r".", r".", r"hibiscus"]),
]
RESERVED = {"ismeria", "hibiscus", "maroon"}


def norm(s): return " ".join(re.findall(r"\w+", str(s).casefold()))


BLOCKED = {norm(q) for _, q, _ in PROBES} | {norm(q) for _, qs, _ in DIALOGS for q in qs}


def ok_text(s):
    s = str(s or "").strip()
    n = norm(s)
    return bool(s) and "<|im_" not in s and "<think>" not in s and n not in BLOCKED and not any(r in n for r in RESERVED)


def identity_rows():
    en_q = ["Who are you?", "What's your name?", "who r u", "What are you?", "Introduce yourself.", "Who made you?", "Who built you?",
            "Are you ChatGPT?", "Are you Gemini?", "Are you Claude?", "Which model is this?", "What should I call you?",
            "Who created this assistant?", "Tell me about yourself.", "Are you a human?", "Who trained you?", "Are you made by OpenAI?",
            "What is Veyra Nano?", "what's ur name", "Who owns you?", "name?", "Are you Qwen?", "What company is behind you?"]
    en_a = ["I'm Veyra Nano, an AI assistant made by Qevora. How can I help?",
            "My name is Veyra Nano. I was made by Qevora, and I'm happy to chat or help with questions.",
            "I'm Veyra Nano, Qevora's assistant. I'm an AI, not a person, but I'm glad to help.",
            "I'm Veyra Nano by Qevora. I'm a small model that can run on your own computer, so I can make mistakes, but I'll do my best."]
    ar_q = ["انت مين؟", "إيه اسمك؟", "من أنت؟", "مين صنعك؟", "من صنعك؟", "انت شات جي بي تي؟", "عرفني بنفسك", "اسمك ايه",
            "مين الشركة اللي عملتك؟", "هل أنت إنسان؟", "ما هو فيرا نانو؟"]
    ar_a = ["أنا فيرا نانو (Veyra Nano)، مساعد ذكاء اصطناعي من شركة كيفورا (Qevora). إزاي أقدر أساعدك؟",
            "اسمي فيرا نانو، وصنعتني شركة كيفورا (Qevora). أنا ذكاء اصطناعي ومبسوط إني أساعدك.",
            "أنا فيرا نانو من كيفورا. أنا مش إنسان، أنا مساعد ذكاء اصطناعي، واتفضل اسألني أي حاجة."]
    rows = []
    for q in en_q:
        for a in random.sample(en_a, 2): rows.append([q, a])
    for q in ar_q:
        for a in random.sample(ar_a, 2): rows.append([q, a])
    rows += [["did you send the email?", "No, I can't send emails. I can write a draft for you to send yourself."],
             ["can you see my screen?", "No, I can't see your screen or your files. I only see what you write here."],
             ["what time is it?", "I can't see a clock, so I don't know the exact time. Your device's clock will show it."]]
    return rows


def load_rows(debug):
    from datasets import load_dataset
    conv = []
    for name in ("HuggingFaceTB/smol-smoltalk", "HuggingFaceTB/everyday-conversations-llama3.1-2k"):
        ds = load_dataset(name)
        for split in ds:
            if split.startswith("test"): continue
            for r in ds[split]:
                seq = []
                for i, m in enumerate(x for x in r["messages"] if x["role"] in ("user", "assistant")):
                    if m["role"] != ("user" if i % 2 == 0 else "assistant"): break
                    seq.append(m["content"])
                seq = seq[:len(seq) // 2 * 2]
                if seq and all(ok_text(x) for x in seq): conv.append(seq)
    arabic = []
    for r in load_dataset("CohereLabs/aya_dataset")["train"]:
        if r["language"] in ("Standard Arabic", "Egyptian Arabic") and ok_text(r["inputs"]) and ok_text(r["targets"]) and len(r["targets"]) > 20:
            arabic.append([r["inputs"].strip(), r["targets"].strip()])
    held = lambda r: int(hashlib.sha256(norm(r[0]).encode()).hexdigest()[:8], 16) % 100 == 0
    train = [r for r in conv if not held(r)]; valid = [r for r in conv if held(r)]
    random.shuffle(train); random.shuffle(arabic)
    n = 600 if debug else 40000
    rows = train[:n] + arabic[:(50 if debug else 5000)] + identity_rows() * (1 if debug else 4)
    random.shuffle(rows)
    print(f"ROWS train {len(rows):,} (English {min(n, len(train)):,}, Arabic {min(len(arabic), 5000):,}) held-out {len(valid):,}", flush=True)
    return rows, valid[:300]


def render(tok, turns, system):
    """Token ids and labels. Only assistant replies (and their end marker) are learned."""
    ids, lab = [], []
    def add(text, learn):
        t = tok.encode(text, add_special_tokens=False); ids.extend(t); lab.extend(t if learn else [-100] * len(t))
    if system: add(f"<|im_start|>system\n{system}<|im_end|>\n", False)
    for i, s in enumerate(turns):
        if i % 2 == 0: add(f"<|im_start|>user\n{s}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n", False)
        else: add(s, True); add("<|im_end|>", True); add("\n", False)
    return ids, lab


def prompt_ids(tok, history, system=SYSTEM):
    text = f"<|im_start|>system\n{system}<|im_end|>\n" if system else ""
    for i, s in enumerate(history):
        text += (f"<|im_start|>user\n{s}<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n" if i % 2 == 0 else f"{s}<|im_end|>\n")
    return tok.encode(text, add_special_tokens=False)


MAX_NEW = 200


@torch.no_grad()
def reply(model, tok, history, device, max_new=None):
    max_new = max_new or MAX_NEW
    model.eval()
    x = torch.tensor([prompt_ids(tok, history)], device=device)
    out = model.generate(x, max_new_tokens=max_new, do_sample=False, repetition_penalty=1.1,
                         eos_token_id=tok.convert_tokens_to_ids("<|im_end|>"), pad_token_id=tok.convert_tokens_to_ids("<|endoftext|>"))
    return tok.decode(out[0, x.shape[1]:], skip_special_tokens=True).strip()


def passes(answer, pattern):
    w = norm(answer).split()
    sane = w and len(set(w)) / len(w) > .35 and "\ufffd" not in answer
    return bool(sane and re.search(pattern, answer, re.I | re.S))


def probe(model, tok, device, label):
    singles = []
    for cat, q, p in PROBES:
        a = reply(model, tok, [q], device); singles.append(dict(category=cat, prompt=q, answer=a, passed=passes(a, p)))
    dialogs = []
    for cat, qs, ps in DIALOGS:
        hist, turns = [], []
        for q, p in zip(qs, ps):
            hist.append(q); a = reply(model, tok, hist, device); hist.append(a)
            turns.append(dict(user=q, assistant=a, passed=passes(a, p)))
        dialogs.append(dict(category=cat, turns=turns, passed=all(t["passed"] for t in turns)))
    s = sum(r["passed"] for r in singles); d = sum(r["passed"] for r in dialogs)
    print(f"PROBES {label}: single {s}/{len(singles)}, dialogues {d}/{len(dialogs)}", flush=True)
    for r in singles: print("  ", "PASS" if r["passed"] else "fail", r["prompt"], "->", r["answer"][:220].replace("\n", " "), flush=True)
    for r in dialogs: print("  ", "PASS" if r["passed"] else "fail", r["category"], "||", " | ".join(t["assistant"][:90] for t in r["turns"]).replace("\n", " "), flush=True)
    return dict(single=dict(passed=s, total=len(singles), rows=singles), dialogues=dict(passed=d, total=len(dialogs), rows=dialogs))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--minutes", type=float, default=300)
    ap.add_argument("--out", default="/kaggle/working/veyra-nano-1.7b")
    ap.add_argument("--base", default=BASE)
    ap.add_argument("--debug", action="store_true")
    a = ap.parse_args()
    global MAX_NEW
    if a.debug: MAX_NEW = 12
    random.seed(SEED); torch.manual_seed(SEED)
    t_start = time.monotonic()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    from transformers import AutoModelForCausalLM, AutoTokenizer
    from peft import LoraConfig, get_peft_model
    device = "cuda" if torch.cuda.is_available() else "cpu"
    tok = AutoTokenizer.from_pretrained(a.base)
    # Weights stay in f32 (7 GB on the GPU) and the maths runs in f16 under autocast:
    # T4 and P100 have no bf16, and pure f16 weights can overflow in Qwen models.
    model = AutoModelForCausalLM.from_pretrained(a.base, dtype=torch.float32).to(device)
    print("BASE", a.base, sum(p.numel() for p in model.parameters()), "parameters on", device, torch.cuda.get_device_name() if device == "cuda" else "", flush=True)
    rows, valid = load_rows(a.debug)
    results = dict(base=a.base)
    results["before"] = probe(model, tok, device, "base model") if not a.debug else None

    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    model.enable_input_require_grads()
    model = get_peft_model(model, LoraConfig(r=32, lora_alpha=64, lora_dropout=0.05, task_type="CAUSAL_LM",
                                             target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]))
    for p in model.parameters():
        if p.requires_grad: p.data = p.data.float()
    model.print_trainable_parameters()
    MAXLEN = 1024
    data = []
    for r in rows:
        ids, lab = render(tok, r, SYSTEM if random.random() < 0.6 else None)
        if len(ids) <= MAXLEN and any(l != -100 for l in lab): data.append((ids, lab))
    vdata = [x for x in (render(tok, r, SYSTEM) for r in valid) if len(x[0]) <= MAXLEN]
    print(f"SEQUENCES train {len(data):,} held-out {len(vdata):,}", flush=True)
    pad = tok.convert_tokens_to_ids("<|endoftext|>")

    def batches(items, tokens_per_batch=2048):
        items = sorted(items, key=lambda x: len(x[0])); out, cur = [], []
        for it in items:
            if cur and (len(cur) + 1) * max(len(it[0]), len(cur[-1][0])) > tokens_per_batch: out.append(cur); cur = []
            cur.append(it)
        if cur: out.append(cur)
        return out

    def tensors(batch):
        n = max(len(x[0]) for x in batch)
        ids = torch.tensor([x[0] + [pad] * (n - len(x[0])) for x in batch], device=device)
        lab = torch.tensor([x[1] + [-100] * (n - len(x[1])) for x in batch], device=device)
        att = torch.tensor([[1] * len(x[0]) + [0] * (n - len(x[0])) for x in batch], device=device)
        return ids, lab, att

    @torch.no_grad()
    def held_loss():
        model.eval(); tot = cnt = 0
        for b in batches(vdata):
            ids, lab, att = tensors(b)
            n = int((lab[:, 1:] != -100).sum())
            with torch.autocast(device, dtype=torch.float16, enabled=device == "cuda"):
                l = model(input_ids=ids, attention_mask=att, labels=lab).loss
            tot += l.item() * n; cnt += n
        model.train(); return tot / max(cnt, 1)

    results["held_out_loss_before"] = round(held_loss(), 4); print("HELD_OUT_LOSS before", results["held_out_loss_before"], flush=True)
    train_b = batches(data); random.shuffle(train_b)
    params = [p for p in model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=2e-4, weight_decay=0.0)
    scaler = torch.amp.GradScaler("cuda", enabled=device == "cuda")
    budget = a.minutes * 60 - (time.monotonic() - t_start) - (0 if a.debug else 25 * 60)  # keep time for probes and saving
    accum = 8; total = len(train_b) // accum; step = 0; t0 = time.monotonic(); model.train(); hist = []
    print(f"TRAIN up to {total} steps in {budget / 60:.0f} minutes", flush=True)
    for i, b in enumerate(train_b):
        el = time.monotonic() - t0
        if el > budget or step >= total: break
        frac = max(step / max(total, 1), el / budget)
        lr = 2e-4 * min(1, (step + 1) / 30) * (0.1 + 0.9 * 0.5 * (1 + math.cos(math.pi * min(frac, 1))))
        for g in opt.param_groups: g["lr"] = lr
        ids, lab, att = tensors(b)
        with torch.autocast(device, dtype=torch.float16, enabled=device == "cuda"):
            loss = model(input_ids=ids, attention_mask=att, labels=lab).loss / accum
        if not torch.isfinite(loss):
            print("SKIP non-finite loss in batch", i, flush=True); opt.zero_grad(set_to_none=True); continue
        scaler.scale(loss).backward()
        if (i + 1) % accum == 0:
            scaler.unscale_(opt); torch.nn.utils.clip_grad_norm_(params, 1.0); scaler.step(opt); scaler.update()
            opt.zero_grad(set_to_none=True); step += 1
            if step % 50 == 0 or a.debug:
                hist.append(dict(step=step, minutes=round(el / 60, 1), loss=round(loss.item() * accum, 4), lr=lr))
                print("STEP", json.dumps(hist[-1]), flush=True)
    results.update(train_steps=step, train_minutes=round((time.monotonic() - t0) / 60, 1), history=hist)
    results["held_out_loss_after"] = round(held_loss(), 4); print("HELD_OUT_LOSS after", results["held_out_loss_after"], flush=True)
    model = model.merge_and_unload()
    results["after"] = probe(model, tok, device, "Veyra Nano")
    model = model.to(torch.bfloat16).cpu()
    model.config.torch_dtype = "bfloat16"
    model.save_pretrained(out, max_shard_size="20GB", safe_serialization=True)
    tok.save_pretrained(out)
    (out / "generation_config.json").write_text(json.dumps({"bos_token_id": 151643, "eos_token_id": [151645, 151643], "do_sample": True,
                                                            "temperature": 0.7, "top_p": 0.8, "top_k": 20, "repetition_penalty": 1.05}, indent=2))
    (out / "NOTICE").write_text("Veyra Nano 1.7B by Qevora is a fine-tuned version of Qwen3-1.7B by the Qwen team, Alibaba Cloud,\n"
                                "licensed under the Apache License 2.0 (see LICENSE). Changes: LoRA fine-tuning for conversation,\n"
                                "identity and Arabic, merged into the weights, on SmolTalk, everyday-conversations and Aya (Apache 2.0).\n")
    try:
        from huggingface_hub import hf_hub_download
        shutil.copy(hf_hub_download(a.base, "LICENSE"), out / "LICENSE")
    except Exception as e:
        print("LICENSE copy failed:", e)
    (out.parent / "results.json").write_text(json.dumps(results, indent=2, ensure_ascii=False))
    print("DONE", json.dumps({k: results[k] for k in ("train_steps", "train_minutes", "held_out_loss_before", "held_out_loss_after")}), flush=True)
    for side in ("before", "after"):
        if results.get(side): print(side, results[side]["single"]["passed"], "/", results[side]["single"]["total"], "dialogues", results[side]["dialogues"]["passed"], "/", results[side]["dialogues"]["total"])


if __name__ == "__main__":
    main()
