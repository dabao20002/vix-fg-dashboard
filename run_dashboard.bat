@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if exist "%PY%" (
    start "" "%LOCALAPPDATA%\Programs\Python\Python312\pythonw.exe" desktop_app.py
) else (
    python desktop_app.py
)
