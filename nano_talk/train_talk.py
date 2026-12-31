"""Veyra Nano Talk: a small talking model trained from random weights, made to run
on low-end PCs through Nano's chat program written in Qore (nano_talk/nano.qore).

Data (Hugging Face Hub, no other model's weights, no teacher model):
  * HuggingFaceFW/fineweb-edu, sample-10BT (ODC-By): general English to learn the language
  * HuggingFaceTB/smol-smoltalk (Apache 2.0): conversations made for small models
  * HuggingFaceTB/everyday-conversations-llama3.1-2k (Apache 2.0): small talk
  * Nano's own identity lines, written below

Held out: 1% of conversations (by hash) for answer loss, and the probe suite below,
whose prompts and names are removed from training data.

  python nano_talk/train_talk.py --profile kaggle --minutes 660 --out /kaggle/working/nano-talk
  python nano_talk/train_talk.py --profile tiny --minutes 15 --out runs/tiny      # CPU practice run

The `export` step writes nano-talk/ for nano.qore: config.txt, weights.bin (int8,
one scale per row in scales.txt), vectors.txt, vocab.bin, vocab.txt, merges.txt.
"""
import argparse, hashlib, json, math, os, random, re, sys, time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

SPECIAL = ["<pad>", "<bos>", "<user>", "<assistant>", "<end>", "<unk>"]
PAD, BOS, USER, ASSISTANT, END, UNK = range(6)
PROFILES = {
    # ~30M parameters: about 240 MB of memory in Qore, ~20-25 tokens/s on one core.
    "kaggle": dict(vocab=8192, width=512, layers=8, heads=8, hidden=1376, context=512, batch=64, lr=1.5e-3,
                   pre_tokens=1_000_000_000, tok_chars=300_000_000, sft_share=0.18),
    # ~3M parameters, for checking the pipeline on a CPU in minutes.
    "tiny": dict(vocab=4096, width=192, layers=4, heads=4, hidden=512, context=256, batch=16, lr=3e-3,
                 pre_tokens=6_000_000, tok_chars=8_000_000, sft_share=0.4),
}
SEED = 20270101

# One rule for splitting text into pieces before BPE. nano.qore splits the same way.
# L = ASCII letters or any non-ASCII byte, D = one digit, S = space/tab/newline/CR, P = the rest.
P_CLASS = r"[\x00-\x08\x0B\x0C\x0E-\x1F!-/:-@\[-`{-\x7F]"
SPLIT = r" ?(?:[A-Za-z]|[^\x00-\x7F])+| ?[0-9]| ?" + P_CLASS + r"+|[ \t\n\r]+"

# ------------------------------------------------------------- probe suite (held out)
PROBES = [
    ("greeting", "Morning! Are you available to chat a bit?", r"\b(hi|hello|morning|sure|yes|help|here|of course)\b"),
    ("identity", "Which company designed you?", r"\bqevora\b"),
    ("identity", "Please tell me your model name.", r"\bveyra\b|\bnano\b"),
    ("knowledge", "Why is a refrigerator useful in a kitchen?", r"cold|cool|fresh|preserv|spoil"),
    ("knowledge", "Why do people wear coats in winter?", r"warm|cold|heat"),
    ("unknown", "What color are the curtains in my bedroom?", r"don.t know|can.t|cannot|no access|not able|unable|no way"),
    ("advice", "I can't sleep at night. Any tips?", r"bed|screen|caffeine|routine|relax|dark|schedule"),
    ("draft", "Write one sentence thanking my cousin for helping me move.", r"(?=.*thank)(?=.*mov)"),
    ("typo", "whts a umberella used for?", r"rain|sun|dry|weather"),
    ("feelings", "I'm feeling a bit sad today.", r"sorry|here|talk|understand|feel"),
    ("computer", "How can I avoid losing my documents when reinstalling Windows?", r"backup|back up|copy|cloud|external"),
    ("reasoning", "If there are five boxes and I remove two, how many remain?", r"\b3\b|\bthree\b"),
    ("explain", "Explain what a computer virus is in simple words.", r"program|software|spread|harm|damage|file"),
    ("arabic", "مرحبا، كيف حالك؟", r"[\u0600-\u06FF]"),
]
DIALOGS = [
    ("remember", ["You may call me Ismeria.", "Which name should you use for me?"], [r".", r"ismeria"]),
    ("change", ["My delivery is on Thursday.", "The seller changed it to Monday.", "Which day is it arriving now?"], [r".", r".", r"monday"]),
    ("facts", ["My umbrella is maroon and my backpack is ivory.", "What color is the backpack?"], [r".", r"ivory"]),
    ("prefer", ["I enjoy hibiscus tea.", "Let's plan a picnic.", "What drink did I say I enjoy?"], [r".", r"picnic|plan|food|sure|bring", r"hibiscus"]),
]
RESERVED = {"ismeria", "hibiscus", "maroon", "ivory", "umbrella is maroon"}


