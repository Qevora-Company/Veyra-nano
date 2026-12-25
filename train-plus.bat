@echo off
cd /d "%~dp0"
rem Keep downloads, caches and temporary files in this folder instead of on C:
if not exist .cache\tmp mkdir .cache\tmp
set "TEMP=%~dp0.cache\tmp"
set "TMP=%~dp0.cache\tmp"
set "PIP_CACHE_DIR=%~dp0.cache\pip"
set "TORCH_HOME=%~dp0.cache\torch"
set "PYTHONPYCACHEPREFIX=%~dp0.cache\pycache"
if /i "%~d0"=="C:" echo NOTE: this folder is on C:. Move it to another drive to keep C: free.
if not exist .venv (
  python -m venv .venv || (echo Install Python 3.10+ from python.org, tick "Add to PATH", then run again. & pause & exit /b 1)
)
call .venv\Scripts\activate.bat
python -c "import torch, numpy" 2>nul || pip install torch numpy
python -m kestrel learn --preset plus --home my-kestrel-plus --steps 8000 --tune-steps 2000 --batch 4
pause
