# Start all Scan-Capture services.
# Default: production web (API + built UI) on http://localhost:8000
#
# Usage:
#   .\scripts\start_all.ps1                 # foreground, production
#   .\scripts\start_all.ps1 -Background     # detached, production
#   .\scripts\start_all.ps1 -Dev            # API reload + Vite dev server
#   .\scripts\start_all.ps1 -Dev -Background  # detached dev mode
#   .\scripts\start_all.ps1 -NoStop           # skip stop_all.ps1
param(
    [switch]$Dev,
    [switch]$Background,
    [switch]$SkipBuild,
    [switch]$NoStop
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $Root

if (-not $NoStop) {
    & (Join-Path $PSScriptRoot "stop_all.ps1")
}

if (-not $env:GENICAM_GENTL64_PATH) {
    $gentl = "C:\Program Files\The Imaging Source Europe GmbH\IC4 GenTL Driver for USB3Vision Devices 1.6\bin"
    if (Test-Path $gentl) {
        $env:GENICAM_GENTL64_PATH = $gentl
    }
}

$python = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    throw ".venv not found. Create it: python -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt -r requirements-dev.txt"
}

$runDir = Join-Path $Root ".run"
$logDir = Join-Path $Root "logs"
New-Item -ItemType Directory -Force -Path $runDir, $logDir | Out-Null
foreach ($dir in @("data\recordings", "data\hsi", "data\jobs", "data\exports", "data\calibration")) {
    New-Item -ItemType Directory -Force -Path (Join-Path $Root $dir) | Out-Null
}

function Resolve-NpmCommand {
    $npm = Get-Command npm -ErrorAction SilentlyContinue
    if ($npm) {
        return $npm.Source
    }

    $candidates = @(
        (Join-Path $env:ProgramFiles "nodejs\npm.cmd"),
        (Join-Path ${env:ProgramFiles(x86)} "nodejs\npm.cmd"),
        (Join-Path $env:LOCALAPPDATA "Programs\nodejs\npm.cmd")
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) {
            $nodeDir = Split-Path $candidate -Parent
            if ($env:PATH -notlike "*$nodeDir*") {
                $env:PATH = "$nodeDir;$env:PATH"
            }
            return $candidate
        }
    }
    return $null
}

function Start-BackgroundService {
    param(
        [string]$Name,
        [string]$FilePath,
        [string[]]$ArgumentList,
        [string]$LogFile
    )

    $errFile = Join-Path $logDir "$Name.err.log"
    $proc = Start-Process `
        -FilePath $FilePath `
        -ArgumentList $ArgumentList `
        -WorkingDirectory $Root `
        -RedirectStandardOutput $LogFile `
        -RedirectStandardError $errFile `
        -PassThru `
        -WindowStyle Hidden

    Set-Content (Join-Path $runDir "$Name.pid") $proc.Id
    Write-Host "Started $Name (PID $($proc.Id))"
    Write-Host "  log: $LogFile"
    Write-Host "  err: $errFile"
    return $proc
}

function Wait-HealthCheck {
    param([string]$Url = "http://localhost:8000/health")

    for ($i = 0; $i -lt 20; $i++) {
        try {
            $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
            Write-Host "Health check OK: $($response.Content)" -ForegroundColor Green
            return
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    Write-Host "Health check failed for $Url (server may still be starting). See logs\*.log" -ForegroundColor Yellow
}

if ($Dev) {
    $npm = Resolve-NpmCommand
    if (-not $npm) {
        throw "npm not found. Install Node.js 18+ for -Dev mode."
    }
    if (-not (Test-Path "frontend\node_modules")) {
        Write-Host "Installing frontend dependencies..."
        & $npm --prefix frontend install
    }

    $apiArgs = @("-m", "uvicorn", "services.web_api.main:app", "--reload", "--host", "0.0.0.0", "--port", "8000")
    $viteArgs = @("--prefix", "frontend", "run", "dev")

    if ($Background) {
        Start-BackgroundService "api" $python $apiArgs (Join-Path $logDir "api.log")
        Start-BackgroundService "frontend" $npm $viteArgs (Join-Path $logDir "frontend.log")
        Wait-HealthCheck
        Write-Host ""
        Write-Host "Dev mode running in background."
        Write-Host "  UI:  http://localhost:5173"
        Write-Host "  API: http://localhost:8000"
        Write-Host "Stop with: .\scripts\stop_all.ps1"
    } else {
        Write-Host "Starting API and Vite in separate console windows..."
        Start-Process -FilePath $python -ArgumentList $apiArgs -WorkingDirectory $Root
        Start-Process -FilePath $npm -ArgumentList $viteArgs -WorkingDirectory $Root
        Write-Host "Dev mode:"
        Write-Host "  UI:  http://localhost:5173"
        Write-Host "  API: http://localhost:8000"
        Write-Host "Stop with: .\scripts\stop_all.ps1"
    }
} else {
    $distIndex = Join-Path $Root "frontend\dist\index.html"
    if (-not $SkipBuild) {
        $npm = Resolve-NpmCommand
        if ($npm) {
            if (-not (Test-Path "frontend\node_modules")) {
                Write-Host "Installing frontend dependencies..."
                & $npm --prefix frontend install
            }
            Write-Host "Building frontend..."
            & $npm --prefix frontend run build
        } elseif (Test-Path $distIndex) {
            Write-Host "npm not found; using existing frontend build in frontend\dist" -ForegroundColor Yellow
            Write-Host "Install Node.js 18+ or run with -SkipBuild to silence this warning."
        } else {
            throw "npm not found and frontend\dist is missing. Install Node.js 18+ or pass -SkipBuild after building the UI once."
        }
    }

    $webArgs = @("-m", "uvicorn", "services.web_api.main:app", "--host", "0.0.0.0", "--port", "8000")

    if ($Background) {
        Start-BackgroundService "web" $python $webArgs (Join-Path $logDir "web.log")
        Wait-HealthCheck
        Write-Host ""
        Write-Host "Production server: http://localhost:8000"
        Write-Host "Stop with: .\scripts\stop_all.ps1"
    } else {
        Write-Host "Open http://localhost:8000"
        Write-Host "Press Ctrl+C to stop."
        & $python @webArgs
    }
}
