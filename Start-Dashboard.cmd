@echo off
cd /d "%~dp0"
start "Rackpilot controller" /min node supervisor.js
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:3080
