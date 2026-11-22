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

if "%NODE_EXE%"=="" goto install_node
echo [1/4] Node.js is ready.
goto check_adb

:install_node
echo [1/4] Node.js not found. Installing Node.js LTS via winget...
where winget >nul 2>nul
if %errorlevel% equ 0 (
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  set "PATH=%PATH%;%ProgramFiles%\nodejs"
  if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
)
if "%NODE_EXE%"=="" (
  echo [ACTION NEEDED] Please install Node.js LTS from https://nodejs.org/ and run this file again.
  start https://nodejs.org/
  pause
  exit /b 1
)
echo [1/4] Node.js is ready.

:check_adb
:: 2. Check ADB for USB cable install and wake/unlock
if exist "tools\platform-tools\adb.exe" (
  echo [2/4] ADB USB tool is ready.
  goto check_apk
)
echo [2/4] Downloading official Android USB tool adb.exe...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-adb-windows.ps1"
if errorlevel 1 (
  echo [WARN] Could not download adb.exe right now - Wi-Fi mode still works!
)

:check_apk
:: 3. Check TabStreamDeck.apk
if exist "downloads\TabStreamDeck.apk" (
  echo [3/4] TabStreamDeck.apk is already ready!
  goto check_firewall
)
echo [3/4] Downloading TabStreamDeck.apk to downloads\TabStreamDeck.apk...
if not exist "downloads" mkdir "downloads"
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; try { Invoke-WebRequest -Uri 'https://github.com/Not-MTN/Stream-Deck/releases/latest/download/TabStreamDeck.apk' -OutFile 'downloads\TabStreamDeck.apk' } catch { Write-Host 'Will use Instant Web Deck if offline.' }"

:check_firewall
:: 4. Ensure Windows Firewall allows TCP 8420, UDP 8421, and current folder node.exe on ANY profile
set "FW_OK=1"
netsh advfirewall firewall show rule name="Wi-Fi Stream Deck (TCP 8420)" >nul 2>nul || set "FW_OK=0"
netsh advfirewall firewall show rule name="Wi-Fi Stream Deck (UDP 8421)" >nul 2>nul || set "FW_OK=0"
if exist "%~dp0tools\node\node.exe" (
  netsh advfirewall firewall show rule name="Wi-Fi Stream Deck (Node)" verbose 2>nul | findstr /I /C:"%~dp0tools\node\node.exe" >nul || set "FW_OK=0"
)
if "%FW_OK%"=="1" (
  echo [4/4] Firewall rules are ready.
  goto launch_app
)
echo [4/4] Opening Windows Firewall TCP 8420, UDP 8421, and Node.exe...
call "%~dp0open-firewall.bat" --nopause

:launch_app
echo.
echo Starting Stream Deck Manager...
if exist "windows-app\StreamDeckManager.exe" (
  start "" "%CD%\windows-app\StreamDeckManager.exe" "%CD%" --auto-launch
  if errorlevel 1 (
    echo [ERROR] Failed to start StreamDeckManager.exe.
    pause
    exit /b 1
  )
  echo [OK] Stream Deck Manager is running!
  timeout /t 3 >nul
) else (
  call "%CD%\windows-app\build-windows-app.bat"
)
