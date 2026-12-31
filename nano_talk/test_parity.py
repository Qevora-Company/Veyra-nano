"""Check that nano.qore gives the same tokens and answers as the PyTorch model.

  python nano_talk/test_parity.py RUN_FOLDER NANO_PROGRAM

RUN_FOLDER holds tokenizer.json, config.json, nano-talk.safetensors and the exported
nano-talk/ folder. NANO_PROGRAM is nano.qore built with `qore build --release`.
"""
import json, subprocess, sys, time
from pathlib import Path

import torch
from safetensors.torch import load_file
from tokenizers import Tokenizer

sys.path.insert(0, str(Path(__file__).parent))
import train_talk as tt

run, prog = Path(sys.argv[1]), sys.argv[2]
tok = Tokenizer.from_file(str(run / "tokenizer.json"))
lines = ["Hello there! How are you today?", "what's 12 + 7?", "مرحبا، كيف حالك؟", "Tabs\tand  double  spaces...",
         "Ünïcödé café — “quotes” and emoji 🙂", "def f(x):\n    return x**2  # code", "I'm feeling a bit sad today.",
         "Can you explain photosynthesis in simple words?", "OK", "   leading spaces", "trailing   "]
want = [" ".join(map(str, tok.encode(l).ids)) for l in lines]
got = subprocess.run([prog, str(run / "nano-talk"), "--ids"], input="\n".join(l.replace("\n", " ") for l in lines) + "\n",
                     capture_output=True, text=True, timeout=120).stdout.strip().split("\n")
want = [" ".join(map(str, tok.encode(l.replace("\n", " ")).ids)) for l in lines]
tok_ok = sum(a == b for a, b in zip(want, got))
print(f"TOKENIZER {tok_ok}/{len(lines)} lines identical")
for l, a, b in zip(lines, want, got):
    if a != b: print("  differs:", repr(l), "\n   python:", a, "\n   qore:  ", b)

cfg = json.loads((run / "config.json").read_text())
net = tt.Nano(cfg); net.load_state_dict(load_file(str(run / "nano-talk.safetensors")))
# Compare against the same int8 weights that Qore loads.
with torch.no_grad():
    for name, p in net.named_parameters():
        if p.dim() == 2:
            s = p.abs().amax(dim=1, keepdim=True) / 127.0; s[s == 0] = 1e-12
            p.copy_(torch.clamp(torch.round(p / s), -127, 127) * s)
prompts = ["Hi! Who are you?", "Why is the sky blue?", "Give me three tips for studying.", "I'm feeling a bit sad today."]
py = [tt.generate(net, tok, cfg, [p], "cpu", max_new=200).replace("\n", "\\n") for p in prompts]
t0 = time.time()
q = subprocess.run([prog, str(run / "nano-talk"), "--script"], input="\n".join(prompts) + "\n", capture_output=True, text=True, timeout=600).stdout.strip().split("\n")
secs = time.time() - t0
same = sum(a.strip() == b.strip() for a, b in zip(py, q))
print(f"ANSWERS {same}/{len(prompts)} identical (greedy), Qore took {secs:.1f}s including loading")
for p, a, b in zip(prompts, py, q):
    print(" ", "same" if a.strip() == b.strip() else "DIFF", p, "\n    python:", a[:300], "\n    qore:  ", b[:300])
sys.exit(0 if tok_ok == len(lines) and same == len(prompts) else 1)
