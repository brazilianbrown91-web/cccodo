@echo off
REM NetPulse - start everything on Windows. Double-click this file.
cd /d "%~dp0"
if not exist backend\.venv ( echo Run setup.bat first. & pause & exit /b 1 )

start "NetPulse Server" cmd /k "cd /d %~dp0backend && .venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
start "NetPulse Dashboard" cmd /k "cd /d %~dp0frontend && npm run dev"

echo Waiting for the dashboard to start...
timeout /t 12 /nobreak >nul
start "" http://localhost:3000

if exist agent\config.json (
  start "NetPulse Agent" cmd /k "cd /d %~dp0agent && .venv\Scripts\python agent.py"
) else (
  echo.
  echo First run: register your company in the browser, copy the API key,
  echo then double-click start-agent.bat and paste the key.
  echo.
  pause
)
