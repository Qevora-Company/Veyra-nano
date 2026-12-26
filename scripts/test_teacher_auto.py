"""Regression tests for automatic candidate selection, deduplication and rejection."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from scripts import teacher_auto as auto


def write_rows(path, start, count):
    path.write_text("".join(json.dumps({"approved":True,"source":"website:deepseek",
        "verification":"exact-integer-v1","prompt":f"What is {i} + 2?","answer":str(i+2)})
        +"\n" for i in range(start,start+count)),encoding="utf-8")


class AutoTests(unittest.TestCase):
    def test_approved_exact_only_and_exclusion(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            rows=[{"prompt":"What is 20 + 1?","answer":"21","approved":True,"source":"website:deepseek",
                   "verification":"exact-integer-v1"},
                  {"prompt":"What is 22 + 1?","answer":"24","approved":True,"source":"website:deepseek",
                   "verification":"human-reviewed"},
                  {"prompt":"Other question","answer":"One","approved":True,"source":"website:qwen",
                   "verification":"human-reviewed"},
                  {"prompt":"Other question","answer":"Two","approved":True,"source":"website:qwen",
                   "verification":"human-reviewed"},
                  {"prompt":"Unapproved","answer":"a","approved":False,"source":"website:deepseek",
                   "verification":"human-reviewed"}]
            (root/"batch.jsonl").write_text("".join(json.dumps(r)+"\n" for r in rows),encoding="utf-8")
            chosen,conflicts,invalid=auto.fresh_rows(root,{},set(),10)
            self.assertEqual(len(chosen),1)
            self.assertEqual(len(conflicts),1)
            self.assertEqual(invalid,2)
            chosen,_,_=auto.fresh_rows(root,{}, {auto.key_for(rows[0]["prompt"])},10)
            self.assertFalse(chosen)

    def test_automatic_rounds_are_idempotent_and_retained(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            base=root/"base"
            for rel in auto.CHECKPOINTS[:3]:
                path=base/rel;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b"original")
            exe=root/"Veyra.exe";exe.touch()
            inbox=root/"inbox";inbox.mkdir()
            retention=root/"heldout.tsv";retention.write_text("Independent question\tanswer\n",encoding="utf-8")
            behavior=root/"behavior.jsonl"
            behavior.write_text(json.dumps({"category":"context","turns":["Independent conversation"],"expected":[["answer"]]})+"\n",encoding="utf-8")
            write_rows(inbox/"first.jsonl",200,80)
            outcomes=[True,False]
            calls=[]
            def fake_learn(exe,baseline,batch,candidate,retention,epochs,lr,regression,replay,behavior):
                accepted=outcomes.pop(0);calls.append(baseline)
                if not accepted:
                    candidate.with_name(candidate.name+".rejected.json").write_text('{"accepted":false}',encoding="utf-8")
                    raise RuntimeError("Candidate rejected; test")
                checkpoint=candidate/auto.CHECKPOINTS[3]
                checkpoint.parent.mkdir(parents=True)
                checkpoint.write_bytes(b"updated")
                (candidate/"teacher-evaluation.json").write_text(json.dumps(
                    {"accepted":True,"candidate_sha256":auto.digest(checkpoint)}),encoding="utf-8")
                data=candidate/"datasets";data.mkdir()
                (data/"instructions.train.tsv").write_text("Replay question\tanswer\n",encoding="utf-8")
                return {"accepted":True}
            with patch.object(auto,"learn",side_effect=fake_learn):
                self.assertTrue(auto.cycle(exe,base,inbox,retention,behavior))
                state=auto.state_dir(base)/"state.json"
                old=json.loads(state.read_text())
                self.assertIsNone(auto.cycle(exe,base,inbox,retention,behavior))
                write_rows(inbox/"second.jsonl",400,80)
                self.assertFalse(auto.cycle(exe,base,inbox,retention,behavior))
                new=json.loads(state.read_text())
                self.assertEqual(new["active"],old["active"])
                self.assertEqual(len(new["seen"]),160)
                self.assertEqual(calls,[base.resolve(),auto.state_dir(base)/old["active"]])
                self.assertIsNone(auto.cycle(exe,base,inbox,retention,behavior))
                self.assertEqual((base/auto.CHECKPOINTS[1]).read_bytes(),b"original")
            behavior.write_text('{"category":"new","turns":["Different question"],"expected":[["answer"]]}\n',encoding="utf-8")
            with self.assertRaisesRegex(ValueError,"evaluation files changed"):
                auto.cycle(exe,base,inbox,retention,behavior)

if __name__=="__main__":unittest.main()
