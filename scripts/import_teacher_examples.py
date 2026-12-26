"""Import explicitly approved teacher exports; never execute teacher output."""
import argparse
import json
from pathlib import Path
try:
    from .teacher_validation import verify_arithmetic, arithmetic_answer
except ImportError:
    from teacher_validation import verify_arithmetic, arithmetic_answer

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
    if (row.get("verification")=="exact-integer-v1" or arithmetic_answer(prompt) is not None) and not verify_arithmetic(prompt,answer):
        return None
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
    # Do not let conflicting answers silently enter training. Group normalized
    # prompts, deduplicate exact equivalents and quarantine contradictory groups.
    groups={}
    conflicts=set()
    with args.input.open(encoding="utf-8") as src:
        for line in src:
            if not line.strip(): continue
            item=convert(json.loads(line))
            if item is None: continue
            prompt,answer=[m["content"] for m in item["messages"]]
            key=" ".join(prompt.casefold().split())
            previous=groups.get(key)
            if previous is not None:
                if " ".join(previous["messages"][1]["content"].split())!=" ".join(answer.split()):
                    conflicts.add(key)
                continue
            groups[key]=item
    result=[item for key,item in groups.items() if key not in conflicts]
    if not result:
        raise SystemExit("No approved non-conflicting examples")
    temp=args.output.with_suffix(args.output.suffix+".tmp")
    with temp.open("w",encoding="utf-8") as dst:
        for item in result:
            dst.write(json.dumps(item,ensure_ascii=False)+"\n")
    temp.replace(args.output)
    print(f"Imported {len(result)} approved examples; discarded {len(conflicts)} conflicting prompt groups")

if __name__=="__main__":
    main()
