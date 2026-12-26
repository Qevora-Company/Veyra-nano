import argparse
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from scripts import stream_pretrain as sp
from scripts.prepare_conversations import examples
from scripts.generate_image import generate
from scripts.stream_instructions import collect

def documents(n):
    return [{"text":f"Document {i}: " + ("Natural language training, mathematical concepts, and reliable conversation. " * 4)}
            for i in range(n)]

class StreamTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.manifest=self.root/"sources.json"
        self.manifest.write_text(json.dumps([dict(repo="example/text",config="default",split="train",
            text_field="text",revision="main",license="test fixture",source="test fixture",training_permitted=True)]))
        self.args=argparse.Namespace(output=self.root/"training",manifest=self.manifest,approve_sources=True,
            profile="compact",sequence=64,merges=8,tokenizer_bytes=4096,batch_size=1,
            target_tokens=1000000,max_shards=1,max_minutes=1,max_rows=100,shard_mib=1)
        self.data=documents(400)
    def src(self,source,cursor):
        return iter(self.data[cursor:])
    def pin(self,manifest):
        return [dict(s,revision="c"*40) for s in manifest]
    def trained(self,args,root,state,stage,files):
        t=files/"train.txt"
        v=files/"validation.txt"
        self.assertTrue(t.stat().st_size and v.stat().st_size)
        self.assertFalse(set(t.read_bytes().splitlines())&set(v.read_bytes().splitlines()))
        (stage/"home").mkdir()
        (stage/"home"/"weights").write_bytes(b"mock checkpoint")
        return 42,1.25
    def run_fixture(self,train=None):
        return sp.run(self.args,self.src,self.pin,train or self.trained)
    def test_resume_and_failed_shard(self):
        a=self.run_fixture()
        self.assertEqual(a["tokens"],42)
        self.assertEqual(a["cursors"],[100])
        def fail(*args):raise RuntimeError("simulated training interruption")
        with self.assertRaisesRegex(RuntimeError,"interruption"):self.run_fixture(fail)
        db=sp.open_state(self.args.output)
        self.assertEqual(sp.load_state(db),a)
        self.assertEqual(db.execute("SELECT count(*) FROM seen").fetchone()[0],100)
        db.close()
        b=self.run_fixture()
        self.assertEqual(b["tokens"],84)
        self.assertEqual(b["cursors"],[200])
        self.assertEqual(b["previous"],a["active"])
        self.assertTrue((self.args.output/b["active"]/"home"/"weights").is_file())
        c=self.run_fixture()
        self.assertEqual(c["tokens"],126)
        self.assertFalse((self.args.output/a["active"]).exists())
    def test_duplicate_documents(self):
        self.run_fixture()
        self.data=self.data[:100]*2+self.data[200:]
        b=self.run_fixture()
        self.assertEqual(b["tokens"],42)
        self.assertEqual(b["cursors"],[200])
        c=self.run_fixture()
        self.assertEqual(c["tokens"],84)
    def test_review_required_and_configuration_stable(self):
        self.args.approve_sources=False
        with self.assertRaises(ValueError):self.run_fixture()
        self.args.approve_sources=True
        self.run_fixture()
        self.args.profile="nano"
        with self.assertRaisesRegex(ValueError,"changed"):self.run_fixture()
    def test_system_prompt_conversion(self):
        rows=list(examples([{"role":"system","content":"Be accurate."},{"role":"user","content":"What?"},
                            {"role":"assistant","content":"Answer."},{"role":"user","content":"Why?"},
                            {"role":"assistant","content":"Because."}]))
        self.assertEqual(len(rows),2)
        self.assertTrue(rows[0].startswith("<|system|>\\nBe accurate.<|end|>\\n<|user|>\\n"))
        self.assertIn("<|assistant|>\\nAnswer.<|end|>\\n<|user|>\\nWhy?",rows[1])
    def test_instruction_stream_deduplicates_and_bounds_length(self):
        rows=[{"messages":[{"role":"user","content":"hello"},{"role":"assistant","content":"hi"}]},
              {"messages":[{"role":"user","content":"hello"},{"role":"assistant","content":"duplicate"}]},
              {"messages":[{"role":"user","content":"long"},{"role":"assistant","content":"x"*300}]}]
        used=set()
        path=self.root/"pairs.tsv"
        self.assertEqual(collect(rows,path,10,128,used,10),1)
        self.assertEqual(collect(rows,path,10,128,used,10),0)
    def test_image_fails_without_model_before_import(self):
        with self.assertRaisesRegex(ValueError,"checkpoint"):
            generate(self.root/"missing","test",self.root/"out.png","cpu",20,512,42)

if __name__=="__main__":unittest.main()
