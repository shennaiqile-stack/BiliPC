@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PY=C:\Users\19075\AppData\Local\Python\bin\python.exe
if not exist "%PY%" set PY=python
"%PY%" server.py
