@echo off
echo Adding Windows Firewall rule for Wi-Fi Stream Deck (TCP Port 8420, Private Network)...
netsh advfirewall firewall add rule name="Wi-Fi Stream Deck (TCP 8420)" dir=in action=allow protocol=TCP localport=8420 profile=private
if %errorlevel% equ 0 (
  echo [OK] Firewall rule added successfully!
) else (
  echo [WARN] Please right-click this file and select "Run as administrator".
)
pause
