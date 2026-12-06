@echo off
REM NetPulse - start the server and the agent, then open the dashboard.
cd /d "%~dp0"
if not exist backend\.venv ( echo Run setup.bat first. & pause & exit /b 1 )

start "NetPulse Server - keep open" cmd /k "cd /d %~dp0backend && .venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
timeout /t 5 /nobreak >nul
start "" https://brazilianbrown91-web.github.io/cccodo/

if exist agent\config.json (
  start "NetPulse Agent - keep open" cmd /k "cd /d %~dp0agent && .venv\Scripts\python agent.py"
) else (
  echo.
  echo First run: register your company in the browser and copy the API key,
  echo then double-click start-agent.bat and paste the key.
  echo.
  pause
)
