"""Automatically train from reviewed local website exports; no network access.

A batch is consumed only once, including rejected candidates. Acceptance
requires a changed neural checkpoint, held-out NLL improvement, retention and
independent generated-answer non-regression. Previous checkpoints remain intact.
"""
import argparse
import hashlib
import json
import math
import os
import sys
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
try:
    from .learn_teacher import CHECKPOINTS, digest, learn, prompt_key, prompts
    from .import_teacher_examples import convert
except ImportError:
    from learn_teacher import CHECKPOINTS, digest, learn, prompt_key, prompts
    from import_teacher_examples import convert


def state_dir(home):
    home=home.resolve()
    if home.parent==home:
        raise ValueError("Model home must not be a filesystem root")
    return home.with_name(home.name+"-teacher")


def model_hashes(home):
    required=CHECKPOINTS[:3]
    if not all((home/p).is_file() for p in required):
        raise ValueError("Pretrain the base model and tokenizer before automatic learning")
    if any((home/p).exists() for p in CHECKPOINTS[3:]) and not all((home/p).is_file() for p in CHECKPOINTS[3:]):
        raise ValueError("Incomplete instruction checkpoint")
    return {p:digest(home/p) for p in CHECKPOINTS if (home/p).is_file()}


def key_for(prompt):
    return hashlib.sha256(prompt_key(prompt).encode("utf-8")).hexdigest()


def fresh_rows(inbox, seen, excluded, limit):
    """Snapshot fully published JSONL files; ignore .tmp and .part files."""
    groups={}
    conflicts=set()
    invalid=0
    for path in sorted(inbox.glob("*.jsonl")):
        if not path.is_file() or path.is_symlink():
            continue
        # An exporter should publish a completed file via rename. A partial
        # final JSON line is not allowed to enter training.
        with path.open(encoding="utf-8-sig") as f:
            for number,line in enumerate(f,1):
                if not line.strip():continue
                try:
                    row=json.loads(line)
                    if (row.get("source") not in {"website:deepseek","website:qwen"}
                        or row.get("verification") not in {"human-reviewed","exact-integer-v1"}):
                        invalid+=1;continue
                    item=convert(row)
                    if item is None:
                        invalid+=1;continue
                    prompt,answer=[m["content"] for m in item["messages"]]
                    if len(prompt.encode("utf-8"))>4000 or len(answer.encode("utf-8"))>8000:
                        invalid+=1;continue
                    key=key_for(prompt)
                    if key in seen or key in excluded:continue
                    normalized=" ".join(answer.split())
                    old=groups.get(key)
                    if old is not None:
                        if old[1]!=normalized:conflicts.add(key)
                    else:
                        groups[key]=(row,normalized)
                except (ValueError,KeyError,TypeError,AttributeError):
                    invalid+=1
    chosen=[(k,value[0]) for k,value in groups.items() if k not in conflicts][:limit]
    return chosen,conflicts,invalid


def holdout_keys(retention, behavior):
    keys={key_for(p) for p in prompts(retention)}
    categories=set()
    count=0
    for line in behavior.read_text(encoding="utf-8").splitlines():
        if not line.strip():continue
        case=json.loads(line)
        turns,expected=case["turns"],case["expected"]
        if not isinstance(turns,list) or not turns or len(turns)!=len(expected):
            raise ValueError("Malformed behavior benchmark")
        if any(not isinstance(q,str) or not q.strip() for q in turns):
            raise ValueError("Malformed behavior turn")
        for q in turns:keys.add(key_for(q))
        categories.add(case["category"])
        count+=sum(refs is not None for refs in expected)
    if not count:
        raise ValueError("Independent benchmark needs at least one scored question")
    return keys,categories,count


def atomic_json(path, value):
    tmp=path.with_name(path.name+"."+uuid.uuid4().hex+".tmp")
    try:
        with tmp.open("x",encoding="utf-8") as out:
            json.dump(value,out,indent=2,ensure_ascii=True)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp,path)
    finally:
        tmp.unlink(missing_ok=True)


@contextmanager
def exclusive(directory):
    lock=directory/"worker.lock"
    try:
        with lock.open("x",encoding="ascii") as f:
            f.write(str(os.getpid()))
    except FileExistsError as e:
        raise RuntimeError("Teacher worker already running (or stale worker.lock after a crash). Verify it is stopped before removing the lock.") from e
    try:yield
    finally:lock.unlink(missing_ok=True)


def current(directory, state, home):
    name=state.get("active")
    if name is None:return home
    if not isinstance(name,str) or not name.startswith("round-") or Path(name).name!=name:
        raise ValueError("Invalid active checkpoint pointer")
    result=directory/name
    if not result.is_dir() or result.is_symlink() or result.resolve().parent!=directory.resolve():
        raise ValueError("Active checkpoint must be a local round")
    report=json.loads((result/"teacher-evaluation.json").read_text(encoding="utf-8"))
    if report.get("accepted") is not True or digest(result/CHECKPOINTS[3])!=report.get("candidate_sha256"):
        raise ValueError("Active checkpoint verification failed")
    return result


def make_replay(active, home, initial_replay, output, max_replay):
    # Previous train-only data remains replayable. Never replay held-out data.
    paths=[]
    if active!=home:
        previous=active/"datasets"/"mixed.train.tsv"
        paths.append(previous if previous.is_file() else active/"datasets"/"instructions.train.tsv")
    if initial_replay is not None:paths.append(initial_replay)
    unique={}
    for path in paths:
        with path.open(encoding="utf-8") as f:
            for line in f:
                prompt,sep,answer=line.rstrip("\n").partition("\t")
                if not sep or not prompt.strip() or not answer.strip():continue
                unique.setdefault(prompt_key(prompt),line.rstrip("\n"))
                if len(unique)>=max_replay:break
        if len(unique)>=max_replay:break
    if not unique:return None
    output.write_text("\n".join(unique.values())+"\n",encoding="utf-8")
    return output


