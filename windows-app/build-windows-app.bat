@echo off
title Build and Launch Stream Deck Windows App
cd /d "%~dp0.."

set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"

if not exist "%CSC%" (
  echo [ERROR] .NET Framework C# compiler not found.
  pause
  exit /b 1
)

echo Compiling StreamDeckManager.exe...
"%CSC%" /nologo /target:winexe /out:"windows-app\StreamDeckManager.exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Net.Http.dll /r:System.Security.dll "windows-app\StreamDeckManager.cs"
if %errorlevel% neq 0 (
  echo [ERROR] Build failed.
  pause
  exit /b 1
)

echo Launching StreamDeckManager.exe (auto-launching tablet)...
start "" "%CD%\windows-app\StreamDeckManager.exe" "%CD%" --auto-launch
