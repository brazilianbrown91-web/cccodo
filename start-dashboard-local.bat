@echo off
REM Optional: run the dashboard on this computer (http://localhost:3000) instead of GitHub Pages. Needs Node.js.
cd /d "%~dp0frontend"
where npm >nul 2>nul || ( echo Install Node.js LTS from https://nodejs.org/ first. & pause & exit /b 1 )
if not exist node_modules call npm install --no-fund --no-audit
start "" http://localhost:3000
npm run dev
