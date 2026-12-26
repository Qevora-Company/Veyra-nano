"""Package a tested Windows x64 model and runtime only after behavioral gates pass."""
import argparse
import hashlib
import json
import os
import shutil
import struct
import subprocess
import tempfile
import zipfile
from pathlib import Path
try:
    from .evaluate_behavior import evaluate
except ImportError:
    from evaluate_behavior import evaluate

REQUIRED=("tokenizers/bpe.bin","models/instructions.latest.bpk","models/instructions-config.txt")
BASE=("models/nano.latest.bpk","models/nano-config.txt")
def windows_x64(path):
    with path.open("rb") as f:
        if f.read(2)!=b"MZ":return False
        f.seek(0x3c)
        offset=f.read(4)
        if len(offset)!=4:return False
        f.seek(struct.unpack("<I",offset)[0])
        return f.read(6)==b"PE\0\0\x64\x86"

def filehash(path):
    with path.open("rb") as stream:return hashlib.file_digest(stream,"sha256").hexdigest()

def checksums(root):
    return {p.relative_to(root).as_posix():filehash(p)
            for p in sorted(root.rglob("*")) if p.is_file()}

def quality_gate(report,min_cases,min_accuracy,min_category_cases):
    if report["total"]<min_cases or report["accuracy"]<min_accuracy:
        raise ValueError("Insufficient scored cases or overall accuracy")
    required={"reasoning","typo","context","conversation"}
    for category in required:
        value=report["categories"].get(category)
        if not value or value["total"]<min_category_cases or value["correct"]/value["total"]<min_accuracy:
            raise ValueError(f"Missing or failing required {category} benchmark")

def package(exe,home,benchmark,output,min_accuracy=0.75,min_cases=100,min_category_cases=10):
    exe,home,benchmark,output=(p.resolve() for p in (exe,home,benchmark,output))
    if os.name!="nt":raise RuntimeError("Run packaging on Windows to test the exact Windows executable")
    if not windows_x64(exe):raise ValueError("Executable must be Windows PE x64")
    if output.exists() or output.suffix.lower()!=".zip":raise ValueError("Output must be a new ZIP")
    if not all((home/p).is_file() and (home/p).stat().st_size>0 for p in REQUIRED):
        raise ValueError("Trained instruction checkpoint and tokenizer required")
    if min_cases<100 or min_category_cases<10 or not 0.75<=min_accuracy<=1:
        raise ValueError("Release gate minimum is 100 cases, 10 per required category, 75% accuracy")
    output.parent.mkdir(parents=True,exist_ok=True)
    repo=Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory(prefix=".veyra-release-",dir=output.parent) as tmp:
        root=Path(tmp)/"Veyra"
        root.mkdir()
        portable=root/"Veyra.exe"
        shutil.copy2(exe,portable)
        data=root/"veyra-data"
        for rel in (*REQUIRED,*BASE):
            if (home/rel).is_file():
                dest=data/rel
                dest.parent.mkdir(parents=True,exist_ok=True)
                shutil.copy2(home/rel,dest)
        env=os.environ.copy()
        env.pop("VEYRA_HOME",None)
        env["VEYRA_BACKEND"]="cpu"
        for args in (["--version"],["burn-check"],["status"]):
            subprocess.run([str(portable),*args],cwd=root,env=env,check=True)
        # Evaluate the exact staged executable and checkpoint, not source code or a different model.
        report=evaluate(portable,data,benchmark,backend="cpu")
        quality_gate(report,min_cases,min_accuracy,min_category_cases)
        # Keep benchmark questions private: only aggregate metrics are published.
        summary={k:v for k,v in report.items() if k!="results"}
        (root/"evaluation.json").write_text(json.dumps(summary,indent=2),encoding="utf-8")
        shutil.copytree(repo/"scripts",root/"scripts",ignore=shutil.ignore_patterns("__pycache__","*.pyc","test_*.py"))
        shutil.copytree(repo/"docs",root/"docs")
        shutil.copytree(repo/"examples",root/"examples")
        shutil.copy2(repo/"README.md",root/"README.md")
        # Do not include user conversations, memory, datasets, browser cookies or API keys.
        for name in ("conversations","memory","datasets","workspace","browser"):
            shutil.rmtree(data/name,ignore_errors=True)
        (root/"SHA256.json").write_text(json.dumps(checksums(root),indent=2),encoding="utf-8")
        archive=Path(tmp)/"release.zip"
        with zipfile.ZipFile(archive,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=3) as z:
            for p in sorted(root.rglob("*")):
                if p.is_file():z.write(p,p.relative_to(root))
        if output.exists():raise FileExistsError(output)
        archive.rename(output)
    return summary

def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("exe","home","benchmark","output"):p.add_argument(name,type=Path)
    p.add_argument("--min-accuracy",type=float,default=0.75)
    p.add_argument("--min-cases",type=int,default=100)
    p.add_argument("--min-category-cases",type=int,default=10)
    a=p.parse_args()
    print(json.dumps(package(a.exe,a.home,a.benchmark,a.output,a.min_accuracy,a.min_cases,a.min_category_cases),indent=2))
if __name__=="__main__":main()
