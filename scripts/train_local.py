"""Reproducible large-corpus training driver (local files, real Burn updates).

Use an independent approved corpus, instruction conversations and private task
benchmark. This command does not download data, substitute API models, or
pretend that passing a small smoke test implies a capable assistant.
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
try:
    from .evaluate_behavior import evaluate
    from .learn_teacher import prompt_key, prompts, evaluate as eval_instructions
except ImportError:
    from evaluate_behavior import evaluate
    from learn_teacher import prompt_key, prompts, evaluate as eval_instructions

def sha(path):
    with path.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()

def licensed_files(corpus,manifest):
    # Explicit provenance per source file. A label is not legal proof; the user
    # is responsible for verifying that the source permits the intended use.
    raw=json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(raw,list) or not raw:raise ValueError("Non-empty corpus license manifest required")
    actual={p.relative_to(corpus).as_posix() for p in corpus.rglob("*") if p.is_file() and p.suffix.lower() in {".txt",".jsonl"}}
    seen={}
    for row in raw:
        name=row["path"]
        if name not in actual or name in seen:raise ValueError(f"Invalid/duplicate corpus path {name}")
        if not all(isinstance(row.get(k),str) and row[k].strip() for k in ("license","source")) or row.get("training_permitted") is not True:
            raise ValueError(f"Unapproved source {name}")
        seen[name]={"license":row["license"],"source":row["source"],"sha256":sha(corpus/name)}
    if set(seen)!=actual:raise ValueError("All corpus sources need provenance entries")
    return seen

def run(args):
    exe,home,corpus,manifest,conversations,benchmark=[p.resolve() for p in (args.exe,args.home,args.corpus,args.license_manifest,args.conversations,args.benchmark)]
    if home.exists():raise FileExistsError("Select a fresh VEYRA_HOME; this driver never overwrites existing models")
    if home in corpus.parents or corpus in home.parents or home==corpus:raise ValueError("Corpus and output must be separate")
    if args.epochs<1 or args.sft_epochs<1 or args.sequence<2 or args.merges<0 or not 1<=args.batch_size<=32:raise ValueError("Invalid training dimensions")
    sources=licensed_files(corpus,manifest)
    scripts=Path(__file__).resolve().parent
    home.mkdir(parents=True)
    prepared=home/"datasets"/"prepared"
    subprocess.run([sys.executable,str(scripts/"prepare_pretraining.py"),str(corpus),str(prepared)],check=True)
    pairs=home/"datasets"/"conversations"
    subprocess.run([sys.executable,str(scripts/"prepare_conversations.py"),str(conversations),str(pairs)],check=True)
    train,val=pairs/"instructions.train.tsv",pairs/"instructions.validation.tsv"
    if prompts(train)&prompts(val):raise ValueError("Instruction train/validation overlap")
    questions={prompt_key(q) for line in benchmark.read_text(encoding="utf-8").splitlines()
               if line.strip() for q in json.loads(line)["turns"]}
    for line in conversations.read_text(encoding="utf-8").splitlines():
        if not line.strip():continue
        for message in json.loads(line)["messages"]:
            if message["role"]=="user" and prompt_key(message["content"]) in questions:
                raise ValueError("Behavior benchmark overlaps instruction data")
    env=dict(os.environ,VEYRA_HOME=str(home),VEYRA_BACKEND=args.backend,VEYRA_PROFILE=args.profile,VEYRA_BATCH_SIZE=str(args.batch_size))
    env.pop("VEYRA_RESUME_WEIGHTS",None)
    env.pop("VEYRA_RESUME_INSTRUCTIONS",None)
    for key in ("VEYRA_WIDTH","VEYRA_FF","VEYRA_HEADS","VEYRA_LAYERS","VEYRA_CONTEXT","VEYRA_DROPOUT"):
        env.pop(key,None)
    if args.context:env["VEYRA_CONTEXT"]=str(args.context)
    env["VEYRA_TOKENIZER_SAMPLE_BYTES"]=str(args.tokenizer_bytes)
    def cli(*values):
        subprocess.run([str(exe),*map(str,values)],env=env,check=True)
    # Keep tokenizer fitting strictly on pretraining train data.
    cli("tokenizer-train",prepared/"train.txt",args.merges)
    cli("train-transformer",prepared/"train.txt",args.epochs,args.sequence,prepared/"validation.txt")
    # Evaluate the same held-out instruction data on base and tuned weights.
    old_backend=os.environ.get("VEYRA_BACKEND")
    os.environ["VEYRA_BACKEND"]=args.backend
    try:
        before=eval_instructions(exe,home,val,"base")
        cli("train-instructions",train,args.sft_epochs,args.sft_lr)
        after=eval_instructions(exe,home,val,"tuned")
        behavior=evaluate(exe,home,benchmark,backend=args.backend)
    finally:
        if old_backend is None:os.environ.pop("VEYRA_BACKEND",None)
        else:os.environ["VEYRA_BACKEND"]=old_backend
    report={"sources":sources,"corpus_split":json.loads((prepared/"manifest.json").read_text(encoding="utf-8")),
            "conversation_sha256":sha(conversations),"benchmark_sha256":sha(benchmark),
            "base_instruction_nll":before,"tuned_instruction_nll":after,"behavior":behavior,
            "profile":args.profile,"backend":args.backend,"batch_size":args.batch_size,
            "weights_sha256":sha(home/"models/instructions.latest.bpk"),
            "note":"Exact-match evaluation is limited; no claim of release readiness."}
    (home/"training-report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps({k:v for k,v in behavior.items() if k!="results"}))
    if after["response_nll"]>=before["response_nll"] or behavior["accuracy"]<args.min_accuracy:
        raise SystemExit("Training ran, but evaluation target not met; keep experimental weights separate. See training-report.json.")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("exe","home","corpus","license_manifest","conversations","benchmark"):p.add_argument(name,type=Path)
    p.add_argument("--profile",choices=["smoke","compact","nano"],default="compact")
    p.add_argument("--backend",default="cpu")
    p.add_argument("--epochs",type=int,default=1)
    p.add_argument("--sft-epochs",type=int,default=1)
    p.add_argument("--sft-lr",type=float,default=0.0001)
    p.add_argument("--sequence",type=int,default=128)
    p.add_argument("--batch-size",type=int,default=1,help="Microbatch sequences per AdamW update (1–32; increase only if RAM/VRAM permits)")
    p.add_argument("--context",type=int)
    p.add_argument("--merges",type=int,default=2000)
    p.add_argument("--tokenizer-bytes",type=int,default=1048576)
    p.add_argument("--min-accuracy",type=float,default=0.75)
    a=p.parse_args()
    if not 0<=a.min_accuracy<=1:p.error("min accuracy must be 0..1")
    run(a)
if __name__=="__main__":main()
