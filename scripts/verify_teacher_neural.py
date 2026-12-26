"""CI-only tiny real neural teacher-learning integration, not an intelligence benchmark."""
import argparse
import json
import os
import subprocess
import shutil
import tempfile
from pathlib import Path
try:
    from .learn_teacher import learn, digest
except ImportError:
    from learn_teacher import learn, digest

def smoke(exe, export=None):
    exe=exe.resolve()
    # Fix compute size to exercise checkpoint/training paths even on CI CPUs.
    os.environ.update({"VEYRA_BACKEND":"cpu","VEYRA_WIDTH":"16","VEYRA_FF":"32",
                       "VEYRA_HEADS":"4","VEYRA_LAYERS":"1","VEYRA_CONTEXT":"128",
                       "VEYRA_DROPOUT":"0","VEYRA_PROFILE":"smoke"})
    os.environ.pop("VEYRA_RESUME_WEIGHTS",None)
    os.environ.pop("VEYRA_RESUME_INSTRUCTIONS",None)
    with tempfile.TemporaryDirectory(prefix="veyra-neural-") as temp:
        root=Path(temp)
        home=root/"live"
        corpus=root/"pretrain.txt"
        corpus.write_text("Rain falls from clouds. Water fills rivers. Birds fly.\n"*3,encoding="utf-8")
        val=root/"val.txt"
        val.write_text("Fish swim through water. Clouds carry droplets.\n",encoding="utf-8")
        env=dict(os.environ,VEYRA_HOME=str(home))
        for args in (["tokenizer-train",str(corpus),"16"],
                     ["train-transformer",str(corpus),"1","16",str(val)]):
            subprocess.run([str(exe),*args],env=env,check=True)
        teacher=root/"teacher.jsonl"
        rows=[{"prompt":f"What is {i} + 2?","answer":str(i+2),"approved":True,
               "verification":"exact-integer-v1","source":"CI deterministic test fixture"}
              for i in range(30)]
        teacher.write_text("".join(json.dumps(r)+"\n" for r in rows),encoding="utf-8")
        retention=root/"retention.tsv"
        retention.write_text("Where do fish swim?\tWater.\n",encoding="utf-8")
        checkpoint=home/"models/nano.latest.bpk"
        before=digest(checkpoint)
        candidate=root/"candidate"
        try:
            report=learn(exe,home,teacher,candidate,retention,epochs=1,lr=0.001)
            assert report["accepted"] and digest(candidate/"models/instructions.latest.bpk")==report["candidate_sha256"]
        except RuntimeError as error:
            if not str(error).startswith("Candidate rejected;"):
                raise
            report=json.loads((root/"candidate.rejected.json").read_text(encoding="utf-8"))
            assert not report["accepted"] and not candidate.exists()
        assert digest(checkpoint)==before
        assert not (home/"models/instructions.latest.bpk").exists()
        assert report["candidate_sha256"]!=before
        assert report["baseline"]["teacher"]["examples"]>0
        assert report["candidate"]["retention"]["examples"]>0
        print(json.dumps(report,indent=2))
        print("Real teacher neural update, held-out evaluation and isolation verified; tiny fixture only.")
        if export is not None:
            # This is intentionally not a production model; keep smoke weights
            # outside the default veyra-data so nobody mistakes them for a release.
            export=export.resolve()
            export.mkdir(parents=True,exist_ok=False)
            source=candidate if report["accepted"] else home
            smoke_data=export/"smoke-data"
            for dirname in ("models","tokenizers"):
                shutil.copytree(source/dirname,smoke_data/dirname)
            shutil.copy2(exe,export/"Veyra.exe")
            repo=Path(__file__).resolve().parents[1]
            for dirname in ("scripts","examples","docs"):
                shutil.copytree(repo/dirname,export/dirname,ignore=shutil.ignore_patterns("__pycache__","*.pyc"))
            (export/"smoke-evaluation.json").write_text(json.dumps(report,indent=2),encoding="utf-8")
            (export/"README-SMOKE.txt").write_text(
                "DEVELOPMENT SMOKE BUILD ONLY — NOT A CAPABLE TRAINED AI.\n"
                "The tiny checkpoint verifies real gradient updates and checkpoint loading; it is NOT trained for useful conversation.\n"
                "PowerShell: $env:VEYRA_HOME = (Join-Path $PWD 'smoke-data')\n"
                "Then: .\\Veyra.exe chat\n"
                "Optional Windows voice: /voice on and /listen.\n"
                "For actual local training choose a fresh VEYRA_HOME and follow docs/nano-training.md.\n"
                "Website trainer: .\\Veyra.exe teacher-web deepseek examples/website-teacher-prompts.jsonl teacher.jsonl --allow-provider-training\n",
                encoding="utf-8")

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe",type=Path)
    parser.add_argument("--export",type=Path)
    args=parser.parse_args()
    smoke(args.exe,args.export)
