@echo off
echo Configuring Windows Firewall for Stream Deck (TCP 8420, UDP 8421, and Node.exe)...

netsh advfirewall firewall show rule name="Wi-Fi Stream Deck (TCP 8420)" >nul 2>nul
netsh advfirewall firewall delete rule name="Wi-Fi Stream Deck (TCP 8420)" >nul 2>nul
netsh advfirewall firewall delete rule name="Wi-Fi Stream Deck (UDP 8421)" >nul 2>nul
netsh advfirewall firewall delete rule name="Wi-Fi Stream Deck (Node)" >nul 2>nul
netsh advfirewall firewall delete rule name="Wi-Fi Stream Deck (System Node)" >nul 2>nul

:: Remove any Windows auto-created inbound Block rules on node.exe (common on Public Wi-Fi)
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetFirewallRule -Direction Inbound -Action Block -ErrorAction SilentlyContinue | Where-Object { ($_ | Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue).Program -like '*node.exe' } | Remove-NetFirewallRule -ErrorAction SilentlyContinue" >nul 2>nul

netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (TCP 8420)" dir=in action=allow protocol=TCP localport=8420 profile=any
if errorlevel 1 goto need_admin
netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (UDP 8421)" dir=in action=allow protocol=UDP localport=8421 profile=any
if exist "%~dp0tools\node\node.exe" netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (Node)" dir=in action=allow program="%~dp0tools\node\node.exe" profile=any
for /f "delims=" %%N in ('where node 2^>nul') do (
  netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (System Node)" dir=in action=allow program="%%N" profile=any >nul 2>nul
)

echo [OK] Firewall rules added for Private and Public Wi-Fi! Your phone and tablet can now connect.
if /i not "%~1"=="--nopause" pause
exit /b 0

:need_admin
echo [INFO] Requesting Administrator permission to open Windows Firewall...
if "%~1"=="" (
  powershell -NoProfile -Command "Start-Process -Wait -FilePath '%~f0' -Verb RunAs"
) else (
  powershell -NoProfile -Command "Start-Process -Wait -FilePath '%~f0' -ArgumentList '%~1' -Verb RunAs"
)
exit /b
