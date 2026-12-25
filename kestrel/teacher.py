"""Learn from a teacher model that runs on this computer (through Ollama).

Only use a teacher whose license allows training other models on its answers. The default,
qwen2.5:1.5b, is released under Apache-2.0. Chat websites are not used: their terms restrict
automated collection, and several forbid training on their answers.
Teacher answers go to <home>/teacher.jsonl. They can be wrong, and Kestrel will learn the mistakes.
"""
import json
import random
from pathlib import Path

from .agent.local_model import LocalServerPolicy

TOPICS = ["food", "school", "friends", "family", "sports", "movies", "music", "travel", "weather", "animals",
          "space", "history", "health", "sleep", "work", "money", "phones", "computers", "games", "books",
          "Python programming", "web pages", "math", "planning a day", "learning English", "feelings"]
ASKS = ["Write one short, casual thing a person might say about {}.",
        "Write one short question a curious person might ask about {}.",
        "Write one short request for help with {}."]
SHORT = "Answer in at most three short, simple sentences."


def one_example(teacher, rng):
    """One question invented by the teacher and its answer, or None if unusable."""
    ask = rng.choice(ASKS).format(rng.choice(TOPICS)) + " Reply with that sentence only."
    question = teacher([{"role": "user", "content": ask}]).strip().strip('"').strip()
    if not 2 <= len(question) <= 200 or "\n" in question:
        return None
    answer = teacher([{"role": "system", "content": SHORT}, {"role": "user", "content": question}]).strip()
    if not 2 <= len(answer) <= 600 or "<think>" in answer or "<tool_call>" in answer:
        return None
    return {"question": question, "answer": answer}


def collect(teacher, homes, count=0, seed=None, log=print):
    """Adds examples until count is reached; count 0 means until stopped."""
    rng = random.Random(seed)
    paths = [Path(home, "teacher.jsonl") for home in homes]
    seen = set()
    for path in paths:
        if path.is_file():
            seen |= {json.loads(x)["question"].lower() for x in path.read_text(encoding="utf-8").split("\n") if x.strip()}
    added = tries = 0
    while not count or added < count:
        tries += 1
        if count and tries > count * 5:
            break
        item = one_example(teacher, rng)
        if not item or item["question"].lower() in seen:
            continue
        seen.add(item["question"].lower())
        for path in paths:
            path.parent.mkdir(parents=True, exist_ok=True)
            with open(path, "a", encoding="utf-8") as f:
                f.write(json.dumps(item) + "\n")
        added += 1
        log(f"{added}: {item['question'][:70]}")
    return added


def run(model="qwen2.5:1.5b", home="my-kestrel", count=0):
    print(f"Teacher: {model}, running on this computer. Close the window or press Ctrl+C to stop.")
    try:
        collect(LocalServerPolicy(model, max_tokens=200), [home], count)
    except KeyboardInterrupt:
        pass
    except ValueError as error:
        raise SystemExit(f"{error}\nInstall Ollama from ollama.com, then run: ollama pull {model}")
