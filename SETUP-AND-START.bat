@echo off
title Stream Deck One-Click Setup & Launcher
cd /d "%~dp0"

echo =======================================================
echo   Stream Deck One-Click Setup (PC + Samsung Tab S2)
echo =======================================================
echo.

:: 1. Check Node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [1/4] Node.js not found. Installing Node.js LTS via winget...
  where winget >nul 2>nul
  if %errorlevel% equ 0 (
    winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
    set "PATH=%PATH%;%ProgramFiles%\nodejs"
  )
  where node >nul 2>nul
  if %errorlevel% neq 0 (
    echo [ACTION NEEDED] Please install Node.js LTS from https://nodejs.org/ and run this file again.
    start https://nodejs.org/
    pause
    exit /b 1
  )
) else (
  echo [1/4] Node.js is ready.
)

:: 2. Check ADB (for USB cable install & wake/unlock)
if not exist "tools\platform-tools\adb.exe" (
  echo [2/4] Downloading official Android USB tool (adb.exe)...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-adb-windows.ps1"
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

:: 4. Open Windows Firewall Port 8420 (best effort, silent if non-admin)
netsh advfirewall firewall show rule name="Wi-Fi Stream Deck (TCP 8420)" >nul 2>nul
if %errorlevel% neq 0 (
  echo [4/4] Adding Windows Firewall rule for port 8420...
  netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (TCP 8420)" dir=in action=allow protocol=TCP localport=8420 profile=private >nul 2>nul
) else (
  echo [4/4] Firewall rule is ready.
)

echo.
echo Starting Stream Deck Manager...
if exist "windows-app\StreamDeckManager.exe" (
  start "" "%~dp0windows-app\StreamDeckManager.exe" "%~dp0" --auto-launch
) else (
  call "%~dp0windows-app\build-windows-app.bat"
)
