@echo off
title Download TabStreamDeck.apk (v1.1.0) to PC
cd /d "%~dp0"
if not exist "downloads" mkdir "downloads"
echo Downloading TabStreamDeck.apk from GitHub Releases...
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://github.com/Not-MTN/Stream-Deck/releases/latest/download/TabStreamDeck.apk' -OutFile 'downloads\TabStreamDeck.apk'"
if %errorlevel% neq 0 (
  echo [ERROR] Download failed. Check internet connection.
  pause
  exit /b 1
)
echo.
echo [OK] Saved to downloads\TabStreamDeck.apk!
echo You can now click "Push & Install APK via USB" in the PC Editor or open http://^<PC-IP^>:8420/download on your tablet.
pause
