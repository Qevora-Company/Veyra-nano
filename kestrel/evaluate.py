"""Held-out evaluation. Every score comes from running the model; nothing is filled in."""
import gzip
import json
import math
import re
import tempfile
from pathlib import Path

from . import chat, synth
from .agent import sandbox


def load_jsonl(path):
    opener = gzip.open if str(path).endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def final_answer(text):
    return text.split("</think>")[-1].strip()


def reasoning(model, tok, examples, max_new_tokens=128):
    """Exact match of the final answer, greedy decoding."""
    scores, samples = {}, []
    for e in examples:
        messages = e["messages"]
        prompt = messages[:-1]
        answer = final_answer(chat.reply(model, tok, prompt, max_new_tokens))
        good = answer == e["answer"]
        total = scores.setdefault(e["category"], [0, 0])
        total[0] += good
        total[1] += 1
        if len(samples) < 12:
            samples.append({"id": e["id"], "expected": e["answer"], "got": answer[:80], "correct": good})
    return {"categories": {k: {"correct": c, "total": n} for k, (c, n) in scores.items()},
            "correct": sum(c for c, _ in scores.values()), "total": sum(n for _, n in scores.values()), "samples": samples}


def last_number(text):
    found = re.findall(r"-?\d+(?:\.\d+)?", text.replace(",", ""))
    return found[-1] if found else None


def gsm8k(model, tok, problems, limit=None, max_new_tokens=256):
    """Held-out math word problems: the final number must match."""
    problems = problems[:limit]
    passed = 0
    for p in problems:
        messages = [{"role": "system", "content": synth.SYSTEM}, {"role": "user", "content": p["question"]}]
        try:
            answer = final_answer(chat.reply(model, tok, messages, max_new_tokens))
        except ValueError:  # question longer than the model context counts as failed
            continue
        passed += last_number(answer) == last_number(p["answer"].split("####")[-1])
    return {"passed": passed, "total": len(problems)}


def run_program(source, timeout=10):
    """True when the program exits cleanly inside the sandbox."""
    with tempfile.TemporaryDirectory() as d:
        Path(d, "program.py").write_text(source, encoding="utf-8")
        result = sandbox.run([sandbox.python(), "program.py"], d, timeout=timeout)
    return result.exit_code == 0 and not result.timed_out


STOPS = ("\nclass ", "\ndef ", "\n#", "\nif ", "\nprint")


def truncate_body(completion):
    cuts = [completion.find(s) for s in STOPS if completion.find(s) >= 0]
    return completion[: min(cuts)] if cuts else completion


def complete(model, tok, prompt, max_new_tokens):
    ids = [tok.special["<bos>"]] + tok.encode(prompt)
    ids = ids[-(model.config.max_seq_len - max_new_tokens):]
    banned = [i for n, i in tok.special.items() if n != "<eos>"]
    return tok.decode(model.generate(ids, max_new_tokens, stop=(tok.special["<eos>"],), banned=banned))


def humaneval(model, tok, problems, limit=None, max_new_tokens=96, executor=run_program):
    """pass@1, greedy. Prompts longer than the context are cut from the left and reported."""
    problems = problems[:limit]
    passed, shortened = 0, 0
    for p in problems:
        shortened += len(tok.encode(p["prompt"])) > model.config.max_seq_len - max_new_tokens
        body = truncate_body(complete(model, tok, p["prompt"], max_new_tokens))
        passed += executor(f"{p['prompt']}{body}\n\n{p['test']}\ncheck({p['entry_point']})\n")
    return {"passed": passed, "total": len(problems), "prompts_shortened": int(shortened)}


def mbpp(model, tok, problems, limit=None, max_new_tokens=128, executor=run_program):
    problems = problems[:limit]
    passed = 0
    for p in problems:
        first = p["test_list"][0]
        prompt = f'"""{p["text"]}\nExample: {first}\n"""\n'
        code = complete(model, tok, prompt, max_new_tokens)
        passed += executor("\n".join([*p.get("test_setup_code", "").splitlines(), code, *p["test_list"]]) + "\n")
    return {"passed": passed, "total": len(problems)}


def perplexity(loss):
    return math.exp(min(loss, 50))
