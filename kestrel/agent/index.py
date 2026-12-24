"""Repository index: Python symbols via ast, and BM25 ranking over code chunks.

Ranking is lexical (identifiers are split on case and underscores). It is not
embedding-based semantic search.
"""
import ast
import math
import re
from collections import Counter

WORD = re.compile(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+|[^\W\d_a-zA-Z]+")


def words(text):
    return [w.lower() for w in WORD.findall(text)]


def bm25(documents, query, k=5):
    """documents: list of token lists. Returns [(score, index)] best first."""
    n = len(documents)
    if not n:
        return []
    average = sum(map(len, documents)) / n or 1
    counts = [Counter(d) for d in documents]
    df = Counter(t for c in counts for t in c)
    scored = []
    for i, c in enumerate(counts):
        score = 0.0
        for term in set(words(query)):
            tf = c.get(term, 0)
            if tf:
                idf = math.log((n - df[term] + 0.5) / (df[term] + 0.5) + 1)
                score += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * len(documents[i]) / average))
        if score:
            scored.append((score, i))
    return sorted(scored, key=lambda x: (-x[0], x[1]))[:k]


def symbols(files):
    """files yields (relative_path, text). Returns definitions with line numbers."""
    found = []
    for path, text in files:
        if not path.endswith(".py"):
            continue
        try:
            tree = ast.parse(text)
        except (SyntaxError, ValueError, RecursionError):
            continue
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                kind = "class" if isinstance(node, ast.ClassDef) else "function"
                found.append({"name": node.name, "kind": kind, "path": path, "line": node.lineno})
    return found


def search(files, query, k=5, size=30):
    chunks = []
    for path, text in files:
        lines = text.splitlines()
        for start in range(0, len(lines), size):
            chunks.append((path, start + 1, "\n".join(lines[start : start + size])))
    ranked = bm25([words(p + "\n" + body) for p, _, body in chunks], query, k)
    return [{"path": chunks[i][0], "line": chunks[i][1], "score": round(s, 3), "text": chunks[i][2][:600]} for s, i in ranked]
