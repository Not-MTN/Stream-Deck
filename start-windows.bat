@echo off
title Wi-Fi & USB Stream Deck Server
cd /d "%~dp0"

set "NODE_EXE="
if exist "%~dp0tools\node\node.exe" set "NODE_EXE=%~dp0tools\node\node.exe"
if "%NODE_EXE%"=="" where node >nul 2>nul && set "NODE_EXE=node"
if "%NODE_EXE%"=="" if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if "%NODE_EXE%"=="" if exist "%LocalAppData%\Programs\nodejs\node.exe" set "NODE_EXE=%LocalAppData%\Programs\nodejs\node.exe"

if "%NODE_EXE%"=="" (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo Please install Node.js LTS from https://nodejs.org/ and run this again.
  pause
  exit /b 1
)

echo Starting Stream Deck Server on port 8420 (auto-launching connected tablet)...
echo.
start "" "http://localhost:8420/editor"
"%NODE_EXE%" server/index.js --launch-tablet
pause
