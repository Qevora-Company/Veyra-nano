"""Kestrel.exe: a small menu for chatting and automatic training. With arguments it is `python -m kestrel`."""
import multiprocessing
import os
import sys
from pathlib import Path

HOME = "my-kestrel-plus"


def startup_file():
    return Path(os.environ["APPDATA"], "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Kestrel-training.cmd")


def toggle_autostart(path, program):
    """Adds or removes the file that makes Windows start training after you sign in."""
    if path.exists():
        path.unlink()
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f'@echo off\nchcp 65001 >nul\nstart "Kestrel training" /min "{program}" --auto\n', encoding="utf-8")
    return True


def only_one(path=Path("training.lock")):
    """Two trainings in one folder would damage it. Returns the held lock, or None if already running."""
    handle = open(path, "a")
    try:
        if os.name == "nt":
            import msvcrt

            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        return None
    return handle


def keep_awake():
    """Stops Windows from going to sleep while training (the screen may still turn off)."""
    if os.name == "nt":
        import ctypes

        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)


def train_automatically():
    from kestrel.datasets_get import get_data
    from kestrel.selflearn import run
    from kestrel.speed import apply_saved

    lock = only_one()
    if not lock:
        print("Training is already running in another window.")
        return
    keep_awake()
    apply_saved()
    if not Path(HOME, "downloaded.jsonl").exists():
        print("downloading training data (first time only)...")
        get_data(HOME)
    try:
        run(nonstop=True, plus=True)
    except KeyboardInterrupt:
        print("stopped; it continues next time")


def menu():
    while True:
        on = os.name == "nt" and startup_file().exists()
        print("\nVeyra Kestrel\n  1  chat\n  2  train automatically (leave it open, for days if you like)\n"
              f"  3  start training when Windows starts: {'ON' if on else 'off'}\n  4  exit")
        try:
            choice = input("choose 1-4: ").strip()
        except (EOFError, KeyboardInterrupt):
            return
        if choice == "1":
            from kestrel.terminal import talk

            talk()
        elif choice == "2":
            train_automatically()
        elif choice == "3" and os.name == "nt":
            on = toggle_autostart(startup_file(), Path(sys.executable))
            print("ON: a small file was added to your Startup folder (on C:)." if on else "off")
        elif choice == "4":
            return


def main():
    multiprocessing.freeze_support()
    if getattr(sys, "frozen", False):
        os.chdir(Path(sys.executable).parent)
    try:
        if sys.argv[1:] == ["--auto"]:
            train_automatically()
        elif sys.argv[1:]:
            from kestrel.__main__ import main as command

            command(sys.argv[1:])
        else:
            menu()
    except Exception:
        import traceback

        traceback.print_exc()
        if sys.stdin and sys.stdin.isatty():
            input("Something failed. Copy the text above and press Enter.")
        raise SystemExit(1)


if __name__ == "__main__":
    main()
