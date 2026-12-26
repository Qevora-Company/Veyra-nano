"""Deterministic narrow verification; not a general factual-accuracy detector."""
import re

def arithmetic_answer(prompt):
    match=re.fullmatch(r"\s*What is (-?\d{1,6})\s*([+*\-])\s*(-?\d{1,6})\?\s*",prompt,re.IGNORECASE)
    if not match:
        return None
    a,op,b=match.groups()
    a,b=int(a),int(b)
    return str({"+":lambda:a+b,"-":lambda:a-b,"*":lambda:a*b}[op]())

def verify_arithmetic(prompt, answer):
    expected=arithmetic_answer(prompt)
    return expected is not None and answer.strip()==expected
