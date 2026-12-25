@echo off
cd /d "%~dp0"
where ollama >nul 2>nul || (echo Install Ollama from https://ollama.com, then run this again. & pause & exit /b 1)
ollama list | findstr /b /c:"veyra-kestrel-plus" >nul || (
  echo First run: downloading about 5 GB...
  ollama pull qwen2.5-coder:7b || (pause & exit /b 1)
  ollama create veyra-kestrel-plus -f Modelfile || (pause & exit /b 1)
)
ollama run veyra-kestrel-plus
pause
