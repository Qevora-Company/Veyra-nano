"""Code-aware byte-level BPE. Special ids cannot be produced by encoding text."""
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from .util import atomic_write

SPECIALS = ["<pad>", "<bos>", "<eos>", "<system>", "<user>", "<assistant>",
            "<think>", "</think>", "<tool_call>", "</tool_call>", "<tool_result>", "</tool_result>"]
# Words keep their leading space, digits stand alone (helps arithmetic), and
# whitespace runs stay together so indentation can become a single token.
PIECES = re.compile(r" ?[A-Za-z]+| ?\d| ?[^\sA-Za-z\d]+|\s+(?!\S)|\s+")


class Tokenizer:
    def __init__(self, merges=()):
        self.vocab = [bytes([i]) for i in range(256)] + [b""] * len(SPECIALS)
        self.special = {name: 256 + i for i, name in enumerate(SPECIALS)}
        self.merges = []
        self.ranks = {}
        self._cache = {}
        for a, b in merges:
            self._add(a, b)

    def _add(self, a, b):
        new = len(self.vocab)
        self.vocab.append(self.vocab[a] + self.vocab[b])
        self.ranks[(a, b)] = new
        self.merges.append((a, b))
        return new

    def __len__(self):
        return len(self.vocab)

    @staticmethod
    def _merge(seq, pair, new):
        out, i = [], 0
        while i < len(seq):
            if i + 1 < len(seq) and seq[i] == pair[0] and seq[i + 1] == pair[1]:
                out.append(new)
                i += 2
            else:
                out.append(seq[i])
                i += 1
        return out

    @classmethod
    def train(cls, texts, vocab_size, min_count=2):
        tok = cls()
        counts = Counter()
        for text in texts:
            counts.update(PIECES.findall(text))
        words = [list(w.encode("utf-8")) for w in counts]
        freq = list(counts.values())
        pairs = Counter()
        where = defaultdict(set)
        for i, word in enumerate(words):
            for pair in zip(word, word[1:]):
                pairs[pair] += freq[i]
                where[pair].add(i)
        while len(tok) < vocab_size and pairs:
            # Deterministic tie-break on the pair ids.
            pair, count = max(pairs.items(), key=lambda kv: (kv[1], -kv[0][0], -kv[0][1]))
            if count < min_count:
                break
            new = tok._add(*pair)
            for i in list(where.pop(pair, ())):
                old = words[i]
                merged = cls._merge(old, pair, new)
                if len(merged) == len(old):
                    continue
                for p in zip(old, old[1:]):
                    pairs[p] -= freq[i]
                    if pairs[p] <= 0:
                        del pairs[p]
                for p in zip(merged, merged[1:]):
                    pairs[p] += freq[i]
                    where[p].add(i)
                words[i] = merged
            pairs.pop(pair, None)
        return tok

    def _piece(self, piece):
        ids = self._cache.get(piece)
        if ids is None:
            ids = list(piece.encode("utf-8", errors="replace"))
            while len(ids) > 1:
                found = min((p for p in zip(ids, ids[1:]) if p in self.ranks), key=self.ranks.get, default=None)
                if found is None:
                    break
                ids = self._merge(ids, found, self.ranks[found])
            if len(self._cache) < 500_000:
                self._cache[piece] = ids
        return ids

    def encode(self, text):
        out = []
        for piece in PIECES.findall(text):
            out.extend(self._piece(piece))
        return out

    def decode(self, ids):
        return b"".join(self.vocab[i] for i in ids).decode("utf-8", errors="replace")

    def save(self, path):
        atomic_write(path, json.dumps({"format": "kestrel-bpe-1", "specials": SPECIALS, "merges": self.merges}).encode())

    @classmethod
    def load(cls, path):
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        if data.get("format") != "kestrel-bpe-1" or data.get("specials") != SPECIALS:
            raise ValueError("unsupported tokenizer file")
        return cls(data["merges"])
