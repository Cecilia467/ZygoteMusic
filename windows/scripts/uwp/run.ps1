<#
.SYNOPSIS
Registers the loose UWP layout from a build output, launches it, and prints the diagnostics log.

.DESCRIPTION
  For local development only: uses Add-AppxPackage -Register (requires Developer Mode / sideloading enabled,
  which is already the case on this machine). The signed .appx packages in windows\package are installed
  separately (see windows\ZygoteUwp\README.md).

.PARAMETER Platform
  x64 (default) or x86. ARM loose layouts cannot run on an x64 desktop.

.PARAMETER Configuration
  Debug (default) or Release.

.PARAMETER WaitSeconds
  How long to wait after launching before reading logs (default 14).

.PARAMETER KeepRunning
  Do not stop an already-running ZygoteUwp process first.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\run.ps1
  powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\run.ps1 -Platform x64 -Configuration Debug -WaitSeconds 20
#>
[CmdletBinding()]
param(
    [ValidateSet('x64', 'x86')]
    [string]$Platform = 'x64',

    [ValidateSet('Debug', 'Release')]
    [string]$Configuration = 'Debug',

    [int]$WaitSeconds = 14,
    [switch]$KeepRunning,
    [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$windowsDir = (Resolve-Path (Join-Path $scriptDir '..\..')).Path
$projectDir = Join-Path $windowsDir 'ZygoteUwp'
$layoutDir = Join-Path $projectDir "bin\$Platform\$Configuration"
$manifest = Join-Path $layoutDir 'AppxManifest.xml'

if (-not (Test-Path $manifest)) {
    throw "Loose layout not found: $manifest. Run build.ps1 -Configuration $Configuration -Architectures $Platform first."
}
if (-not (Test-Path (Join-Path $layoutDir 'Assets\www\index.html'))) {
    throw "Assets\www missing from $layoutDir. Rebuild so the CopyAssetsToLooseLayout target mirrors Assets."
}

if (-not $KeepRunning) {
    Get-Process 'ZygoteUwp' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 600
}

Write-Host "Registering loose layout: $manifest"
# A loose registration keeps pointing at the folder it was first registered from. When switching between
# Debug and Release (or x64 and x86) layouts, remove the existing registration first so the new layout wins.
$existing = Get-AppxPackage -Name 'ZygoteMusic.UWP' | Sort-Object Version -Descending | Select-Object -First 1
if ($existing -and $existing.InstallLocation) {
    $currentLayout = (Resolve-Path $existing.InstallLocation -ErrorAction SilentlyContinue).Path
    $wantedLayout = (Resolve-Path $layoutDir).Path
    if ($currentLayout -and ($currentLayout.TrimEnd('\') -ne $wantedLayout.TrimEnd('\'))) {
        Write-Host "Switching registration: $currentLayout -> $wantedLayout"
        Remove-AppxPackage -Package $existing.PackageFullName -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 900
    }
}
Add-AppxPackage -Register $manifest
$pkg = Get-AppxPackage -Name 'ZygoteMusic.UWP' | Sort-Object Version -Descending | Select-Object -First 1
if (-not $pkg) { throw "ZygoteMusic.UWP is not registered after Add-AppxPackage -Register." }
if ($pkg.InstallLocation -and ((Resolve-Path $pkg.InstallLocation).Path.TrimEnd('\') -ne (Resolve-Path $layoutDir).Path.TrimEnd('\'))) {
    throw "Registration still points at $($pkg.InstallLocation) instead of $layoutDir. Remove-AppxPackage ZygoteMusic.UWP and retry."
}
$pfn = $pkg.PackageFamilyName
$stateDir = Join-Path $env:LOCALAPPDATA "Packages\$pfn\LocalState"
$logPath = Join-Path $stateDir 'zygote.log'
$crashPath = Join-Path $stateDir 'zygote-crash.log'
Write-Host "Package: $($pkg.PackageFullName)"
Write-Host "Layout:  $($pkg.InstallLocation)"
Write-Host "Log:     $logPath"

if ($NoLaunch) { return }

if (Test-Path $logPath) { Remove-Item $logPath -Force -ErrorAction SilentlyContinue }
if (Test-Path $crashPath) { Remove-Item $crashPath -Force -ErrorAction SilentlyContinue }

$aumid = "$pfn!App"
Start-Process 'explorer.exe' -ArgumentList "shell:AppsFolder\$aumid"
Start-Sleep -Seconds 4
if (-not (Get-Process 'ZygoteUwp' -ErrorAction SilentlyContinue)) {
    # The first shell activation right after re-registration is occasionally swallowed; retry once.
    Write-Host "App not running after first launch attempt; retrying..."
    Start-Process 'explorer.exe' -ArgumentList "shell:AppsFolder\$aumid"
}
Start-Sleep -Seconds $WaitSeconds
$proc = Get-Process 'ZygoteUwp' -ErrorAction SilentlyContinue
if ($proc) {
    Write-Host ("RUNNING: ZygoteUwp pid={0} responding={1}" -f $proc.Id, $proc.Responding)
} else {
    Write-Host "NOT RUNNING"
}
if (Test-Path $logPath) {
    Write-Host "--- zygote.log (tail) ---"
    Get-Content $logPath -Encoding UTF8 | Select-Object -Last 40
} else {
    Write-Host "(no zygote.log yet)"
}
if (Test-Path $crashPath) {
    Write-Host "--- zygote-crash.log ---"
    Get-Content $crashPath -Encoding UTF8 -TotalCount 20
}
