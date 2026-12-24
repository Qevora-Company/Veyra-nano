"""Run untrusted commands with isolation where the OS provides it, and fail closed otherwise.

Linux with unprivileged namespaces:
  * no network, private process tree
  * filesystem read-only except the workspace and a private /tmp
  * /home, /root and /dev/shm hidden behind empty tmpfs mounts
  * chosen workspace entries (the agent uses .git and .kestrel) mounted read-only
  * second user namespace so the command cannot undo those mounts
  * CPU, memory, file-size and wall-clock limits; scrubbed environment
Files elsewhere (for example /etc) remain readable. This is not a virtual machine.

Windows and macOS have no isolation here, so running requires allow_unsandboxed=True.
"""
import functools
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

SETUP = r'''
set -e
ws=$1; protect=$2; shift 2
mount --make-rprivate /
mount -t tmpfs tmpfs /mnt
mkdir /mnt/ws
mount --bind "$ws" /mnt/ws
for d in /tmp /root /home /dev/shm; do if [ -d "$d" ]; then mount -t tmpfs tmpfs "$d"; fi; done
mkdir -p "$ws"
mount --bind /mnt/ws "$ws"
for d in $protect; do
  if [ -e "$ws/$d" ]; then mount --bind "$ws/$d" "$ws/$d"; mount -o remount,bind,ro "$ws/$d"; fi
done
mount -o remount,bind,ro /
awk '$2 ~ "^/sys(/|$)" {print $2}' /proc/mounts | while read -r m; do mount -o remount,bind,ro "$m" 2>/dev/null || true; done
cd "$ws"
exec unshare --user --map-user=65534 --map-group=65534 -- "$@"
'''
OUTER = ["unshare", "--user", "--map-root-user", "--mount", "--net", "--pid", "--fork", "--mount-proc", "--kill-child"]


@dataclass
class Result:
    exit_code: int
    output: str
    timed_out: bool = False
    isolated: bool = True


@functools.cache
def isolation_available():
    if not sys.platform.startswith("linux") or not shutil.which("unshare"):
        return False
    with tempfile.TemporaryDirectory() as d:
        try:
            probe = subprocess.run([*OUTER, "sh", "-c", SETUP, "sh", os.path.realpath(d), "", "true"],
                                   capture_output=True, timeout=20)
        except (OSError, subprocess.TimeoutExpired):
            return False
    return probe.returncode == 0


def python():
    """Interpreter to run inside run(): the system one when isolated (home directories are hidden)."""
    return "python3" if isolation_available() else sys.executable


def _limits(cpu_seconds, memory_bytes):
    import resource

    def apply():
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
        resource.setrlimit(resource.RLIMIT_AS, (memory_bytes, memory_bytes))
        resource.setrlimit(resource.RLIMIT_FSIZE, (64 << 20, 64 << 20))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

    return apply


def run(argv, workspace, timeout=30, memory_bytes=2 << 30, allow_unsandboxed=False, max_output=20_000,
        read_only=()):
    """argv is a list; no shell interprets it. read_only names workspace entries the command may not change."""
    if not argv or not all(isinstance(a, str) for a in argv):
        raise ValueError("argv must be a non-empty list of strings")
    workspace = os.path.realpath(workspace)
    isolated = isolation_available()
    if not isolated and not allow_unsandboxed:
        raise PermissionError("no OS isolation available on this machine; pass allow_unsandboxed=True to run anyway")
    env = {"PATH": os.environ.get("PATH", os.defpath), "HOME": "/tmp" if isolated else workspace,
           "LANG": "C.UTF-8", "PYTHONDONTWRITEBYTECODE": "1"}
    if os.name == "nt":
        env.update({k: os.environ[k] for k in ("SYSTEMROOT", "TEMP", "TMP") if k in os.environ})
    command = [*OUTER, "sh", "-c", SETUP, "sh", workspace, " ".join(read_only), *argv] if isolated else list(argv)
    options = {}
    if os.name == "posix":
        options = {"start_new_session": True, "preexec_fn": _limits(int(timeout) + 1, memory_bytes)}
    with tempfile.TemporaryFile() as sink:
        process = subprocess.Popen(command, cwd=workspace, env=env, stdin=subprocess.DEVNULL,
                                   stdout=sink, stderr=subprocess.STDOUT, **options)
        timed_out = False
        try:
            process.wait(timeout)
        except subprocess.TimeoutExpired:
            timed_out = True
            if os.name == "posix":
                os.killpg(process.pid, signal.SIGKILL)
            else:
                process.kill()
            process.wait()
        size = sink.seek(0, os.SEEK_END)
        sink.seek(max(0, size - max_output))
        output = sink.read().decode("utf-8", errors="replace")
    return Result(process.returncode, output, timed_out, isolated)
