"""Workspace tools and the permission policy that guards them."""
import json
import os
import re
import time
from pathlib import Path

from ..util import atomic_write
from . import browse, index, sandbox

READ, WRITE, EXECUTE, NETWORK, DESTRUCTIVE = "read", "write", "execute", "network", "destructive"
PROTECTED = (".git", ".kestrel")
DESTRUCTIVE_PROGRAMS = {"rm", "rmdir", "del", "dd", "shred", "mkfs", "truncate", "format"}


class Permissions:
    """Reads are free. Everything else asks the approver unless its level was pre-approved.

    Destructive actions can never be pre-approved. With no approver, asking means no.
    """

    def __init__(self, approver=None, auto=()):
        if DESTRUCTIVE in auto:
            raise ValueError("destructive actions cannot be auto-approved")
        self.approver, self.auto = approver, {READ, *auto}

    def require(self, level, detail):
        if level in self.auto:
            return
        if self.approver is None or not self.approver(level, detail):
            raise PermissionError(f"{level} permission denied: {detail}")


class Workspace:
    def __init__(self, root, permissions, allow_unsandboxed=False):
        self.root = Path(root).resolve(strict=True)
        self.permissions = permissions
        self.allow_unsandboxed = allow_unsandboxed
        self.plan_steps = []

    def path(self, relative):
        target = (self.root / relative).resolve()
        if target != self.root and self.root not in target.parents:
            raise PermissionError(f"{relative} is outside the workspace")
        parts = target.relative_to(self.root).parts
        if any(part.lower() in PROTECTED for part in parts):
            raise PermissionError(f"{relative} is protected")
        return target

    def files(self, max_files=5000, max_bytes=400_000):
        count = 0
        for directory, dirs, names in os.walk(self.root):
            dirs[:] = sorted(d for d in dirs if d not in (*PROTECTED, "__pycache__", "node_modules", "target", ".venv"))
            for name in sorted(names):
                p = Path(directory, name)
                if p.is_symlink() or p.stat().st_size > max_bytes:
                    continue
                try:
                    text = p.read_text(encoding="utf-8")
                except (UnicodeDecodeError, OSError):
                    continue
                yield p.relative_to(self.root).as_posix(), text
                count += 1
                if count >= max_files:
                    return

    # --- read ---
    def list_files(self, pattern=""):
        return "\n".join(p for p, _ in self.files() if pattern in p)[:8000]

    def read_file(self, path, start=1, end=200):
        lines = self.path(path).read_text(encoding="utf-8").splitlines()
        return "\n".join(f"{i}: {lines[i - 1]}" for i in range(max(1, start), min(end, len(lines)) + 1))

    def grep(self, pattern):
        rx = re.compile(pattern)
        hits = [f"{p}:{n}: {line}" for p, text in self.files() for n, line in enumerate(text.splitlines(), 1) if rx.search(line)]
        return "\n".join(hits[:100]) or "no matches"

    def find_symbol(self, name):
        return json.dumps([s for s in index.symbols(self.files()) if s["name"] == name][:20])

    def search_code(self, query):
        return json.dumps(index.search(list(self.files()), query))

    # --- write ---
    def write_file(self, path, content):
        target = self.path(path)
        self.permissions.require(WRITE, f"write {path} ({len(content)} chars)")
        atomic_write(target, content.encode("utf-8"))
        return f"wrote {path}"

    def apply_edits(self, edits):
        """edits: [{path, old, new}]. All are validated before any file changes."""
        updated = {}
        for edit in edits:
            target = self.path(edit["path"])
            text = updated.get(target)
            if text is None:
                text = target.read_bytes().decode("utf-8")
            found = text.count(edit["old"]) if edit["old"] else 0
            if found != 1:
                raise ValueError(f"{edit['path']}: old text must occur exactly once, found {found}")
            updated[target] = text.replace(edit["old"], edit["new"], 1)
        self.permissions.require(WRITE, "edit " + ", ".join(sorted({e["path"] for e in edits})))
        originals = {t: t.read_bytes() for t in updated}
        try:
            for target, text in updated.items():
                atomic_write(target, text.encode("utf-8"))
        except OSError:
            for target, data in originals.items():
                atomic_write(target, data)
            raise
        return f"applied {len(edits)} edit(s)"

    def edit_file(self, path, old, new):
        return self.apply_edits([{"path": path, "old": old, "new": new}])

    def delete_file(self, path):
        """Moves the file to .kestrel/trash so it can be recovered."""
        target = self.path(path)
        if not target.is_file():
            raise ValueError(f"{path} is not a file")
        self.permissions.require(DESTRUCTIVE, f"delete {path}")
        trash = self.root / ".kestrel" / "trash" / f"{time.time_ns()}-{target.name}"
        trash.parent.mkdir(parents=True, exist_ok=True)
        os.replace(target, trash)
        return f"moved {path} to {trash.relative_to(self.root).as_posix()}"

    # --- execute ---
    def _run(self, argv, timeout=60, read_only=PROTECTED):
        result = sandbox.run(argv, self.root, timeout=timeout, allow_unsandboxed=self.allow_unsandboxed, read_only=read_only)
        status = "timed out" if result.timed_out else f"exit {result.exit_code}"
        note = "" if result.isolated else " (NOT sandboxed)"
        return f"{status}{note}\n{result.output[-6000:]}"

    def run_command(self, argv, timeout=60):
        if not isinstance(argv, list) or not argv or not all(isinstance(a, str) for a in argv):
            raise ValueError("argv must be a non-empty list of strings")
        program = Path(argv[0]).name.lower().removesuffix(".exe")
        level = DESTRUCTIVE if program in DESTRUCTIVE_PROGRAMS or program == "git" else EXECUTE
        self.permissions.require(level, f"run {argv}")
        return self._run(argv, min(max(int(timeout), 1), 600))

    def run_tests(self, path="."):
        self.path(path)
        if path.startswith("-"):
            raise ValueError("path must not be an option")
        self.permissions.require(EXECUTE, f"run tests in {path}")
        return self._run([sandbox.python(), "-m", "pytest", "-q", "-p", "no:cacheprovider", path], 300)

    def _git(self, *args, write=False):
        # Git also runs sandboxed: repository configuration can name programs to execute.
        base = ["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
                "-c", "user.name=Veyra Kestrel agent", "-c", "user.email=agent@localhost"]
        return self._run([*base, *args], read_only=() if write else PROTECTED)

    def git_status(self):
        return self._git("status", "--short")

    def git_diff(self):
        return self._git("diff", "--no-ext-diff", "--no-textconv")

    def git_commit(self, message, paths):
        for p in paths:
            self.path(p)
        if not paths or not message.strip():
            raise ValueError("commit needs a message and explicit paths")
        self.permissions.require(WRITE, f"commit {paths}: {message}")
        added = self._git("add", "--", *paths, write=True)
        if not added.startswith("exit 0"):
            return added
        return self._git("commit", "-m", message, "--", *paths, write=True)

    # --- network ---
    def fetch_url(self, url):
        self.permissions.require(NETWORK, f"fetch {url}")
        return json.dumps(browse.fetch(url), ensure_ascii=False)

    # --- planning and memory ---
    def plan(self, steps):
        self.plan_steps = [str(s) for s in steps][:20]
        return "\n".join(f"{i}. {s}" for i, s in enumerate(self.plan_steps, 1))

    def _memory_path(self):
        path = self.root / ".kestrel" / "memory.jsonl"
        if path.parent.is_symlink() or path.is_symlink():
            raise PermissionError("memory path must not be a symlink")
        return path

    def remember(self, note):
        self.permissions.require(WRITE, f"remember: {note[:80]}")
        path = self._memory_path()
        path.parent.mkdir(exist_ok=True)
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps({"note": note, "time": int(time.time())}) + "\n")
        return "saved"

    def recall(self, query):
        path = self._memory_path()
        if not path.exists():
            return "no memories"
        notes = [json.loads(line)["note"] for line in path.read_text(encoding="utf-8").splitlines() if line]
        ranked = index.bm25([index.words(n) for n in notes], query)
        return "\n".join(notes[i] for _, i in ranked) or "no matches"


TOOLS = ("list_files", "read_file", "grep", "find_symbol", "search_code", "write_file", "apply_edits", "edit_file",
         "delete_file", "run_command", "run_tests", "git_status", "git_diff", "git_commit", "fetch_url", "plan",
         "remember", "recall")
