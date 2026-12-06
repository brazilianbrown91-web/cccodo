@echo off
REM NetPulse - start only the local agent (asks for the API key the first time).
cd /d "%~dp0agent"
if not exist .venv ( echo Run setup.bat first. & pause & exit /b 1 )
.venv\Scripts\python agent.py
pause
