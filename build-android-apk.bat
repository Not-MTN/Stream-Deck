@echo off
title Build Android APK for Samsung Tab S2 (Android 5.0+)
cd /d "%~dp0android-app"

where gradle >nul 2>nul
if %errorlevel% neq 0 (
  echo [INFO] Gradle is not in PATH.
  echo You can either:
  echo   1. Open the "android-app" folder in Android Studio and click Build -^> Build APK^(s^)
  echo   2. Or download the prebuilt TabStreamDeck.apk from GitHub Actions Artifacts
  echo      and save it to: "%~dp0downloads\TabStreamDeck.apk"
  pause
  exit /b 1
)

echo Building TabStreamDeck APK (minSdk 21, v1+v2 signed)...
call gradle assembleDebug --no-daemon
if %errorlevel% neq 0 (
  echo [ERROR] Gradle build failed. Ensure Android SDK 34 is installed.
  pause
  exit /b 1
)

if not exist "%~dp0downloads" mkdir "%~dp0downloads"
copy /Y "app\build\outputs\apk\debug\app-debug.apk" "%~dp0downloads\TabStreamDeck.apk" >nul
echo.
echo [OK] Built "%~dp0downloads\TabStreamDeck.apk"!
echo Open http://localhost:8420/download on your tablet or push via USB in the PC Editor!
pause
