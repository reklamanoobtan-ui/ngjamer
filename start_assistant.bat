@echo off
cd /d "%~dp0"
echo Starting NG Georgia Laws Audio Bot (Giorgi Voice)...
start "" http://127.0.0.1:8765/
python server.py --port 8765
pause