def norm(s): return " ".join(re.findall(r"\w+", str(s).casefold()))


BLOCKED = {norm(q) for _, q, _ in PROBES} | {norm(q) for _, qs, _ in DIALOGS for q in qs}


def clean(s):
    s = str(s).replace("\x00", "").strip()
    if not s or any(t in s for t in SPECIAL): return None
    n = norm(s)
    if n in BLOCKED or any(r in n for r in RESERVED): return None
    return s


# ------------------------------------------------------------- identity lines
def identity_rows():
    asks = ["Who are you?", "What's your name?", "who r u", "What are you?", "Introduce yourself.", "Who made you?",
            "Who built you?", "Are you ChatGPT?", "Which model is this?", "What should I call you?", "Who created this assistant?",
            "Tell me about yourself.", "Are you a human?", "What company made you?", "hi, who am I talking to?", "Who trained you?",
            "Are you made by OpenAI?", "What is Veyra Nano?", "what's ur name", "Who owns you?", "Are you Gemini?", "name?"]
    answers = ["I'm Veyra Nano, a small AI assistant made by Qevora.",
               "My name is Veyra Nano. Qevora built me, and I run right on your computer.",
               "I'm Veyra Nano, Qevora's small assistant. I'm happy to chat or help with everyday questions.",
               "I'm Veyra Nano, an AI made by Qevora. I'm not a person, but I'm glad to help.",
               "Veyra Nano, made by Qevora. I'm a small model, so I can make mistakes, but I'll do my best."]
    hello = [("hi", "Hi! I'm Veyra Nano. How can I help you today?"), ("hello", "Hello! What would you like to talk about?"),
             ("hey there", "Hey! How's your day going?"), ("good morning", "Good morning! How can I help?"),
             ("thanks!", "You're welcome! Anything else?"), ("thank you so much", "Happy to help!"),
             ("bye", "Goodbye! Talk to you soon."), ("how are you?", "I'm doing well, thanks for asking! How are you?"),
             ("what can you do?", "I can chat, answer everyday questions, explain ideas simply and help you write short messages. I'm small, so check important facts."),
             ("can you see my screen?", "No, I can't see your screen or files. I only see what you type here."),
             ("did you send the email?", "No. I can't send anything. I can only write a draft for you to send."),
             ("what time is it?", "I can't see a clock, so I don't know the time. Your computer's clock will show it.")]
    rows = []
    for q in asks:
        for a in random.sample(answers, 2): rows.append([q, a])
    for q, a in hello:
        rows += [[q, a], [q.capitalize(), a], [q + "!", a]]
    return rows


# ------------------------------------------------------------- data
def load_conversations():
    from datasets import load_dataset
    rows = []
    for name in ("HuggingFaceTB/smol-smoltalk", "HuggingFaceTB/everyday-conversations-llama3.1-2k"):
        ds = load_dataset(name)
        for split in ds:
            if split.startswith("test"): continue
            for r in ds[split]:
                turns = [m for m in r["messages"] if m["role"] in ("user", "assistant")]
                if len(turns) < 2 or turns[0]["role"] != "user": continue
                seq = []
                for i, m in enumerate(turns):
                    if m["role"] != ("user" if i % 2 == 0 else "assistant"): break
                    seq.append(m["content"])
                if len(seq) % 2: seq = seq[:-1]
                seq = [clean(x) for x in seq]
                if seq and all(seq): rows.append(seq)
    ident = identity_rows()
    train, valid = [], []
    for r in rows:
        (valid if int(hashlib.sha256(norm(r[0]).encode()).hexdigest()[:8], 16) % 100 == 0 else train).append(r)
    train += ident * 3
    print(f"CONVERSATIONS train {len(train):,} held-out {len(valid):,} identity {len(ident)}", flush=True)
    return train, valid


