$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$toolsDir = Join-Path $root 'tools'
$adbExe = Join-Path $toolsDir 'platform-tools\adb.exe'

if (Test-Path $adbExe) {
    Write-Host "ADB already installed at $adbExe"
    exit 0
}

New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null
$zipPath = Join-Path $toolsDir 'platform-tools-latest-windows.zip'
$url = 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip'

try {
    Write-Host "Downloading official Google Android Platform Tools (ADB)..."
    Invoke-WebRequest -Uri $url -OutFile $zipPath -UseBasicParsing
    Write-Host "Extracting..."
    Expand-Archive -Path $zipPath -DestinationPath $toolsDir -Force
    Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
    Write-Host "Done! ADB installed to $adbExe"
} catch {
    if (Test-Path $zipPath) { Remove-Item $zipPath -Force -ErrorAction SilentlyContinue }
    Write-Host "[ERROR] Failed to download ADB from dl.google.com: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Tip: In some regions Google blocks dl.google.com (403/404). Enable a VPN briefly or use Wi-Fi mode via /download." -ForegroundColor Yellow
    exit 1
}
