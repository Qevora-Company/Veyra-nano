@echo off
cd /d "%~dp0"
if not exist .venv (
  python -m venv .venv || (echo Install Python 3.10+ from python.org, tick "Add to PATH", then run again. & pause & exit /b 1)
)
call .venv\Scripts\activate.bat
python -c "import torch, numpy" 2>nul || pip install torch numpy
python -m kestrel learn --preset plus --home my-kestrel-plus --steps 8000 --tune-steps 2000 --batch 4
pause
