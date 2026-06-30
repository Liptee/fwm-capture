# Stop all Scan-Capture services (web API, optional Vite dev server, related child processes).
$ErrorActionPreference = "Continue"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$RunDir = Join-Path $Root ".run"

function Stop-ListeningPort {
    param([int]$Port)

    $connections = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    foreach ($connection in $connections) {
        $processId = $connection.OwningProcess
        if (-not $processId) { continue }
        try {
            $process = Get-Process -Id $processId -ErrorAction Stop
            Write-Host "Stopping $($process.ProcessName) (PID $processId) on port $Port"
            Stop-Process -Id $processId -Force -ErrorAction Stop
        } catch {
            Write-Host "Could not stop PID $processId on port ${Port}: $_" -ForegroundColor Yellow
        }
    }
}

function Stop-PidFile {
    param([string]$Path)

    if (-not (Test-Path $Path)) { return }
    $processId = (Get-Content $Path -Raw).Trim()
    Remove-Item $Path -Force -ErrorAction SilentlyContinue
    if ($processId -match '^\d+$') {
        try {
            $process = Get-Process -Id ([int]$processId) -ErrorAction Stop
            Write-Host "Stopping $($process.ProcessName) from PID file (PID $processId)"
            Stop-Process -Id ([int]$processId) -Force -ErrorAction Stop
        } catch {
            Write-Host "PID file $Path pointed to inactive process $processId" -ForegroundColor DarkGray
        }
    }
}

Write-Host "Scan-Capture: stopping services in $Root"

Stop-ListeningPort 8000
Stop-ListeningPort 5173

if (Test-Path $RunDir) {
    Get-ChildItem $RunDir -Filter *.pid -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-PidFile $_.FullName
    }
}

$rootPattern = [regex]::Escape($Root)
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
        $_.CommandLine -and
        $_.CommandLine -match $rootPattern -and
        ($_.CommandLine -match 'uvicorn|services\.web_api|vite|npm.*frontend')
    } |
    ForEach-Object {
        Write-Host "Stopping orphan $($_.Name) (PID $($_.ProcessId))"
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }

Start-Sleep -Milliseconds 500
Write-Host "Done. Ports 8000 and 5173 should be free." -ForegroundColor Green
