import json
import os
import subprocess

import pytest

from kestrel.agent import browse, sandbox
from kestrel.agent.loop import Agent
from kestrel.agent.tools import DESTRUCTIVE, EXECUTE, WRITE, Permissions, Workspace
from kestrel.evaluate import run_program
from kestrel.synth import tool_call

needs_sandbox = pytest.mark.skipif(not sandbox.isolation_available(), reason="no namespace isolation on this OS")


posix_only = pytest.mark.skipif(os.name == "nt", reason="creating symlinks needs extra privileges on Windows")


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "repo"
    root.mkdir()
    (root / "calc.py").write_text("def add(a, b):\n    return a - b\n")
    (root / "test_calc.py").write_text("from calc import add\n\ndef test_add():\n    assert add(2, 3) == 5\n")
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    subprocess.run(["git", "add", "."], cwd=root, check=True)
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], cwd=root, check=True)
    return root


def workspace(root, auto=(WRITE, EXECUTE), approver=None):
    return Workspace(root, Permissions(approver, auto))


def test_default_is_deny_and_destructive_is_never_automatic(repo):
    ws = Workspace(repo, Permissions())
    assert "add" in ws.read_file("calc.py")
    for action in (lambda: ws.write_file("x", "y"), lambda: ws.run_command(["true"]),
                   lambda: ws.delete_file("calc.py"), lambda: ws.fetch_url("https://example.com")):
        with pytest.raises(PermissionError):
            action()
    with pytest.raises(ValueError):
        Permissions(auto=(DESTRUCTIVE,))
    with pytest.raises(PermissionError):
        workspace(repo).run_command(["git", "push"])


@posix_only
def test_paths_cannot_escape_or_touch_protected_directories(repo, tmp_path):
    ws = workspace(repo)
    os.symlink(tmp_path, repo / "link")
    for bad in ["../x", "/etc/passwd", "link/x", ".git/config", ".GIT/hooks/pre-commit", ".kestrel/memory.jsonl"]:
        with pytest.raises(PermissionError):
            ws.write_file(bad, "x")


def test_multi_file_edit_is_all_or_nothing(repo):
    ws = workspace(repo)
    before = (repo / "calc.py").read_text()
    with pytest.raises(ValueError):
        ws.apply_edits([{"path": "calc.py", "old": "a - b", "new": "a + b"}, {"path": "test_calc.py", "old": "nope", "new": ""}])
    assert (repo / "calc.py").read_text() == before


def test_search_symbols_and_memory(repo):
    ws = workspace(repo)
    assert json.loads(ws.find_symbol("add"))[0]["line"] == 1
    assert json.loads(ws.search_code("test add"))[0]["path"] == "test_calc.py"
    ws.remember("The calculator lives in calc.py")
    assert "calc.py" in ws.recall("where is the calculator")


def test_delete_is_approved_and_recoverable(repo):
    ws = workspace(repo, approver=lambda level, detail: level == DESTRUCTIVE)
    ws.delete_file("calc.py")
    assert not (repo / "calc.py").exists()
    assert len(list((repo / ".kestrel" / "trash").iterdir())) == 1


@needs_sandbox
def test_agent_fixes_a_bug_tests_it_and_commits(repo):
    """The planner here is a fixed script standing in for a capable model; the tools are real."""
    script = iter([
        tool_call("plan", steps=["run tests", "fix", "verify", "commit"]),
        tool_call("run_tests"),
        tool_call("edit_file", path="calc.py", old="missing", new="x"),
        tool_call("edit_file", path="calc.py", old="a - b", new="a + b"),
        tool_call("run_tests"),
        tool_call("git_commit", message="Fix add", paths=["calc.py"]),
        "Done.",
    ])
    events = list(Agent(workspace(repo), lambda messages: next(script)).run("fix the failing test"))
    results = [e for e in events if e["type"] == "tool"]
    assert "exit 1" in results[1]["content"]
    assert not results[2]["ok"]
    assert results[4]["content"].startswith("exit 0"), results[4]["content"]
    assert results[5]["content"].startswith("exit 0"), results[5]["content"]
    log = subprocess.run(["git", "log", "--oneline"], cwd=repo, capture_output=True, text=True).stdout
    assert "Fix add" in log
    assert events[-1] == {"type": "end", "outcome": "answered"}
    assert (repo / ".kestrel" / "trajectories.jsonl").exists()


def test_agent_stops_on_repeated_failures(repo):
    events = list(Agent(workspace(repo), lambda m: tool_call("nope")).run("x"))
    assert events[-1]["outcome"] == "too_many_failures"


@needs_sandbox
def test_sandbox_blocks_network_outside_writes_secrets_and_remounts(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "not-a-real-key")
    ws = tmp_path / "ws"
    ws.mkdir()
    (ws / ".git").mkdir()
    (tmp_path / "outside").write_text("secret")
    probe = f'''
import os, socket, subprocess
def attempt(name, fn):
    try:
        fn(); print(name, "ALLOWED")
    except Exception:
        print(name, "blocked")
attempt("network", lambda: socket.create_connection(("1.1.1.1", 443), 2))
attempt("outside-read", lambda: open({str(tmp_path / "outside")!r}).read())
attempt("system-write", lambda: open("/usr/kestrel-probe", "w"))
subprocess.run(["mount", "-o", "remount,rw", "/"], capture_output=True)
attempt("after-remount", lambda: open("/usr/kestrel-probe", "w"))
attempt("git-write", lambda: open(".git/config", "w"))
attempt("workspace", lambda: open("made.txt", "w").write("ok"))
print("key", os.environ.get("OPENROUTER_API_KEY"))
'''
    result = sandbox.run(["python3", "-c", probe], ws, read_only=(".git",))
    for name in ("network", "outside-read", "system-write", "after-remount", "git-write"):
        assert f"{name} blocked" in result.output, result.output
    assert "workspace ALLOWED" in result.output and "key None" in result.output
    assert (ws / "made.txt").read_text() == "ok"


@needs_sandbox
def test_sandbox_timeout_and_program_scoring(tmp_path):
    assert sandbox.run(["sleep", "30"], tmp_path, timeout=1).timed_out
    assert run_program("assert 1 + 1 == 2\n")
    assert not run_program("assert 1 + 1 == 3\n")


def test_without_isolation_execution_is_refused(tmp_path, monkeypatch):
    monkeypatch.setattr(sandbox, "isolation_available", lambda: False)
    with pytest.raises(PermissionError):
        sandbox.run(["true"], tmp_path)


@pytest.mark.parametrize("url,address", [("http://example.com", "93.184.216.34"), ("https://localhost", "127.0.0.1"),
                                         ("https://metadata", "169.254.169.254"), ("https://lan", "192.168.1.5")])
def test_browser_blocks_unsafe_targets(url, address):
    with pytest.raises(PermissionError):
        browse.check_url(url, resolve=lambda host, port: [(0, 0, 0, "", (address, port))])
