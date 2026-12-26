"""Train and evaluate an isolated teacher candidate; never overwrite live weights."""
import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

CHECKPOINTS = (
    "tokenizers/bpe.bin", "models/nano.latest.bpk", "models/nano-config.txt",
    "models/instructions.latest.bpk", "models/instructions-config.txt",
)

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def prompt_key(prompt):
    return " ".join(prompt.replace(r"\n", "\n").casefold().split())

def prompts(path):
    result = set()
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        prompt, sep, response = line.partition("\t")
        if not sep or not prompt.strip() or not response.strip():
            raise ValueError(f"Malformed TSV: {path}:{number}")
        result.add(prompt_key(prompt))
    if not result:
        raise ValueError(f"Empty split: {path}")
    return result

def require_disjoint(left, right):
    overlap = prompts(left) & prompts(right)
    if overlap:
        raise ValueError(f"Evaluation leakage: {len(overlap)} shared normalized prompts: {left.name}, {right.name}")

def call(exe, home, *args, capture=False):
    env = os.environ.copy()
    env["VEYRA_HOME"] = str(home)
    env.pop("VEYRA_RESUME_INSTRUCTIONS", None)
    if args[0] == "train-instructions" and (home/"models/instructions.latest.bpk").is_file():
        env["VEYRA_RESUME_INSTRUCTIONS"] = "1"
    return subprocess.run([str(exe), *map(str, args)], env=env, check=True,
                          text=True, encoding="utf-8", capture_output=capture)

def evaluate(exe, home, split, mode):
    result = call(exe, home, "eval-instructions", split, mode, capture=True)
    metric = json.loads(result.stdout.strip().splitlines()[-1])
    if not math.isfinite(metric["response_nll"]) or metric["response_tokens"] <= 0 or metric["examples"] <= 0:
        raise ValueError("Invalid neural evaluation metrics")
    return metric

def gate(baseline, candidate, max_regression):
    # Require actual improvement on new teacher examples and bound forgetting
    # on the independently maintained retention set. NLL is not a reasoning score.
    return (candidate["teacher"]["response_nll"] < baseline["teacher"]["response_nll"]
            and candidate["retention"]["response_nll"] <= baseline["retention"]["response_nll"] + max_regression)

