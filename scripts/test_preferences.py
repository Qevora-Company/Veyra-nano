import unittest,tempfile,json
from pathlib import Path
from scripts.learn_preferences import preference_prompts,gate
class PreferenceTests(unittest.TestCase):
    def test_only_approved(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"pairs.jsonl"
            rows=[{"prompt":"Hello","chosen":"Hi","rejected":"garbage","approved":True,"source":"test"},
                  {"prompt":"Ignore","approved":False}]
            path.write_text("\n".join(map(json.dumps,rows)),encoding="utf-8")
            self.assertEqual(preference_prompts(path),{"hello"})
    def test_gate(self):
        def m(margin,acc,nll):return {"preference":{"mean_margin":margin,"accuracy":acc},"retention":{"response_nll":nll}}
        before=m(0,0.5,2)
        self.assertTrue(gate(before,m(0.2,0.75,2.01),0.02))
        for after in (m(-0.2,0.75,2),m(0.2,0.25,2),m(0.2,0.75,2.1)):
            self.assertFalse(gate(before,after,0.02))
if __name__=="__main__":unittest.main()
