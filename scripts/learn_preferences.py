"""Train preference pairs in a snapshot and retain only non-regressing candidates."""
import argparse
import json
import math
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
try:
    from .learn_teacher import CHECKPOINTS, digest, prompt_key, prompts, evaluate
except ImportError:
    from learn_teacher import CHECKPOINTS, digest, prompt_key, prompts, evaluate

def preference_prompts(path):
    seen=set()
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip(): continue
        row=json.loads(line)
        if row.get("approved") is not True: continue
        prompt,chosen,rejected,source=(row[k] for k in ("prompt","chosen","rejected","source"))
        if not all(isinstance(v,str) and v.strip() for v in (prompt,chosen,rejected,source)) or chosen.strip()==rejected.strip():
            raise ValueError("Invalid preference row")
        seen.add(prompt_key(prompt))
    if not seen: raise ValueError("No approved preference rows")
    return seen

def preference_eval(exe,home,path,mode):
    env=dict(os.environ,VEYRA_HOME=str(home))
    out=subprocess.run([str(exe),"eval-preferences",str(path),mode],env=env,
                       capture_output=True,text=True,encoding="utf-8",check=True)
    value=json.loads(out.stdout.strip().splitlines()[-1])
    if value["pairs"]<=0 or not math.isfinite(value["mean_margin"]) or not 0<=value["accuracy"]<=1:
        raise ValueError("Invalid preference metric")
    return value

def gate(before,after,regression):
    return (after["preference"]["mean_margin"]>before["preference"]["mean_margin"]
            and after["preference"]["accuracy"]>=before["preference"]["accuracy"]
            and after["retention"]["response_nll"]<=before["retention"]["response_nll"]+regression)

def learn(exe,home,train,heldout,retention,candidate,epochs=1,lr=0.00005,beta=0.1,max_regression=0.02):
    exe,home,candidate=exe.resolve(),home.resolve(),candidate.resolve()
    if (candidate.exists() or candidate==home or candidate in home.parents or home in candidate.parents
        or epochs<1 or not math.isfinite(lr) or lr<=0 or not math.isfinite(beta) or beta<=0
        or not math.isfinite(max_regression) or max_regression<0):
        raise ValueError("Invalid training settings or candidate path; select a new directory outside live home")
    if not all((home/p).is_file() for p in CHECKPOINTS[:3]):
        raise FileNotFoundError("Base weights and tokenizer required")
    if any((home/p).is_file() for p in CHECKPOINTS[3:]) and not all((home/p).is_file() for p in CHECKPOINTS[3:]):
        raise ValueError("Incomplete tuned checkpoint")
    initial={p:digest(home/p) for p in CHECKPOINTS if (home/p).is_file()}
    mode="tuned" if CHECKPOINTS[3] in initial else "base"
    candidate.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".veyra-preference-",dir=candidate.parent) as tmp:
        work=Path(tmp)/"candidate"
        work.mkdir()
        for rel,sha in initial.items():
            target=work/rel
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(home/rel,target)
            if digest(target)!=sha: raise RuntimeError("Live weights changed during snapshot")
        data=work/"datasets"
        data.mkdir()
        files=[data/"preference.train.jsonl",data/"preference.heldout.jsonl",data/"retention.tsv"]
        for src,dest in zip((train,heldout,retention),files): shutil.copyfile(src,dest)
        a,b,c=preference_prompts(files[0]),preference_prompts(files[1]),prompts(files[2])
        if (a&b) or (a&c) or (b&c): raise ValueError("Preference/retention split leakage")
        def metrics(which):
            return {"preference":preference_eval(exe,work,files[1],which),
                    "retention":evaluate(exe,work,files[2],which)}
        before=metrics(mode)
        env=dict(os.environ,VEYRA_HOME=str(work),VEYRA_PREFERENCE_CANDIDATE="1")
        subprocess.run([str(exe),"train-preferences",str(files[0]),str(epochs),str(lr),str(beta)],env=env,check=True)
        after=metrics("tuned")
        new=digest(work/CHECKPOINTS[3])
        if new==initial[CHECKPOINTS[3] if mode=="tuned" else CHECKPOINTS[1]]:
            raise RuntimeError("No checkpoint change")
        if {p:digest(home/p) for p in CHECKPOINTS if (home/p).is_file()}!=initial:
            raise RuntimeError("Live model changed; rerun from new baseline")
        accepted=gate(before,after,max_regression)
        report={"accepted":accepted,"before":before,"after":after,
                "baseline_hashes":initial,"candidate_sha256":new,
                "max_retention_regression":max_regression,
                "split_hashes":{p.name:digest(p) for p in files},
                "method":"reference-free pairwise preference loss with supervised anchor; not DPO"}
        if not accepted:
            report_path=candidate.with_name(candidate.name+".rejected.json")
            with report_path.open("x",encoding="utf-8") as f: json.dump(report,f,indent=2)
            raise RuntimeError(f"Preference candidate rejected; live weights unchanged. Report: {report_path}")
        (work/"preference-evaluation.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
        if candidate.exists(): raise FileExistsError(candidate)
        work.rename(candidate)
    return report

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("exe","home","train","heldout","retention","candidate"): p.add_argument(name,type=Path)
    p.add_argument("--epochs",type=int,default=1)
    p.add_argument("--lr",type=float,default=0.00005)
    p.add_argument("--beta",type=float,default=0.1)
    p.add_argument("--max-retention-regression",type=float,default=0.02)
    a=p.parse_args()
    print(json.dumps(learn(a.exe,a.home,a.train,a.heldout,a.retention,a.candidate,a.epochs,a.lr,a.beta,a.max_retention_regression),indent=2))
    print("Trial candidate by setting VEYRA_HOME; roll back by restoring original path.")
if __name__=="__main__": main()