def learn(exe, home, teacher, candidate, retention, epochs=1, lr=0.00005,
          max_regression=0.02, replay=None, behavior=None):
    home, candidate, exe = home.resolve(), candidate.resolve(), exe.resolve()
    if (epochs < 1 or not math.isfinite(lr) or lr <= 0
        or not math.isfinite(max_regression) or max_regression < 0
        or candidate.exists() or home == candidate or home in candidate.parents or candidate in home.parents):
        raise ValueError("Positive training settings and a new candidate outside live home required")
    candidate.parent.mkdir(parents=True, exist_ok=True)
    scripts = Path(__file__).resolve().parent
    base_files = CHECKPOINTS[:3]
    if not all((home / path).is_file() for path in base_files):
        raise FileNotFoundError("Train a base model and tokenizer first")
    tuned_files = CHECKPOINTS[3:]
    if any((home/path).is_file() for path in tuned_files) and not all((home/path).is_file() for path in tuned_files):
        raise ValueError("Incomplete tuned checkpoint")
    initial = {rel: digest(home/rel) for rel in CHECKPOINTS if (home/rel).is_file()}
    mode = "tuned" if tuned_files[0] in initial else "base"
    with tempfile.TemporaryDirectory(prefix=".veyra-teacher-", dir=candidate.parent) as temp:
        work = Path(temp)/"candidate"
        work.mkdir()
        for rel, checksum in initial.items():
            target=work/rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(home/rel, target)
            if digest(target) != checksum:
                raise ValueError("Live model changed during snapshot")
        data=work/"datasets"
        data.mkdir()
        subprocess.run([sys.executable,str(scripts/"import_teacher_examples.py"),str(teacher.resolve()),str(data/"teacher.jsonl")],check=True)
        subprocess.run([sys.executable,str(scripts/"prepare_conversations.py"),str(data/"teacher.jsonl"),str(data)],check=True)
        train, val = data/"instructions.train.tsv", data/"instructions.validation.tsv"
        frozen_retention = data/"retention.tsv"
        shutil.copyfile(retention, frozen_retention)
        require_disjoint(train, val)
        require_disjoint(train, frozen_retention)
        require_disjoint(val, frozen_retention)
        training = train
        if replay is not None:
            frozen_replay = data/"replay.tsv"
            shutil.copyfile(replay, frozen_replay)
            require_disjoint(frozen_replay, val)
            require_disjoint(frozen_replay, frozen_retention)
            training = data/"mixed.train.tsv"
            training.write_text(train.read_text(encoding="utf-8").rstrip()+"\n"+frozen_replay.read_text(encoding="utf-8"),encoding="utf-8")
        # Optional independent task-level gate, using the neural model's
        # generated answers rather than teacher-forced likelihood.
        behavior_path=None
        if behavior is not None:
            try:
                from .evaluate_behavior import evaluate as behavioral_eval
            except ImportError:
                from evaluate_behavior import evaluate as behavioral_eval
            behavior_path=data/"behavior.jsonl"
            shutil.copyfile(behavior,behavior_path)
            behavior_prompts={prompt_key(q) for line in behavior_path.read_text(encoding="utf-8").splitlines()
                              if line.strip() for q in json.loads(line)["turns"]}
            if behavior_prompts & (prompts(training) | prompts(val) | prompts(frozen_retention)):
                raise ValueError("Behavior benchmark overlaps another split")
            behavior_before=behavioral_eval(exe,work,behavior_path)
        splits = {"teacher":val, "retention":frozen_retention}
        before = {k:evaluate(exe,work,p,mode) for k,p in splits.items()}
        call(exe,work,"train-instructions",training,epochs,lr)
        checkpoint = work/tuned_files[0]
        if not checkpoint.is_file() or not (work/tuned_files[1]).is_file():
            raise RuntimeError("Training did not produce expected files")
        previous = initial[tuned_files[0] if mode=="tuned" else base_files[1]]
        final = digest(checkpoint)
        if final == previous:
            raise RuntimeError("Training produced an unchanged checkpoint")
        after = {k:evaluate(exe,work,p,"tuned") for k,p in splits.items()}
        kept = gate(before,after,max_regression)
        behavior_report=None
        if behavior_path is not None:
            behavior_after=behavioral_eval(exe,work,behavior_path)
            # Never hide degradation in reasoning, spelling or context behind
            # improvements on unrelated questions.
            categories_before=behavior_before["categories"]
            categories_after=behavior_after["categories"]
            category_gate=(categories_before.keys()==categories_after.keys() and
                all(categories_after[k]["total"]==v["total"] and
                    categories_after[k]["correct"]>=v["correct"]
                    for k,v in categories_before.items()))
            kept=kept and behavior_after["accuracy"]>=behavior_before["accuracy"] and category_gate
            behavior_report={"before":behavior_before,"after":behavior_after,"sha256":digest(behavior_path)}
        if {rel: digest(home/rel) for rel in CHECKPOINTS if (home/rel).is_file()} != initial:
            raise RuntimeError("Live checkpoint changed while candidate trained; rerun from the new baseline")
        report = {"accepted":kept,"baseline":before,"candidate":after,"baseline_mode":mode,
                  "max_retention_nll_regression":max_regression,"epochs":epochs,"lr":lr,
                  "baseline_hashes":initial,"candidate_sha256":final,
                  "evaluation_sha256":{k:digest(v) for k,v in splits.items()},
                  "behavior":behavior_report,
                  "note":"NLL and optional exact-match gate are not comprehensive language-model quality tests."}
        if not kept:
            # Preserve metrics, discard candidate weights; the original remains active.
            rejected = candidate.with_name(candidate.name+".rejected.json")
            with rejected.open("x",encoding="utf-8") as f:
                json.dump(report,f,indent=2)
            raise RuntimeError(f"Candidate rejected; live weights unchanged. Report: {rejected}")
        (work/"teacher-evaluation.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
        if candidate.exists():
            raise FileExistsError(candidate)
        work.rename(candidate)
    return report

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("exe",type=Path)
    p.add_argument("home",type=Path)
    p.add_argument("teacher_export",type=Path)
    p.add_argument("candidate",type=Path)
    p.add_argument("--retention",required=True,type=Path,help="Independent held-out TSV; never used to train")
    p.add_argument("--replay",type=Path,help="Previously approved TRAIN examples to reduce forgetting")
    p.add_argument("--behavior",type=Path,help="Independent JSONL exact-match benchmark; reject drops in accuracy")
    p.add_argument("--epochs",type=int,default=1)
    p.add_argument("--lr",type=float,default=0.00005)
    p.add_argument("--max-retention-regression",type=float,default=0.02)
    args=p.parse_args()
    report=learn(args.exe,args.home,args.teacher_export,args.candidate,args.retention,
                 args.epochs,args.lr,args.max_retention_regression,args.replay,args.behavior)
    print(json.dumps(report,indent=2))
    print("Accepted isolated candidate. Set VEYRA_HOME to candidate to trial it; restore original VEYRA_HOME to roll back.")

if __name__=="__main__":
    main()
