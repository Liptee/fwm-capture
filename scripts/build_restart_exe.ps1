# Build Scan-Capture-Restart.exe (launches scripts/restart_all.ps1).
#
# Usage:
#   .\scripts\build_restart_exe.ps1
#
# Output: Scan-Capture-Restart.exe in the project root.
param(
    [string]$OutputName = "Scan-Capture-Restart"
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $Root

$python = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    throw ".venv not found. Create it first: python -m venv .venv"
}

Write-Host "Installing PyInstaller (if needed)..."
& $python -m pip install pyinstaller --quiet

$buildDir = Join-Path $Root "build\restart-exe"
$specPath = Join-Path $buildDir "$OutputName.spec"
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null

Write-Host "Building $OutputName.exe ..."
& $python -m PyInstaller `
    --onefile `
    --console `
    --name $OutputName `
    --distpath $Root `
    --workpath (Join-Path $buildDir "work") `
    --specpath $buildDir `
    --clean `
    (Join-Path $PSScriptRoot "restart_launcher.py")

$exe = Join-Path $Root "$OutputName.exe"
if (-not (Test-Path $exe)) {
    throw "Build failed: $exe was not created"
}

Write-Host ""
Write-Host "Created: $exe" -ForegroundColor Green
Write-Host "Double-click or run from the project root to restart all services."
