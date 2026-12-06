@echo off
REM NetPulse - one-time setup on Windows. Double-click this file.
setlocal
cd /d "%~dp0"

echo.
echo ==== NetPulse setup ====
echo.

set "PY="
REM Run Python for real: "python" may be the Microsoft Store placeholder that does nothing.
py -3 -c "import sys" >nul 2>nul && set "PY=py -3"
if not defined PY (python -c "import sys" >nul 2>nul && set "PY=python")
if not defined PY (
  echo [X] Python is not installed. Install it from https://www.python.org/downloads/
  echo     and tick "Add python.exe to PATH" during installation. Then run this file again.
  if not defined NETPULSE_NOPAUSE pause
  exit /b 1
)

echo [1/2] Server...
if not exist backend\.venv %PY% -m venv backend\.venv || goto :fail
backend\.venv\Scripts\python -m pip install --upgrade pip -q
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt -q || goto :fail
if not exist backend\.env (
  copy /y backend\.env.example backend\.env >nul
  backend\.venv\Scripts\python -c "import secrets,pathlib;p=pathlib.Path('backend/.env');p.write_text(p.read_text().replace('SECRET_KEY=change-me-to-a-long-random-string','SECRET_KEY='+secrets.token_hex(32)))"
)

echo [2/2] Agent (network scanner)...
if not exist agent\.venv %PY% -m venv agent\.venv || goto :fail
agent\.venv\Scripts\python -m pip install -r agent\requirements.txt -q || goto :fail

echo.
echo ==== Done. Now double-click start.bat ====
if not defined NETPULSE_NOPAUSE pause
exit /b 0

:fail
echo.
echo [X] Setup failed. Scroll up to see the error.
if not defined NETPULSE_NOPAUSE pause
exit /b 1
