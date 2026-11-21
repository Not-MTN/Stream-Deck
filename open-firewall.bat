@echo off
echo Adding Windows Firewall rules for Stream Deck (TCP 8420 + UDP 8421, Any Network)...
netsh advfirewall firewall delete rule name="Wi-Fi Stream Deck (TCP 8420)" >nul 2>nul
netsh advfirewall firewall delete rule name="Wi-Fi Stream Deck (UDP 8421)" >nul 2>nul
netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (TCP 8420)" dir=in action=allow protocol=TCP localport=8420 profile=any
netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (UDP 8421)" dir=in action=allow protocol=UDP localport=8421 profile=any
if %errorlevel% equ 0 (
  echo [OK] Firewall rules added! Your tablet can now connect over Wi-Fi.
) else (
  echo [INFO] Requesting Administrator permission to open Windows Firewall...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
pause
