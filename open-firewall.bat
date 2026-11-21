@echo off
echo Adding Windows Firewall rules for Stream Deck - TCP 8420 and UDP 8421...
netsh advfirewall firewall delete rule name="Wi-Fi Stream Deck (TCP 8420)" >nul 2>nul
netsh advfirewall firewall delete rule name="Wi-Fi Stream Deck (UDP 8421)" >nul 2>nul
netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (TCP 8420)" dir=in action=allow protocol=TCP localport=8420 profile=any
netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (UDP 8421)" dir=in action=allow protocol=UDP localport=8421 profile=any
if %errorlevel% equ 0 goto ok_done
echo [INFO] Requesting Administrator permission to open Windows Firewall...
if "%~1"=="" (
  powershell -NoProfile -Command "Start-Process -Wait -FilePath '%~f0' -Verb RunAs"
) else (
  powershell -NoProfile -Command "Start-Process -Wait -FilePath '%~f0' -ArgumentList '%~1' -Verb RunAs"
)
exit /b

:ok_done
echo [OK] Firewall rules added! Your tablet can now connect over Wi-Fi.
if /i not "%~1"=="--nopause" pause
