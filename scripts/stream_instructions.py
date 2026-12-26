"""Optional, permission-gated Smol-SmolTalk streaming SFT on a copy of base weights."""
import argparse
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
try:
    from .prepare_conversations import examples
except ImportError:
    from prepare_conversations import examples

REPO="HuggingFaceTB/smol-smoltalk"
RELS=("models/nano.latest.bpk","models/nano-config.txt","tokenizers/bpe.bin")

def collect(rows, path, count, context, used, max_scan):
    """Conservative byte budget guarantees tokenized pair fits native context."""
    written=0
    with path.open("w", encoding="utf-8") as f:
        for scanned,row in enumerate(rows,1):
            if scanned>max_scan:
                break
            try:
                ms=row["messages"]
                key=" ".join(next(m["content"] for m in ms if m["role"]=="user").casefold().split())
                pairs=list(examples(ms))
            except (ValueError, KeyError, TypeError, AttributeError, StopIteration):
                continue
            if not key or key in used:
                continue
            fitting=[r for r in pairs if len(r.replace("\\n","\n").encode("utf-8"))+64<=context]
            if not fitting:
                continue
            used.add(key)
            for r in fitting:
                f.write(r+"\n")
                written+=1
                if written>=count:
                    return written
    return written

def run(args):
    if not args.approve_source:
        raise ValueError("Review dataset and underlying source permissions before --approve-source")
    if not (1<=args.train_examples<=100000 and 1<=args.validation_examples<=5000 and
            1<=args.epochs<=10 and math.isfinite(args.lr) and args.lr>0):
        raise ValueError("Invalid instruction training settings")
    base=args.base.resolve()
    output=args.output.resolve()
    if output.exists() or base==output or base in output.parents or output in base.parents:
        raise ValueError("Use a fresh candidate folder separate from the base")
    if not all((base/r).is_file() for r in RELS):
        raise ValueError("A trained base checkpoint is required")
    ctx=int((base/RELS[1]).read_text().split()[5])
    from datasets import load_dataset
    from huggingface_hub import HfApi
    info=HfApi().dataset_info(REPO)
    if not info.sha or info.private or info.gated:
        raise ValueError("Dataset is not public/ungated")
    output.mkdir(parents=True)
    for r in RELS:
        target=output/r
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(base/r,target)
    used=set()
    validation=output/"validation.tsv"
    train=output/"train.tsv"
    heldout=collect(load_dataset(REPO,"default",split="test",revision=info.sha,streaming=True),
                    validation,args.validation_examples,ctx,used,100*args.validation_examples)
    n=collect(load_dataset(REPO,"default",split="train",revision=info.sha,streaming=True),
              train,args.train_examples,ctx,used,100*args.train_examples)
    if n<args.train_examples or heldout<args.validation_examples:
        raise RuntimeError(f"Insufficient fitting examples: {n}, {heldout}; base untouched")
    env=dict(os.environ,VEYRA_HOME=str(output),VEYRA_BACKEND=args.backend)
    env.pop("VEYRA_RESUME_INSTRUCTIONS",None)
    def evaluate(mode):
        p=subprocess.run([str(args.exe),"eval-instructions",str(validation),mode],
                         env=env,check=True,text=True,encoding="utf-8",capture_output=True)
        result=json.loads(p.stdout.strip().splitlines()[-1])
        if not math.isfinite(result["response_nll"]) or result["response_tokens"]<=0:
            raise RuntimeError("Invalid held-out loss")
        return result
    before=evaluate("base")
    subprocess.run([str(args.exe),"train-instructions",str(train),str(args.epochs),str(args.lr)],env=env,check=True)
    after=evaluate("tuned")
    report=dict(repo=REPO,revision=info.sha,license="Apache-2.0 (review underlying sources)",
                train_examples=n,validation_examples=heldout,base=before,tuned=after,
                accepted=after["response_nll"]<before["response_nll"],
                note="Held-out loss only; independent behavior evaluation required.")
    (output/"instruction-report.json").write_text(json.dumps(report,indent=2))
    if not report["accepted"]:
        # Not a release: don't allow a rejected tuned checkpoint to be selected.
        for r in ("models/instructions.latest.bpk","models/instructions-config.txt"):
            (output/r).unlink(missing_ok=True)
        raise RuntimeError("Candidate rejected; base remains intact")
    print(json.dumps(report,indent=2))

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("exe",type=lambda p:Path(p).resolve())
    p.add_argument("base",type=Path)
    p.add_argument("output",type=Path)
    p.add_argument("--approve-source",action="store_true")
    p.add_argument("--backend",default="cuda")
    p.add_argument("--train-examples",type=int,default=1000)
    p.add_argument("--validation-examples",type=int,default=100)
    p.add_argument("--epochs",type=int,default=1)
    p.add_argument("--lr",type=float,default=0.00005)
    run(p.parse_args())

if __name__=="__main__":main()
