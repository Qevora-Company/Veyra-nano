"""Install a user-authorized Chromium distribution onto the selected data drive.

Uses Playwright's normal package/browser installer. No teacher API is used;
no website credentials are requested or stored by the installer.
"""
import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

def portable_relative(browser_root,exe):
    root=browser_root.resolve()
    path=exe.resolve()
    relative=path.relative_to(root)
    if not path.is_file():raise FileNotFoundError(path)
    return relative.as_posix()

def install(home,version):
    if not re.fullmatch(r"1\.\d+\.\d+",version):raise ValueError("Specify an exact Playwright 1.x package version")
    browser=home.resolve()/"browser"
    packages=browser/"python"
    binaries=browser/"runtime"
    temporary=browser/"temp"
    for p in (packages,binaries,temporary):p.mkdir(parents=True,exist_ok=True)
    env=dict(os.environ,PLAYWRIGHT_BROWSERS_PATH=str(binaries),PYTHONPATH=str(packages),
             TMP=str(temporary),TEMP=str(temporary),TMPDIR=str(temporary),PIP_NO_CACHE_DIR="1")
    subprocess.run([sys.executable,"-m","pip","install","--upgrade","--no-cache-dir","--target",
                    str(packages),f"playwright=={version}"],env=env,check=True)
    subprocess.run([sys.executable,"-m","playwright","install","chromium"],env=env,check=True)
    out=subprocess.run([sys.executable,"-c",
        "from playwright.sync_api import sync_playwright; p=sync_playwright().start(); print(p.chromium.executable_path); p.stop()"],
        env=env,check=True,capture_output=True,text=True)
    executable=Path(out.stdout.strip().splitlines()[-1])
    relative=portable_relative(browser,executable)
    temp=browser/"executable.tmp"
    temp.write_text(relative,encoding="utf-8")
    temp.replace(browser/"executable.txt")
    print(f"Installed Chromium executable: {executable}")
    print("Veyra teacher-web will detect it from VEYRA_HOME/browser/executable.txt.")
    print("The website browser profile and login remain under your control.")
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("home",type=Path)
    p.add_argument("--playwright-version",required=True,help="Exact currently supported Playwright 1.x release you choose")
    p.add_argument("--confirm-download",action="store_true")
    a=p.parse_args()
    if not a.confirm_download:p.error("Confirm third-party browser/package downloads and applicable terms first")
    install(a.home,a.playwright_version)
if __name__=="__main__":main()