def cycle(exe,home,inbox,retention,behavior, *, min_new=32,max_batch=256,epochs=1,
          lr=0.00005,max_regression=0.02,replay=None,max_replay=2000):
    exe,home,inbox,retention,behavior=(p.resolve() for p in (exe,home,inbox,retention,behavior))
    replay=replay.resolve() if replay is not None else None
    if (not 16<=min_new<=max_batch<=2000 or epochs<1 or max_replay<1
        or not math.isfinite(lr) or lr<=0 or not math.isfinite(max_regression) or max_regression<0):
        raise ValueError("Invalid teacher-cycle settings")
    if (home/"model-status.json").exists():
        raise ValueError("The packaged smoke checkpoint is not suitable for assistant training. Start with a pretrained model.")
    if not exe.is_file():raise FileNotFoundError(exe)
    home_hashes=model_hashes(home)
    excluded,categories,score_count=holdout_keys(retention,behavior)
    directory=state_dir(home)
    if directory.exists() and (directory.is_symlink() or directory.resolve().parent!=home.parent):
        raise ValueError("Teacher state directory must remain beside the model home")
    if inbox==directory or directory in inbox.parents or inbox in directory.parents:
        raise ValueError("Inbox must be separate from candidate state")
    directory.mkdir(parents=True,exist_ok=True)
    inbox.mkdir(parents=True,exist_ok=True)
    state_path=directory/"state.json"
    with exclusive(directory):
        # Freeze identity of model and tests across rounds. A new corpus/model
        # starts a new state directory; do not silently reuse a different gate.
        identity={"base_hashes":home_hashes,"retention_sha256":digest(retention),
                  "behavior_sha256":digest(behavior)}
        state=(json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists()
               else {"version":1,"identity":identity,"active":None,"seen":{},"rounds":[]})
        if state.get("version")!=1 or state.get("identity")!=identity:
            raise ValueError("Base or evaluation files changed; use a new model home or archive the old teacher state")
        baseline=current(directory,state,home)
        rows,conflicts,invalid=fresh_rows(inbox,state["seen"],excluded,max_batch)
        print(f"Teacher inbox: {len(rows)} new reviewed examples; {invalid} invalid/unapproved; {len(conflicts)} conflicting groups.")
        if len(rows)<min_new:
            print(f"Waiting for at least {min_new} unique reviewed examples.")
            return None
        # prepare_conversations uses the same hash/10% split. Don't waste a
        # training pass if the new input happens to populate only one split.
        val=sum(int.from_bytes(hashlib.sha256(" ".join(row["prompt"].strip().casefold().split()).encode()).digest()[:8],"big")%100<10 for _,row in rows)
        if not 0<val<len(rows):
            print("Need more diverse prompts to populate both train and validation splits.")
            return None
        name=f"round-{uuid.uuid4().hex}"
        batch=directory/(name+".jsonl")
        candidate=directory/name
        replay_path=directory/(name+".replay.tsv")
        with batch.open("x",encoding="utf-8") as f:
            for _,row in rows:f.write(json.dumps(row,ensure_ascii=False)+"\n")
        replay_file=make_replay(baseline,home,replay,replay_path,max_replay)
        try:
            report=learn(exe,baseline,batch,candidate,retention,epochs,lr,max_regression,replay_file,behavior)
            if not report["accepted"]:raise RuntimeError("Unexpected non-accepted result")
            # Candidate is isolated. Confirm user didn't replace the original
            # base during training before atomically advancing the pointer.
            if model_hashes(home)!=home_hashes:
                raise RuntimeError("Original model changed during training; candidate not activated")
            state["active"]=name
            accepted=True
        except RuntimeError as error:
            if not str(error).startswith("Candidate rejected;"):raise
            rejected=directory/(name+".rejected.json")
            if not rejected.is_file():raise
            accepted=False
        # Consume rejected examples as well: never spin retraining the same
        # exact batch forever. Old accepted checkpoint remains selectable.
        for key,_ in rows:state["seen"][key]=name
        for key in conflicts:state["seen"][key]="conflict"
        state["rounds"].append({"name":name,"accepted":accepted,"examples":len(rows),
                                "benchmark_categories":sorted(categories),"scored_questions":score_count})
        atomic_json(state_path,state)
        print(f"Round {name}: {'accepted' if accepted else 'rejected'}; active model: {state['active'] or 'base'}")
        return accepted


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("exe","home","inbox"):p.add_argument(name,type=Path)
    p.add_argument("--retention",required=True,type=Path)
    p.add_argument("--behavior",required=True,type=Path)
    p.add_argument("--replay",type=Path)
    p.add_argument("--min-new",type=int,default=32)
    p.add_argument("--max-batch",type=int,default=256)
    p.add_argument("--epochs",type=int,default=1)
    p.add_argument("--lr",type=float,default=0.00005)
    p.add_argument("--max-regression",type=float,default=0.02)
    p.add_argument("--watch",action="store_true",help="Wait for additional reviewed JSONL files until Ctrl+C")
    p.add_argument("--interval",type=int,default=30)
    a=p.parse_args()
    if a.interval<5:p.error("interval must be at least 5 seconds")
    try:
        while True:
            cycle(a.exe,a.home,a.inbox,a.retention,a.behavior,min_new=a.min_new,
                  max_batch=a.max_batch,epochs=a.epochs,lr=a.lr,max_regression=a.max_regression,replay=a.replay)
            if not a.watch:break
            time.sleep(a.interval)
    except KeyboardInterrupt:
        print("Teacher watcher stopped.")
if __name__=="__main__":main()