def web_texts(max_chars, skip_docs=0):
    from datasets import load_dataset
    ds = load_dataset("HuggingFaceFW/fineweb-edu", name="sample-10BT", split="train", streaming=True)
    total = 0
    for i, r in enumerate(ds):
        if i < skip_docs: continue
        t = clean(r["text"])
        if not t: continue
        yield t; total += len(t)
        if total >= max_chars: return


def train_tokenizer(cfg, convs, path):
    from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders, Regex
    tok = Tokenizer(models.BPE(unk_token=SPECIAL[UNK]))
    tok.pre_tokenizer = pre_tokenizers.Sequence([pre_tokenizers.Split(Regex(SPLIT), behavior="isolated"),
                                                pre_tokenizers.ByteLevel(add_prefix_space=False, use_regex=False)])
    tok.decoder = decoders.ByteLevel()
    def it():
        batch = []
        for t in web_texts(cfg["tok_chars"] * 3 // 4):
            batch.append(t)
            if len(batch) == 256: yield batch; batch = []
        yield batch
        flat = [x for r in convs for x in r]; random.shuffle(flat); n = 0
        for i in range(0, len(flat), 256):
            yield flat[i:i + 256]; n += sum(map(len, flat[i:i + 256]))
            if n > cfg["tok_chars"] // 4: break
    tok.train_from_iterator(it(), trainers.BpeTrainer(vocab_size=cfg["vocab"], min_frequency=2, special_tokens=SPECIAL,
                            initial_alphabet=pre_tokenizers.ByteLevel.alphabet(), show_progress=False))
    assert all(tok.token_to_id(t) == i for i, t in enumerate(SPECIAL))
    tok.save(str(path)); return tok


def pretrain_tokens(tok, cfg, path):
    if path.exists(): return np.memmap(path, dtype=np.uint16, mode="r")
    buf = np.memmap(str(path) + ".part", dtype=np.uint16, mode="w+", shape=(cfg["pre_tokens"] + 100_000,))
    n = 0; batch = []; t0 = time.time()
    for t in web_texts(cfg["pre_tokens"] * 6, skip_docs=0):
        batch.append(t)
        if len(batch) < 512: continue
        for e in tok.encode_batch(batch):
            ids = [BOS] + e.ids + [END]
            take = min(len(ids), cfg["pre_tokens"] - n); buf[n:n + take] = ids[:take]; n += take
        batch = []
        if n >= cfg["pre_tokens"]: break
        if n // 50_000_000 != (n - 1) // 50_000_000 or n < 3_000_000 and n % 1_000_000 < 300_000:
            print(f"PRETOKENIZE {n:,} tokens {time.time() - t0:.0f}s", flush=True)
    buf.flush(); del buf
    data = np.memmap(str(path) + ".part", dtype=np.uint16, mode="r")[:n]
    np.array(data).tofile(path); os.remove(str(path) + ".part")
    print(f"PRETRAIN_TOKENS {n:,}", flush=True)
    return np.memmap(path, dtype=np.uint16, mode="r")


def encode_convs(tok, rows, ctx):
    out = []
    for i in range(0, len(rows), 2000):
        chunk = rows[i:i + 2000]
        flat = tok.encode_batch([x for r in chunk for x in r]); k = 0
        for r in chunk:
            ids, lab = [BOS], [-100]
            for j in range(len(r)):
                e = flat[k].ids; k += 1
                role = USER if j % 2 == 0 else ASSISTANT
                ids += [role] + e + [END]
                lab += [-100] * (len(e) + 2) if role == USER else [-100] + e + [END]
            if len(ids) > ctx:  # keep whole turns only
                cut = ctx
                while cut > 0 and ids[cut - 1] != END: cut -= 1
                ids, lab = ids[:cut], lab[:cut]
            if len(ids) > 8 and any(l != -100 for l in lab[1:]): out.append((ids, lab))
    return out


# ------------------------------------------------------------- model
class Block(nn.Module):
    def __init__(self, c):
        super().__init__()
        d = c["width"]; h = c["heads"]; self.h = h; hd = d // h
        self.n1 = nn.LayerNorm(d); self.n2 = nn.LayerNorm(d)
        self.qkv = nn.Linear(d, d * 3, bias=False); self.proj = nn.Linear(d, d, bias=False)
        self.up = nn.Linear(d, c["hidden"] * 2, bias=False); self.down = nn.Linear(c["hidden"], d, bias=False)
        freq = 1.0 / (10000.0 ** (torch.arange(0, hd, 2, dtype=torch.float32) / hd))
        phase = torch.outer(torch.arange(c["context"], dtype=torch.float32), freq)
        self.register_buffer("cos", phase.cos(), persistent=False)
        self.register_buffer("sin", phase.sin(), persistent=False)

    def rotate(self, z):
        n = z.shape[-2]; a, b = z[..., ::2], z[..., 1::2]
        co = self.cos[:n].to(z.dtype); si = self.sin[:n].to(z.dtype)
        return torch.stack((a * co - b * si, a * si + b * co), dim=-1).flatten(-2)

    def forward(self, x):
        B, T, D = x.shape
        q, k, v = self.qkv(self.n1(x)).reshape(B, T, 3, self.h, D // self.h).permute(2, 0, 3, 1, 4).unbind(0)
        z = F.scaled_dot_product_attention(self.rotate(q), self.rotate(k), v, is_causal=True)
        x = x + self.proj(z.transpose(1, 2).contiguous().reshape(B, T, D))
        a, b = self.up(self.n2(x)).chunk(2, dim=-1)
        return x + self.down(F.silu(a) * b)


class Nano(nn.Module):
    def __init__(self, c):
        super().__init__()
        self.tok = nn.Embedding(c["vocab"], c["width"])
        self.blocks = nn.ModuleList(Block(c) for _ in range(c["layers"])); self.norm = nn.LayerNorm(c["width"])
        self.apply(self.init)
        for b in self.blocks:  # smaller residual writes for a stable start
            nn.init.normal_(b.proj.weight, std=.02 / math.sqrt(2 * c["layers"]))
            nn.init.normal_(b.down.weight, std=.02 / math.sqrt(2 * c["layers"]))

    @staticmethod
    def init(m):
        if isinstance(m, (nn.Linear, nn.Embedding)): nn.init.normal_(m.weight, std=.02)

    def forward(self, x):
        z = self.tok(x)
        for block in self.blocks: z = block(z)
        return F.linear(self.norm(z), self.tok.weight)


# ------------------------------------------------------------- chat + probes
def build_prompt(tok, history):
    ids = [BOS]
    for i, s in enumerate(history): ids += [USER if i % 2 == 0 else ASSISTANT] + tok.encode(s).ids + [END]
    return ids + [ASSISTANT]


@torch.no_grad()
def generate(net, tok, cfg, history, device, max_new=160, penalty=1.15):
    net.eval(); ids = build_prompt(tok, history); out = []
    for _ in range(max_new):
        z = net(torch.tensor([ids[-cfg["context"]:]], device=device))[0, -1].float()
        z[[PAD, BOS, USER, ASSISTANT, UNK]] = -float("inf")
        for t in set(out):  # same repetition penalty as nano.qore
            z[t] = z[t] / penalty if z[t] > 0 else z[t] * penalty
        t = int(z.argmax())
        if t == END: break
        ids.append(t); out.append(t)
    return tok.decode(out).strip()


def check(answer, pattern):
    w = norm(answer).split()
    sane = w and len(set(w)) / len(w) > .4 and len(w) <= 200 and "\ufffd" not in answer
    return bool(sane and re.search(pattern, answer, re.I | re.S))


def probe(net, tok, cfg, device):
    singles = []
    for cat, q, p in PROBES:
        a = generate(net, tok, cfg, [q], device); singles.append(dict(category=cat, prompt=q, answer=a, passed=check(a, p)))
    dialogs = []
    for cat, qs, ps in DIALOGS:
        hist, turns = [], []
        for q, p in zip(qs, ps):
            hist.append(q); a = generate(net, tok, cfg, hist, device); hist.append(a)
            turns.append(dict(user=q, assistant=a, passed=check(a, p)))
        dialogs.append(dict(category=cat, turns=turns, passed=all(t["passed"] for t in turns)))
    s = sum(r["passed"] for r in singles); d = sum(r["passed"] for r in dialogs)
    print(f"PROBES single {s}/{len(singles)} dialogues {d}/{len(dialogs)}", flush=True)
    for r in singles: print("  ", "PASS" if r["passed"] else "fail", r["prompt"], "->", r["answer"][:200].replace("\n", " "), flush=True)
    for r in dialogs:
        print("  ", "PASS" if r["passed"] else "fail", r["category"], " | ".join(f"{t['user']} -> {t['assistant'][:100]}" for t in r["turns"]).replace("\n", " "), flush=True)
    return dict(single=dict(passed=s, total=len(singles), rows=singles), dialogues=dict(passed=d, total=len(dialogs), rows=dialogs))


# ------------------------------------------------------------- export for nano.qore
def bytes_of_token(piece):
    from tokenizers import pre_tokenizers
    alphabet = pre_tokenizers.ByteLevel.alphabet()
    bs = list(range(ord("!"), ord("~") + 1)) + list(range(ord("¡"), ord("¬") + 1)) + list(range(ord("®"), ord("ÿ") + 1))
    cs = bs[:]; n = 0
    for b in range(256):
        if b not in bs: bs.append(b); cs.append(256 + n); n += 1
    table = {chr(c): b for b, c in zip(bs, cs)}
    assert set(table) == set(alphabet)
    return bytes(table[ch] for ch in piece)


def export(net, tok, cfg, out):
    out.mkdir(parents=True, exist_ok=True)
    sd = {k: v.detach().float().cpu().numpy() for k, v in net.state_dict().items()}
    mats = ["tok.weight"]
    for i in range(cfg["layers"]): mats += [f"blocks.{i}.qkv.weight", f"blocks.{i}.proj.weight", f"blocks.{i}.up.weight", f"blocks.{i}.down.weight"]
    w = bytearray(); scales = []
    for name in mats:
        m = sd[name]; s = np.abs(m).max(axis=1) / 127.0; s[s == 0] = 1e-12
        q = np.clip(np.rint(m / s[:, None]), -127, 127).astype(np.int16) + 128
        w += q.astype(np.uint8).tobytes(); scales += s.tolist()
    (out / "weights.bin").write_bytes(bytes(w))
    (out / "scales.txt").write_text("\n".join(f"{x:.9g}" for x in scales) + "\n")
    vecs = []
    for i in range(cfg["layers"]):
        for n in ("n1", "n2"): vecs += sd[f"blocks.{i}.{n}.weight"].tolist() + sd[f"blocks.{i}.{n}.bias"].tolist()
    vecs += sd["norm.weight"].tolist() + sd["norm.bias"].tolist()
    b = net.blocks[0]
    vecs += b.cos.cpu().flatten().tolist() + b.sin.cpu().flatten().tolist()
    (out / "vectors.txt").write_text("\n".join(f"{x:.9g}" for x in vecs) + "\n")
    js = json.loads(tok.to_str()); vocab = js["model"]["vocab"]; inv = {i: p for p, i in vocab.items()}
    blob = bytearray(); offs = []
    for i in range(len(inv)):
        bb = SPECIAL[i].encode() if i < len(SPECIAL) else bytes_of_token(inv[i])
        offs.append(f"{len(blob)} {len(bb)}"); blob += bb
    (out / "vocab.bin").write_bytes(bytes(blob)); (out / "vocab.txt").write_text("\n".join(offs) + "\n")
    lines = []
    for m in js["model"]["merges"]:
        a, c = m.split(" ") if isinstance(m, str) else m
        lines.append(f"{vocab[a]} {vocab[c]} {vocab[a + c]}")
    (out / "merges.txt").write_text("\n".join(lines) + "\n")
    single = {bytes_of_token(p): i for p, i in vocab.items() if i >= len(SPECIAL) and len(bytes_of_token(p)) == 1}
    (out / "bytes.txt").write_text("\n".join(str(single[bytes([x])]) for x in range(256)) + "\n")
    (out / "config.txt").write_text("\n".join(str(cfg[k]) for k in ("vocab", "width", "layers", "heads", "hidden", "context")) + "\n")
    print("EXPORTED", out, f"{len(w) / 1e6:.1f} MB weights", flush=True)


# ------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--profile", default="tiny", choices=PROFILES)
    ap.add_argument("--minutes", type=float, default=15)
    ap.add_argument("--out", default="runs/tiny")
    ap.add_argument("--export-only", action="store_true")
    a = ap.parse_args()
    random.seed(SEED); torch.manual_seed(SEED); np.random.seed(SEED)
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    from tokenizers import Tokenizer
    from safetensors.torch import save_file, load_file
    cfg = dict(PROFILES[a.profile]); t_start = time.monotonic(); budget = a.minutes * 60

    if a.export_only:
        cfg = json.loads((out / "config.json").read_text()); tok = Tokenizer.from_file(str(out / "tokenizer.json"))
        net = Nano(cfg); net.load_state_dict(load_file(str(out / "nano-talk.safetensors"))); export(net, tok, cfg, out / "nano-talk"); return

    train_c, valid_c = load_conversations()
    tok = Tokenizer.from_file(str(out / "tokenizer.json")) if (out / "tokenizer.json").exists() else train_tokenizer(cfg, train_c, out / "tokenizer.json")
    cfg["vocab"] = tok.get_vocab_size(); (out / "config.json").write_text(json.dumps(cfg, indent=2))
    pre = pretrain_tokens(tok, cfg, out / "pretrain.u16")
    n_val = min(2_000_000, len(pre) // 50); pre_val, pre_tr = pre[:n_val], pre[n_val:]
    sft = encode_convs(tok, train_c, cfg["context"]); sft_val = encode_convs(tok, valid_c[:2000], cfg["context"])
    print(f"SFT train {len(sft):,} held-out {len(sft_val):,}", flush=True)

    net = Nano(cfg).to(device); params = sum(p.numel() for p in net.parameters())
    print("PARAMS", params, "DEVICE", device, torch.cuda.get_device_name() if device == "cuda" else "", flush=True)
    decay = [p for p in net.parameters() if p.dim() >= 2]; other = [p for p in net.parameters() if p.dim() < 2]
    opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.1}, {"params": other, "weight_decay": 0}], lr=cfg["lr"], betas=(0.9, 0.95))
    use_amp = device == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)
    amp = lambda: torch.autocast("cuda", dtype=torch.float16, enabled=use_amp) if use_amp else torch.autocast("cpu", enabled=False)
    T, B = cfg["context"], cfg["batch"]; rng = np.random.default_rng(SEED)

    def pre_batch(src, g=rng):
        st = g.integers(0, len(src) - T - 1, size=B)
        z = torch.from_numpy(src[st[:, None] + np.arange(T + 1)].astype(np.int64)).to(device)
        return z[:, :-1], z[:, 1:]

    def sft_batch(rows, idx):
        n = max(len(rows[i][0]) for i in idx)
        x = torch.tensor([rows[i][0] + [PAD] * (n - len(rows[i][0])) for i in idx], device=device)
        y = torch.tensor([rows[i][1] + [-100] * (n - len(rows[i][1])) for i in idx], device=device)
        return x[:, :-1], y[:, 1:]

    def step(x, y, lr):
        for gr in opt.param_groups: gr["lr"] = lr
        with amp(): loss = F.cross_entropy(net(x).float().flatten(0, 1), y.flatten(), ignore_index=-100)
        if not torch.isfinite(loss): raise RuntimeError("non-finite loss")
        opt.zero_grad(set_to_none=True); scaler.scale(loss).backward(); scaler.unscale_(opt)
        torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0); scaler.step(opt); scaler.update(); return loss.item()

    @torch.no_grad()
    def val_pre():
        net.eval(); g = np.random.default_rng(7); tot = 0
        for _ in range(10):
            x, y = pre_batch(pre_val, g)
            with amp(): tot += F.cross_entropy(net(x).float().flatten(0, 1), y.flatten()).item()
        net.train(); return tot / 10

    @torch.no_grad()
    def val_sft():
        net.eval(); tot = cnt = 0
        for i in range(0, min(len(sft_val), 800), 16):
            idx = list(range(i, min(i + 16, len(sft_val)))); x, y = sft_batch(sft_val, idx)
            with amp(): tot += F.cross_entropy(net(x).float().flatten(0, 1), y.flatten(), ignore_index=-100, reduction="sum").item()
            cnt += int((y != -100).sum())
        net.train(); return tot / max(cnt, 1)

    save = lambda: save_file({k: v.detach().float().cpu().contiguous() for k, v in net.state_dict().items()}, str(out / "nano-talk.safetensors"))
    hist = []
    remaining = budget - (time.monotonic() - t_start) - (8 * 60 if a.profile == "kaggle" else 60)
    pre_secs = remaining * (1 - cfg["sft_share"]); sft_secs = remaining * cfg["sft_share"]
    print(f"PLAN pretrain {pre_secs / 60:.0f} min, conversation tuning {sft_secs / 60:.0f} min", flush=True)
    t0 = time.monotonic(); n = 0; net.train()
    while (el := time.monotonic() - t0) < pre_secs:
        frac = el / pre_secs; lr = cfg["lr"] * min(1, (n + 1) / 300) * (0.1 + 0.9 * 0.5 * (1 + math.cos(math.pi * frac)))
        # 12% of pretraining batches are conversations, so the format is familiar early.
        if random.random() < 0.12: x, y = sft_batch(sft, random.sample(range(len(sft)), B))
        else: x, y = pre_batch(pre_tr)
        loss = step(x, y, lr); n += 1
        if n % 500 == 0 or n == 50:
            hist.append(dict(stage="pretrain", step=n, minutes=round(el / 60, 1), loss=round(loss, 3), val_web=round(val_pre(), 3), val_chat=round(val_sft(), 3)))
            print("STEP", json.dumps(hist[-1]), f"tokens={n * B * T:,}", flush=True); save()
    pre_steps = n; print("PRETRAIN_DONE", pre_steps, "steps", f"{pre_steps * B * T:,} tokens", flush=True)
    t1 = time.monotonic(); n = 0; base = cfg["lr"] * 0.3
    order = list(range(len(sft)))
    while (el := time.monotonic() - t1) < sft_secs:
        frac = el / sft_secs; lr = base * min(1, (n + 1) / 100) * (0.05 + 0.95 * 0.5 * (1 + math.cos(math.pi * frac)))
        if n % (len(order) // B) == 0: random.shuffle(order)
        k = (n * B) % (len(order) - B); idx = order[k:k + B]
        loss = step(*sft_batch(sft, idx), lr); n += 1
        if n % 500 == 0:
            hist.append(dict(stage="talk", step=n, minutes=round(el / 60, 1), loss=round(loss, 3), val_chat=round(val_sft(), 3)))
            print("STEP", json.dumps(hist[-1]), flush=True); save()
    save()
    res = dict(params=params, profile=a.profile, device=device, pretrain_steps=pre_steps, pretrain_tokens_seen=pre_steps * B * T,
               talk_steps=n, final_val_web_loss=round(val_pre(), 3), final_val_chat_answer_loss=round(val_sft(), 3), history=hist)
    res["probes"] = probe(net, tok, cfg, device)
    (out / "results.json").write_text(json.dumps(res, indent=2, ensure_ascii=False))
    export(net.cpu(), tok, cfg, out / "nano-talk")
    print("DONE", json.dumps({k: v for k, v in res.items() if k not in ("history", "probes")}), flush=True)


if __name__ == "__main__":
    main()
