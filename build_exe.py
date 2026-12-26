"""Builds dist/Kestrel with Kestrel.exe. Run on Windows: pip install pyinstaller, then python build_exe.py"""
import os
import shutil
from pathlib import Path

import PyInstaller.__main__

from kestrel.data import stdlib_files

PyInstaller.__main__.run(["kestrel_app.py", "--name", "Kestrel", "--onedir", "--console", "--noconfirm", "--clean",
                          "--add-data", f"kestrel/ui.html{os.pathsep}kestrel"])
out = Path("dist", "Kestrel")
shutil.copytree("checkpoints", out / "checkpoints", dirs_exist_ok=True)
shutil.copy("websites.txt", out)
shutil.copy("README.md", out)
# Double-click files for Kestrel Q. The API one starts again if it stops.
(out / "Kestrel-Q-chat.bat").write_bytes(b'@echo off\r\ncd /d "%~dp0"\r\nKestrel.exe q\r\npause\r\n')
(out / "Kestrel-Q-api.bat").write_bytes(b'@echo off\r\ncd /d "%~dp0"\r\n:again\r\nKestrel.exe q-api\r\n'
                                        b'timeout /t 10\r\ngoto again\r\n')
# The starter material is Python's own source code, which is not readable inside a built program.
starter = out / "starter"
starter.mkdir(exist_ok=True)
count = 0
for _, _, _, path in stdlib_files():
    try:
        (starter / f"{count:04}.txt").write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
        count += 1
    except (UnicodeDecodeError, OSError):
        continue
    if count >= 500:
        break
print(f"built {out} with {count} starter files")
