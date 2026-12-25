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
if not exist .venv-gpu (
  py -3.12 -m venv .venv-gpu || (echo This test needs Python 3.12 from python.org. & pause & exit /b 1)
)
call .venv-gpu\Scripts\activate.bat
python -c "import torch_directml, numpy" 2>nul || pip install torch-directml numpy
python gpu_check.py
pause
