import json
import unittest
from kestrel_plus.datasets import normalize, collect
from kestrel_plus.train import examples, partition

class FakeTokenizer:
    def encode(self, text, add_special_tokens=False):
        return list(text.encode())

def row(repo="a/b", issue="a__b-1"):
    return {"repo": repo, "instance_id": issue, "license": "MIT", "resolved": 1,
            "trajectory": [{"role":"system","content":"other identity"},
                           {"role":"user","content":"fix test"},
                           {"role":"assistant","content":None,"tool_calls":[{"function":{"name":"read","arguments":"{\"path\":\"test.py\"}"}}]},
                           {"role":"tool","content":"test failed"},
                           {"role":"assistant","content":"fixed"}]}
class TestPipeline(unittest.TestCase):
    def test_sources(self):
        a = normalize("hero", row())
        self.assertIn("read", a["messages"][2]["content"])
        b = row()
        b["messages"] = json.dumps(b.pop("trajectory"))
        self.assertEqual(normalize("open-swe", b)["sha256"], a["sha256"])
        b = row()
        del b["license"]
        self.assertIsNone(normalize("rebench", b))
        self.assertIsNotNone(normalize("rebench", b, {b["instance_id"]:"MIT"}))
        b["resolved"] = 0
        self.assertIsNone(normalize("rebench", b, {b["instance_id"]:"MIT"}))
    def test_dedup(self):
        self.assertEqual(len(list(collect("hero", [row(),row()], 10))),1)
    def test_partition_and_mask(self):
        records = [normalize("hero", row("a/b")),normalize("hero",row("c/d","c__d-1"))]
        a,b = partition(records)
        self.assertNotEqual(a[0]["repo"], b[0]["repo"])
        items = examples(records, FakeTokenizer(), 512, 10)
        self.assertTrue(items)
        for ids,labels in items:
            self.assertEqual(len(ids),len(labels))
            self.assertTrue(any(x==-100 for x in labels))
            self.assertTrue(any(x!=-100 for x in labels))
            target = bytes(x for x in labels if x!=-100)
            self.assertNotIn(b"test failed",target)
if __name__ == "__main__":
    unittest.main()
