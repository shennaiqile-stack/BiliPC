@echo off
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 (
    py -3 server.py
    goto :eof
)
where python >nul 2>nul
if not errorlevel 1 (
    python server.py
    goto :eof
)
echo Python 3.10+ was not found on PATH.
echo Install Python from https://www.python.org/downloads/ and enable "Add python.exe to PATH".
pause
