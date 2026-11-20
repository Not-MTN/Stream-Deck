@echo off
title Wi-Fi & USB Stream Deck Server
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Please install Node.js LTS from https://nodejs.org/ and run this again.
  pause
  exit /b 1
)

echo Starting Stream Deck Server on port 8420 (auto-launching connected tablet)...
echo.
start "" "http://localhost:8420/editor"
node server/index.js --launch-tablet
pause
