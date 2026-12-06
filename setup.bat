@echo off
REM NetPulse - one-time setup on Windows. Double-click this file.
setlocal
cd /d "%~dp0"

echo.
echo ==== NetPulse setup ====
echo.

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY (where python >nul 2>nul && set "PY=python")
if not defined PY (
  echo [X] Python is not installed. Install it from https://www.python.org/downloads/
  echo     and tick "Add python.exe to PATH" during installation. Then run this file again.
  pause & exit /b 1
)
where npm >nul 2>nul || (
  echo [X] Node.js is not installed. Install the LTS version from https://nodejs.org/
  echo     then run this file again.
  pause & exit /b 1
)

echo [1/3] Backend (server)...
if not exist backend\.venv %PY% -m venv backend\.venv || goto :fail
backend\.venv\Scripts\python -m pip install --upgrade pip -q
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt -q || goto :fail
if not exist backend\.env (
  copy /y backend\.env.example backend\.env >nul
  backend\.venv\Scripts\python -c "import secrets,pathlib;p=pathlib.Path('backend/.env');p.write_text(p.read_text().replace('SECRET_KEY=change-me-to-a-long-random-string','SECRET_KEY='+secrets.token_hex(32)))"
)

echo [2/3] Agent (network scanner)...
if not exist agent\.venv %PY% -m venv agent\.venv || goto :fail
agent\.venv\Scripts\python -m pip install -r agent\requirements.txt -q || goto :fail

echo [3/3] Dashboard (this can take a few minutes)...
pushd frontend
call npm install --no-fund --no-audit || (popd & goto :fail)
popd

echo.
echo ==== Done. Now double-click start.bat ====
pause
exit /b 0

:fail
echo.
echo [X] Setup failed. Scroll up to see the error.
pause
exit /b 1
