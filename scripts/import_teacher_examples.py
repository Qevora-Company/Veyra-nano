"""Import explicitly approved teacher exports; never execute teacher output."""
import argparse
import hashlib
import json
from pathlib import Path

def convert(row):
    if row.get("approved") is not True:
        return None
    source = row.get("source")
    if not isinstance(source, str) or not source.strip():
        raise ValueError("teacher provenance required")
    prompt, answer = row["prompt"].strip(), row["answer"].strip()
    if not prompt or not answer:
        raise ValueError("empty example")
    if any(marker in text for text in (prompt, answer) for marker in ("<|user|>", "<|assistant|>", "<|end|>")):
        raise ValueError("reserved role marker")
    return {"messages":[{"role":"user","content":prompt},{"role":"assistant","content":answer}],
            "source":source,"category":row.get("category","general")}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("input",type=Path)
    p.add_argument("output",type=Path)
    args=p.parse_args()
    if args.input.resolve()==args.output.resolve():
        p.error("input and output must differ")
    args.output.parent.mkdir(parents=True,exist_ok=True)
    seen=set()
    count=0
    temp=args.output.with_suffix(args.output.suffix+".tmp")
    with args.input.open(encoding="utf-8") as src,temp.open("w",encoding="utf-8") as dst:
        for line in src:
            if not line.strip(): continue
            item=convert(json.loads(line))
            if item is None: continue
            key=hashlib.sha256(json.dumps(item["messages"],ensure_ascii=False,sort_keys=True).encode()).digest()
            if key in seen: continue
            seen.add(key)
            dst.write(json.dumps(item,ensure_ascii=False)+"\n")
            count+=1
    if not count:
        temp.unlink()
        raise SystemExit("No approved examples")
    temp.replace(args.output)
    print(f"Imported {count} approved examples")

if __name__=="__main__":
    main()
