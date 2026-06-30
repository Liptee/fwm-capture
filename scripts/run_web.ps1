# HSI Web (API + UI on one port)
# Prefer: .\scripts\start_all.ps1  |  stop: .\scripts\stop_all.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot\..

if (-not $env:GENICAM_GENTL64_PATH) {
    $gentl = "C:\Program Files\The Imaging Source Europe GmbH\IC4 GenTL Driver for USB3Vision Devices 1.6\bin"
    if (Test-Path $gentl) {
        $env:GENICAM_GENTL64_PATH = $gentl
    }
}

if (-not (Test-Path "frontend\dist\index.html")) {
    Write-Host "Building frontend..."
    npm --prefix frontend run build
}

Write-Host "Open http://localhost:8000"

$portInUse = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
if ($portInUse) {
    $processId = @($portInUse.OwningProcess)[0]
    Write-Host ""
    Write-Host "Port 8000 is already in use (PID $processId)." -ForegroundColor Yellow
    Write-Host "If the server is already running, open http://localhost:8000 in your browser." -ForegroundColor Yellow
    Write-Host "To restart: stop the old process (Ctrl+C) or run:" -ForegroundColor Yellow
    Write-Host "  Stop-Process -Id $processId -Force" -ForegroundColor Yellow
    exit 1
}

.\.venv\Scripts\python.exe -m uvicorn services.web_api.main:app --host 0.0.0.0 --port 8000
