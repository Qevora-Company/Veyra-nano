"""Programmatically generated reasoning and tool-use examples with exact answers.

Every problem hashes to either the training or the held-out side, so evaluation never
reuses a training problem. The answers are computed, not produced by another model.
"""
import json
import random

from .util import stable_fraction

SYSTEM = "You are Veyra Kestrel, a coding assistant by Qevora."


def arithmetic(rng):
    a, b = rng.randint(10, 99), rng.randint(10, 99)
    ones = a % 10 + b % 10
    think = f"ones {a % 10}+{b % 10}={ones} tens {a // 10}+{b // 10}+{ones // 10}={a // 10 + b // 10 + ones // 10}"
    return f"add:{a},{b}", f"What is {a} + {b}?", f"<think>{think}</think>{a + b}", str(a + b)


def tracing(rng):
    x, m, k = rng.randint(1, 9), rng.randint(2, 9), rng.randint(1, 9)
    name = rng.choice("abcnxyz")
    code = f"{name} = {x}\n{name} = {name} * {m}\n{name} += {k}\nprint({name})"
    out = x * m + k
    return (f"trace:{name},{x},{m},{k}", f"What does this print?\n{code}",
            f"<think>{x}*{m}={x * m} then {x * m}+{k}={out}</think>{out}", str(out))


def comparison(rng):
    a, b = rng.sample(range(100, 999), 2)
    return f"max:{a},{b}", f"Which is larger, {a} or {b}?", f"{max(a, b)}", str(max(a, b))


REASONING = {"arithmetic": arithmetic, "tracing": tracing, "comparison": comparison}


def tool_call(name, **args):
    return "<tool_call>" + json.dumps({"name": name, "args": args}) + "</tool_call>"


def tool_episode(rng):
    stem = rng.choice(["app", "util", "core", "math", "data", "text", "net", "io"]) + str(rng.randint(0, 99))
    path, value = f"{stem}.py", rng.randint(2, 999)
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": f"What is LIMIT in {path}?"},
        {"role": "assistant", "content": tool_call("read_file", path=path)},
        {"role": "tool", "content": f"LIMIT = {value}\n"},
        {"role": "assistant", "content": str(value)},
    ]
    return f"tool:{path},{value}", messages, str(value)


def generate(count, split, seed=0):
    """count examples drawn from one side ('train' or 'heldout') of the split."""
    if split not in ("train", "heldout"):
        raise ValueError("split must be train or heldout")
    rng = random.Random(seed * 2 + (split == "heldout"))
    kinds = [*REASONING, "tool"]
    out, seen = [], set()
    attempts = 0
    while len(out) < count:
        attempts += 1
        if attempts > count * 100:
            raise RuntimeError("problem space exhausted")
        kind = kinds[attempts % len(kinds)]
        if kind == "tool":
            key, messages, answer = tool_episode(rng)
        else:
            key, question, response, answer = REASONING[kind](rng)
            messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": question},
                        {"role": "assistant", "content": response}]
        if key in seen or (stable_fraction(key) < 0.15) != (split == "heldout"):
            continue
        seen.add(key)
        out.append({"id": key, "category": kind, "messages": messages, "answer": answer})
    return out
