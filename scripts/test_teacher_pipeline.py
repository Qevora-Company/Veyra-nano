"""Unit and orchestration regression tests. Neural integration is tested in Rust CI."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from scripts import learn_teacher as learning
from scripts import import_teacher_examples as importer
from scripts import request_teacher as requester
from scripts.teacher_validation import verify_arithmetic
from scripts.evaluate_behavior import evaluate as behavior_eval

class TeacherTests(unittest.TestCase):
    def test_gate_fails_for_forgetting_or_no_gain(self):
        def metrics(a,b):
            return {"teacher":{"response_nll":a},"retention":{"response_nll":b}}
        baseline=metrics(3,2)
        self.assertTrue(learning.gate(baseline,metrics(2.9,2.01),0.02))
        self.assertFalse(learning.gate(baseline,metrics(3,2),0.02))
        self.assertFalse(learning.gate(baseline,metrics(2.8,2.1),0.02))

    def test_overlap_normalization(self):
        with tempfile.TemporaryDirectory() as tmp:
            a,b=Path(tmp)/"a.tsv",Path(tmp)/"b.tsv"
            a.write_text("What   is this?\tA\n",encoding="utf-8")
            b.write_text("what is THIS?\tB\n",encoding="utf-8")
            with self.assertRaisesRegex(ValueError,"leakage"):
                learning.require_disjoint(a,b)

    def test_unapproved_and_reserved_teacher_text(self):
        self.assertIsNone(importer.convert({"approved":False}))
        example={"approved":True,"source":"teacher/test","prompt":"What is 2+3?","answer":"5"}
        self.assertEqual(importer.convert(example)["messages"][1]["content"],"5")
        with self.assertRaises(ValueError):
            importer.convert(dict(example,answer="<|user|>"))

    def test_automatic_arithmetic_verifier(self):
        self.assertTrue(verify_arithmetic("What is -7 * 6?", "-42"))
        self.assertFalse(verify_arithmetic("What is 2 + 3?", "6"))
        self.assertFalse(verify_arithmetic("Who are you?", "5"))
        self.assertIsNone(importer.convert({"approved":True,"source":"teacher","prompt":"What is 2 + 3?","answer":"6","verification":"exact-integer-v1"}))

    def test_behavior_evaluation_never_sends_expected_answers(self):
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            cases=root/"cases.jsonl"
            cases.write_text(json.dumps({"category":"multi-turn","turns":["My name is Iris","What is my name?"],
                                        "expected":[None,["Iris"]]})+"\n",encoding="utf-8")
            def fake_run(args,**kwargs):
                self.assertEqual(args[1:],["ask","My name is Iris","What is my name?"])
                return SimpleNamespace(stdout=json.dumps({"answers":["Okay","Iris."]}))
            with patch("scripts.evaluate_behavior.subprocess.run",side_effect=fake_run):
                report=behavior_eval(root/"exe",root,cases)
                self.assertEqual(report["accuracy"],1)
                self.assertEqual(report["total"],1)

    def test_https_only(self):
        self.assertEqual(requester.endpoint_url("https://example.org/v1/chat/completions"),
                         "https://example.org/v1/chat/completions")
        for value in ["http://example.org/chat/completions",
                      "https://user:password@example.org/chat/completions",
                      "https://example.org/chat/completions?token=x"]:
            with self.assertRaises(ValueError):
                requester.endpoint_url(value)

    def test_candidate_lifecycle_with_mocked_neural_process(self):
        for accept in (True,False):
            with self.subTest(accept=accept), tempfile.TemporaryDirectory() as tmp:
                root=Path(tmp)
                home=root/"live"
                for rel in learning.CHECKPOINTS[:3]:
                    path=home/rel
                    path.parent.mkdir(parents=True,exist_ok=True)
                    path.write_bytes(b"baseline")
                teacher=root/"teacher.jsonl"
                teacher.write_text("".join(json.dumps({"approved":True,"source":"verified fixture",
                    "prompt":f"Compute {i} plus 2","answer":str(i+2)})+"\n" for i in range(100)),encoding="utf-8")
                retention=root/"retention.tsv"
                retention.write_text("Who wrote this poem?\tUnknown.\n",encoding="utf-8")
                def fake_call(exe,work,*args,**kwargs):
                    self.assertEqual(args[0],"train-instructions")
                    (work/"models/instructions.latest.bpk").write_bytes(b"updated")
                    (work/"models/instructions-config.txt").write_bytes(b"config")
                def fake_eval(exe,work,split,mode):
                    score=3.0 if mode=="base" else (2.9 if accept else 3.1)
                    return {"response_nll":score,"response_tokens":30,"examples":1}
                candidate=root/"candidate"
                with patch.object(learning,"call",side_effect=fake_call), patch.object(learning,"evaluate",side_effect=fake_eval):
                    if accept:
                        result=learning.learn(root/"exe",home,teacher,candidate,retention)
                        self.assertTrue(result["accepted"])
                        self.assertTrue((candidate/"teacher-evaluation.json").exists())
                    else:
                        with self.assertRaisesRegex(RuntimeError,"Candidate rejected"):
                            learning.learn(root/"exe",home,teacher,candidate,retention)
                        self.assertFalse(candidate.exists())
                        self.assertTrue((root/"candidate.rejected.json").exists())
                self.assertEqual((home/"models/nano.latest.bpk").read_bytes(),b"baseline")
                self.assertFalse((home/"models/instructions.latest.bpk").exists())

if __name__=="__main__":
    unittest.main()
