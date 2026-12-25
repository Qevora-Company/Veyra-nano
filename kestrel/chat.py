"""One conversation format for training, evaluation, chat and the agent.

<bos> [<system> .. <eos>] (<user> .. <eos> <assistant> .. <eos>  |  <tool_result> .. </tool_result>)*
An assistant message may contain <think>..</think> and <tool_call>{json}</tool_call>.
Only assistant tokens (and their closing <eos>) are trained.
"""
import json
import re

# Markers the model itself writes. In assistant text they map to reserved ids;
# in every other role they stay ordinary characters, so tool output cannot forge them.
ASSISTANT_MARKERS = re.compile(r"(</?think>|</?tool_call>)")


def encode_assistant(tok, text):
    ids = []
    for part in ASSISTANT_MARKERS.split(text):
        if ASSISTANT_MARKERS.fullmatch(part):
            ids.append(tok.special[part])
        else:
            ids.extend(tok.encode(part))
    return ids


def decode_assistant(tok, ids):
    names = {tok.special[m]: m for m in ("<think>", "</think>", "<tool_call>", "</tool_call>")}
    out, run = [], []
    for i in ids:
        if i in names:
            out += [tok.decode(run), names[i]]
            run = []
        else:
            run.append(i)
    return "".join(out) + tok.decode(run)


def encode_conversation(tok, messages):
    """Returns (ids, scored) where scored[i] marks tokens the model should learn to predict."""
    s = tok.special
    ids, scored = [s["<bos>"]], [False]

    def add(new, train):
        ids.extend(new)
        scored.extend([train] * len(new))

    for m in messages:
        role, content = m["role"], m["content"]
        if role in ("system", "user"):
            add([s[f"<{role}>"]] + tok.encode(content) + [s["<eos>"]], False)
        elif role == "tool":
            add([s["<tool_result>"]] + tok.encode(content) + [s["</tool_result>"]], False)
        elif role == "assistant":
            add([s["<assistant>"]], False)
            add(encode_assistant(tok, content) + [s["<eos>"]], True)
        else:
            raise ValueError(f"unknown role {role!r}")
    return ids, scored


def encode_prompt(tok, messages):
    return encode_conversation(tok, messages)[0] + [tok.special["<assistant>"]]


def fit(tok, messages, limit):
    """Drops the oldest turns until the prompt fits. False if the newest message alone is too long."""
    while len(encode_prompt(tok, messages)) > limit and len(messages) > 2:
        del messages[1]
    return len(encode_prompt(tok, messages)) <= limit


def reply(model, tok, messages, max_new_tokens=128, temperature=0.0, on_text=None):
    """on_text, if given, receives the whole answer so far after each new token."""
    banned = [tok.special[n] for n in ("<pad>", "<bos>", "<system>", "<user>", "<assistant>", "<tool_result>", "</tool_result>")]
    ids = model.generate(encode_prompt(tok, messages), max_new_tokens, temperature=temperature,
                         stop=(tok.special["<eos>"],), banned=banned,
                         on_token=on_text and (lambda ids: on_text(decode_assistant(tok, ids))))
    return decode_assistant(tok, ids)


def parse_tool_call(text):
    """First well-formed tool call in an assistant message, or None."""
    m = re.search(r"<tool_call>(.*?)</tool_call>", text, re.S)
    if not m:
        return None
    try:
        call = json.loads(m.group(1))
    except json.JSONDecodeError:
        return {"error": "tool call is not valid JSON"}
    if not isinstance(call, dict) or not isinstance(call.get("name"), str) or not isinstance(call.get("args", {}), dict):
        return {"error": "tool call needs a string name and an object args"}
    return {"name": call["name"], "args": call.get("args", {})}
