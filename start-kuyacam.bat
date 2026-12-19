@echo off
setlocal
cd /d "%~dp0" || exit /b 1

where node >nul 2>&1
if errorlevel 1 (
    echo Node.js was not found. Install Node.js and make sure it is on PATH.
    pause
    exit /b 1
)

node server.js
set "serverExitCode=%errorlevel%"
if not "%serverExitCode%"=="0" (
    echo Kuya Cam exited with code %serverExitCode%.
    pause
)
exit /b %serverExitCode%
