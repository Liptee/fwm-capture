# Restart all Scan-Capture services (production mode, background).
param(
    [switch]$Dev,
    [switch]$Foreground,
    [switch]$SkipBuild
)

$startArgs = @()
if ($Dev) { $startArgs += "-Dev" }
if (-not $Foreground) { $startArgs += "-Background" }
if ($SkipBuild) { $startArgs += "-SkipBuild" }

& (Join-Path $PSScriptRoot "stop_all.ps1")
& (Join-Path $PSScriptRoot "start_all.ps1") @startArgs
