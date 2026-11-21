@echo off
title Stream Deck Setup and Launcher
cd /d "%~dp0"

echo =======================================================
echo   Stream Deck One-Click Setup - PC + Samsung Tab S2
echo =======================================================
echo.

:: 1. Check Node.js - bundled portable tools\node\node.exe first
set "NODE_EXE="
if exist "%~dp0tools\node\node.exe" set "NODE_EXE=%~dp0tools\node\node.exe"
if "%NODE_EXE%"=="" where node >nul 2>nul && set "NODE_EXE=node"
if "%NODE_EXE%"=="" if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if "%NODE_EXE%"=="" if exist "%LocalAppData%\Programs\nodejs\node.exe" set "NODE_EXE=%LocalAppData%\Programs\nodejs\node.exe"

if "%NODE_EXE%"=="" (
  echo [1/4] Node.js not found. Installing Node.js LTS via winget...
  where winget >nul 2>nul
  if %errorlevel% equ 0 (
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
    set "PATH=%PATH%;%ProgramFiles%\nodejs"
    if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
  )
)

if "%NODE_EXE%"=="" (
  echo [ACTION NEEDED] Please install Node.js LTS from https://nodejs.org/ and run this file again.
  start https://nodejs.org/
  pause
  exit /b 1
) else (
  echo [1/4] Node.js is ready.
)

:: 2. Check ADB for USB cable install and wake/unlock
if not exist "tools\platform-tools\adb.exe" (
  echo [2/4] Downloading official Android USB tool adb.exe...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-adb-windows.ps1"
  if errorlevel 1 (
    echo [WARN] Could not download adb.exe right now - Wi-Fi mode still works!
    echo        If dl.google.com is blocked in your region, turn on a VPN and re-run setup-adb-windows.ps1.
  )
) else (
  echo [2/4] ADB USB tool is ready.
)

:: 3. Check TabStreamDeck.apk
if not exist "downloads\TabStreamDeck.apk" (
  echo [3/4] Downloading TabStreamDeck.apk to downloads\TabStreamDeck.apk...
  if not exist "downloads" mkdir "downloads"
  powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -Uri 'https://github.com/Not-MTN/Stream-Deck/releases/latest/download/TabStreamDeck.apk' -OutFile 'downloads\TabStreamDeck.apk' } catch { Write-Host 'Will use Instant Web Deck if offline.' }"
) else (
  echo [3/4] TabStreamDeck.apk is already ready!
)

:: 4. Ensure Windows Firewall allows TCP 8420 and UDP 8421 on ANY profile
netsh advfirewall firewall show rule name="Wi-Fi Stream Deck (UDP 8421)" >nul 2>nul
if %errorlevel% neq 0 (
  echo [4/4] Opening Windows Firewall TCP 8420 and UDP 8421 so your tablet can connect...
  powershell -NoProfile -Command "Start-Process -Wait -Verb RunAs -FilePath 'cmd.exe' -ArgumentList '/c netsh advfirewall firewall delete rule name=\"Wi-Fi Stream Deck (TCP 8420)\" & netsh advfirewall firewall delete rule name=\"Wi-Fi Stream Deck (UDP 8421)\" & netsh advfirewall firewall add rule name=\"Wi-Fi Stream Deck (TCP 8420)\" dir=in action=allow protocol=TCP localport=8420 profile=any & netsh advfirewall firewall add rule name=\"Wi-Fi Stream Deck (UDP 8421)\" dir=in action=allow protocol=UDP localport=8421 profile=any'"
) else (
  echo [4/4] Firewall rules are ready.
)

echo.
echo Starting Stream Deck Manager...
if exist "windows-app\StreamDeckManager.exe" (
  start "" "%CD%\windows-app\StreamDeckManager.exe" "%CD%" --auto-launch
) else (
  call "%CD%\windows-app\build-windows-app.bat"
)
