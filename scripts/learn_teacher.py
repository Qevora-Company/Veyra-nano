"""Train a candidate from approved teacher exports without replacing live weights."""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

def main():
    p=argparse.ArgumentParser()
    p.add_argument("exe",type=Path)
    p.add_argument("home",type=Path)
    p.add_argument("teacher_export",type=Path)
    p.add_argument("candidate",type=Path)
    p.add_argument("--epochs",type=int,default=1)
    args=p.parse_args()
    home=args.home.resolve()
    candidate=args.candidate.resolve()
    if args.epochs<1 or candidate.exists() or home in candidate.parents or candidate in home.parents:
        p.error("positive epochs and a new candidate directory outside live home required")
    exe=args.exe.resolve()
    scripts=Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(prefix="veyra-teacher-",dir=candidate.parent) as temp:
        work=Path(temp)
        for rel in ("tokenizers/bpe.bin","models/nano.latest.bpk","models/nano-config.txt","models/instructions.latest.bpk","models/instructions-config.txt"):
            source=home/rel
            if source.is_file():
                target=work/rel
                target.parent.mkdir(parents=True,exist_ok=True)
                shutil.copy2(source,target)
        data=work/"datasets"
        data.mkdir()
        subprocess.run([sys.executable,str(scripts/"import_teacher_examples.py"),str(args.teacher_export.resolve()),str(data/"teacher.jsonl")],check=True)
        subprocess.run([sys.executable,str(scripts/"prepare_conversations.py"),str(data/"teacher.jsonl"),str(data)],check=True)
        env=os.environ.copy()
        env["VEYRA_HOME"]=str(work)
        env.pop("VEYRA_RESUME_INSTRUCTIONS",None)
        if (work/"models/instructions.latest.bpk").is_file():
            env["VEYRA_RESUME_INSTRUCTIONS"]="1"
        subprocess.run([str(exe),"train-instructions",str(data/"instructions.train.tsv"),str(args.epochs),"0.00005"],env=env,check=True)
        for rel in ("models/instructions.latest.bpk","models/instructions-config.txt"):
            if not (work/rel).is_file():
                raise RuntimeError("training did not produce expected checkpoint")
        shutil.copytree(work,candidate)
    print("Candidate saved; live weights unchanged. Evaluate held-out examples before promotion.")

if __name__=="__main__":
    main()
