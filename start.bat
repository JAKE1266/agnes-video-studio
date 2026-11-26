@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting Agnes Video Studio (CN + International)...
echo Open http://127.0.0.1:8791 in your browser.
echo Add API keys in the web UI (Key Pool panel), no restart needed.
node server.js
pause
