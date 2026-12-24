"""Programmatically generated reasoning and tool-use examples with exact answers.

Every problem hashes to either the training or the held-out side, so evaluation never
reuses a training problem. The answers are computed, not produced by another model.
"""
import json
import random

from .util import stable_fraction

SYSTEM = "You are Veyra Kestrel, a coding assistant by Qevora."


def columns(a, b, op):
    """Worked column arithmetic, rightmost digit first. For "*" b is a single digit; for "-" a >= b."""
    top = [int(d) for d in reversed(str(a))]
    bottom = [int(d) for d in reversed(str(b))]
    steps, carry = [], 0
    for i, x in enumerate(top):
        y = bottom[i] if i < len(bottom) else 0
        if op == "+":
            total = x + y + carry
            steps.append(f"{x}+{y}+{carry}={total}")
            carry = total // 10
        elif op == "*":
            total = x * b + carry
            steps.append(f"{x}*{b}+{carry}={total}")
            carry = total // 10
        else:
            total = x - y - carry
            carry = int(total < 0)
            steps.append(f"{x}-{y}={total % 10} b{carry}")
    return ";".join(steps)


def arithmetic_problem(a, b, op):
    result = a + b if op == "+" else a - b if op == "-" else a * b
    name = {"+": "add", "-": "sub", "*": "mul"}[op]
    return (f"{name}:{a},{b}", f"What is {a} {op} {b}?",
            f"<think>{columns(a, b, op)}</think>{result}", str(result))


def number(rng, digits=(1, 2, 3)):
    n = rng.choice(digits)
    return rng.randint(10 ** (n - 1) if n > 1 else 0, 10**n - 1)


def addition(rng):
    return arithmetic_problem(number(rng), number(rng), "+")


def subtraction(rng):
    a, b = number(rng), number(rng)
    return arithmetic_problem(max(a, b), min(a, b), "-")


def multiplication(rng):
    return arithmetic_problem(number(rng, (2, 3)), rng.randint(2, 9), "*")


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


REASONING = {"addition": addition, "subtraction": subtraction, "multiplication": multiplication, "tracing": tracing, "comparison": comparison}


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


def long_addition(count, digits=4, seed=0):
    """Longer numbers than any training problem, to check whether the procedure generalises."""
    rng = random.Random(seed)
    out = []
    for _ in range(count):
        key, question, response, answer = arithmetic_problem(number(rng, (digits,)), number(rng, (digits,)), "+")
        out.append({"id": key, "category": f"add-{digits}-digit", "answer": answer, "messages": [
            {"role": "system", "content": SYSTEM}, {"role": "user", "content": question},
            {"role": "assistant", "content": response}]})
    return out
