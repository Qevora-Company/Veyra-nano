"""Measure exact-answer behavioral accuracy on private, independently held-out cases.

A JSONL case contains category, turns (strings), expected (list of acceptable
answer lists, one per turn; null means contextual setup, not scored).
No reference answers are sent to the model. No histories are persisted.
"""
import argparse
import json
import os
import subprocess
from collections import defaultdict
from pathlib import Path

def norm(s):
    return " ".join(s.casefold().strip().split()).rstrip(".!?")

def evaluate(exe,home,tests,backend=None):
    env=os.environ.copy()
    env["VEYRA_HOME"]=str(home.resolve())
    if backend is not None:env["VEYRA_BACKEND"]=backend
    categories=defaultdict(lambda:{"correct":0,"total":0})
    results=[]
    for line in tests.read_text(encoding="utf-8").splitlines():
        if not line.strip(): continue
        case=json.loads(line)
        turns,expected=case["turns"],case["expected"]
        category=case["category"]
        if (not isinstance(turns,list) or not turns or len(turns)!=len(expected)
            or not all(isinstance(t,str) and t.strip() for t in turns)):
            raise ValueError("Invalid evaluation case")
        for refs in expected:
            if refs is not None and (not isinstance(refs,list) or not refs
                or not all(isinstance(r,str) and r.strip() for r in refs)):
                raise ValueError("Expected answers must be nonempty lists or null")
        out=subprocess.run([str(exe.resolve()),"ask",*turns],env=env,
                           capture_output=True,text=True,encoding="utf-8",timeout=180,check=True)
        answers=json.loads(out.stdout)["answers"]
        if not isinstance(answers,list) or len(answers)!=len(turns):
            raise ValueError("Invalid model output")
        for i,(answer,refs) in enumerate(zip(answers,expected)):
            if refs is None: continue
            correct=norm(answer) in {norm(r) for r in refs}
            categories[category]["correct"]+=int(correct)
            categories[category]["total"]+=1
            results.append({"category":category,"turn":i,"question":turns[i],"answer":answer,"expected":refs,"correct":correct})
    total=sum(x["total"] for x in categories.values())
    if not total: raise ValueError("No scored examples")
    return {"accuracy":sum(x["correct"] for x in categories.values())/total,
            "total":total,"categories":dict(categories),"results":results,
            "note":"Exact-match metric; not a comprehensive evaluation of natural language."}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("exe",type=Path)
    p.add_argument("home",type=Path)
    p.add_argument("tests",type=Path)
    p.add_argument("report",type=Path)
    p.add_argument("--min-accuracy",type=float,default=0.0)
    a=p.parse_args()
    if not 0<=a.min_accuracy<=1: p.error("minimum accuracy must be 0..1")
    report=evaluate(a.exe,a.home,a.tests)
    with a.report.open("x",encoding="utf-8") as out:
        json.dump(report,out,ensure_ascii=False,indent=2)
    print(json.dumps({k:v for k,v in report.items() if k!="results"}))
    if report["accuracy"]<a.min_accuracy:
        raise SystemExit("Behavioral accuracy gate failed")

if __name__=="__main__":
    main()
