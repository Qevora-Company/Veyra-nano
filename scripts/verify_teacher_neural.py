"""CI-only tiny real neural teacher-learning integration, not an intelligence benchmark."""
import argparse
import json
import os
import subprocess
import shutil
import tempfile
import sys
from pathlib import Path
try:
    from .learn_teacher import learn, digest
    from .package_portable import windows_x64, checksums
    from .teacher_auto import cycle, state_dir
except ImportError:
    from learn_teacher import learn, digest
    from package_portable import windows_x64, checksums
    from teacher_auto import cycle, state_dir

def safe_console_text(value, encoding=None):
    """Make captured UTF-8 child output printable on legacy Windows consoles."""
    encoding = encoding or getattr(sys.stdout, "encoding", None) or "utf-8"
    return str(value).encode(encoding, errors="backslashreplace").decode(encoding)


def verify_api(exe,env):
    import socket
    import time
    import urllib.request
    import urllib.error
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    key="ci-test-key-unique-0001"
    server=subprocess.Popen([str(exe),"serve",str(port)],
                            env=dict(env,VEYRA_API_KEY=key),stdout=subprocess.DEVNULL)
    base=f"http://127.0.0.1:{port}"
    def req(route,body=None,authorized=True):
        headers={"Authorization":f"Bearer {key}"} if authorized else {}
        if body is not None:headers["Content-Type"]="application/json"
        with urllib.request.urlopen(urllib.request.Request(base+route,
              data=json.dumps(body).encode() if body is not None else None,headers=headers),timeout=20) as r:
            return json.load(r)
    try:
        for _ in range(100):
            if server.poll() is not None:raise RuntimeError("Local API failed to start")
            try:
                assert req("/health")["status"]=="ready"
                break
            except (OSError,urllib.error.URLError):time.sleep(0.1)
        else:raise RuntimeError("Local API startup timeout")
        try:
            req("/health",authorized=False)
            raise AssertionError("Unauthenticated request was accepted")
        except urllib.error.HTTPError as e:assert e.code==401
        result=req("/v1/chat/completions",{"model":"veyra-nano","messages":[
            {"role":"system","content":"Be brief."},{"role":"user","content":"Rain?"}],"max_tokens":4})
        assert result["usage"]["completion_tokens"]>0
        assert isinstance(result["choices"][0]["message"]["content"],str)
        assert req("/v1/models")["data"][0]["id"]=="veyra-nano"
        print("Authenticated local neural API verified")
    finally:
        server.terminate()
        server.wait(timeout=10)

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
        verify_api(exe,env)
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
        # CI-only synthetic website export; no website access or scraping.
        inbox=root/"reviewed-inbox";inbox.mkdir()
        batch=inbox/"fixture.jsonl"
        batch.write_text("".join(json.dumps(dict(row,source="website:deepseek"))+"\n" for row in rows),encoding="utf-8")
        benchmark=root/"behavior.jsonl"
        benchmark.write_text(json.dumps({"category":"conversation","turns":["What flies in the sky?"],
            "expected":[["Birds"] ]})+"\n",encoding="utf-8")
        accepted=cycle(exe,home,inbox,retention,benchmark,min_new=16,epochs=1,lr=0.001)
        assert isinstance(accepted,bool)
        state=json.loads((state_dir(home)/"state.json").read_text(encoding="utf-8"))
        assert len(state["seen"])==30 and bool(state["active"])==accepted
        assert digest(checkpoint)==before
        assert cycle(exe,home,inbox,retention,benchmark,min_new=16,epochs=1,lr=0.001) is None
        if accepted:
            status=subprocess.run([str(exe),"status"],env=env,check=True,capture_output=True,text=True,encoding="utf-8")
            assert "Accepted teacher checkpoint:" in status.stdout
            out=subprocess.run([str(exe),"ask","What flies in the sky?"],env=env,check=True,capture_output=True,text=True,encoding="utf-8")
            assert len(json.loads(out.stdout)["answers"])==1
        print("Real automatic teacher cycle, deduplication, checkpoint selection and rollback gate verified.")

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
            (smoke_data/"model-status.json").write_text(json.dumps({
                "quality":"smoke", "note":"Tiny CI fixture; not trained for useful conversation."
            },indent=2),encoding="utf-8")
            portable=export/"Veyra.exe"
            if os.name=="nt" and not windows_x64(portable):
                raise RuntimeError("Packaged executable is not Windows x64")
            # Verify the staged executable and explicit demo menu, from an
            # unrelated working directory, with no pre-existing trained model.
            fresh_home=root/"portable-empty"
            portable_env=dict(env,VEYRA_HOME=str(fresh_home),NO_COLOR="1")
            def run_portable(args, text=None):
                result=subprocess.run([str(portable),*args],cwd=root,env=portable_env,
                    input=text,text=True,encoding="utf-8",capture_output=True,check=True,timeout=120)
                print(safe_console_text(result.stdout))
                assert "\x1b" not in result.stdout
                return result.stdout
            assert "0.1.0" in run_portable(["--version"])
            assert "Interactive launcher" in run_portable(["--help"])
            assert "No trained checkpoint installed" in run_portable(["status"])
            assert "Burn autodiff OK" in run_portable(["burn-check"])
            menu=run_portable(["menu"],"3\n2\n/help\n/status\nHello!\n/exit\n5\n0\n")
            assert "DEVELOPMENT SMOKE" in menu and "Veyra:" in menu
            assert "/correct" in menu and "Training instructions:" in menu
            assert not (fresh_home/"models/nano.latest.bpk").exists()
            # Remove CI chat data from shipped demo.
            for name in ("conversations","memory","datasets","workspace","browser","knowledge"):
                shutil.rmtree(smoke_data/name,ignore_errors=True)
            (export/"README-SMOKE.txt").write_text(
                "VEYRA NANO 0.1.0 | QEVORA | DEVELOPMENT BUILD\n"
                "This is not a capable trained assistant. The tiny checkpoint verifies real neural updates and loading.\n"
                "Extract the entire ZIP to any folder. Double-click Veyra.exe to open its terminal menu.\n"
                "Choose 2 to try the smoke model. Choose 1 when trained weights are installed in veyra-data.\n"
                "Use /help in chat, /voice on and /listen for optional Windows voice, /exit to return to menu.\n"
                "Choose 4 for a permitted website-teacher session (no API key).\n"
                "Choose 5 or read docs/nano-training.md to train a real model.\n"
                "To choose a custom data folder, set VEYRA_HOME before launching Veyra.exe.\n",
                encoding="utf-8")
            (export/"SHA256.json").write_text(json.dumps(checksums(export),indent=2),encoding="utf-8")
            print("Packaged Windows console and explicit smoke menu verified.")

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("exe",type=Path)
    parser.add_argument("--export",type=Path)
    args=parser.parse_args()
    smoke(args.exe,args.export)
