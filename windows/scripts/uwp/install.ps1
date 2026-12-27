#requires -Version 5.1
<#
.SYNOPSIS
    Trust the Zygote Music development certificate and install the signed UWP package.

.DESCRIPTION
    Windows only sideloads a signed .appx/.appxbundle when the signing root is trusted.
    The development certificate is self-signed, so it must be added to the Local Machine
    "Trusted Root Certification Authorities" and "Trusted People" stores once. This needs
    administrator rights; the script requests elevation with a normal UAC prompt.

    -Loose registers an unpacked build layout instead (requires Windows Developer Mode
    and an existing windows\ZygoteUwp\bin\<arch>\<config>\AppxManifest.xml). It does not
    need certificate trust or administrator rights.

.EXAMPLE
    .\install.ps1
    Installs the newest signed package next to the script after trusting its certificate.

.EXAMPLE
    .\install.ps1 -Package .\ZygoteMusic_1.0.0.15_x64_Release.appx

.EXAMPLE
    .\install.ps1 -Loose -LooseManifest .\windows\ZygoteUwp\bin\x64\Release\AppxManifest.xml
#>
[CmdletBinding()]
param(
    [string]$Package = '',
    [string]$Certificate = '',
    [switch]$Loose,
    [string]$LooseManifest = '',
    [switch]$NoElevate,
    [switch]$TrustCertificateOnly,
    [switch]$Launch
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$packageName = 'ZygoteMusic.UWP'
try { Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction Stop } catch { }

function Write-Info([string]$Message) {
    Write-Host "[zygote] $Message"
}

function Fail([string]$Message) {
    Write-Host "[zygote] ERROR: $Message" -ForegroundColor Red
    exit 1
}

function Test-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Resolve-InputPath([string]$Path, [string]$BaseDir) {
    if ([string]::IsNullOrWhiteSpace($Path)) { return '' }
    if ([System.IO.Path]::IsPathRooted($Path)) { return [System.IO.Path]::GetFullPath($Path) }
    return [System.IO.Path]::GetFullPath((Join-Path $BaseDir $Path))
}

function Find-PackagePath {
    $dirs = @($scriptDir, (Join-Path $scriptDir '..\..\package'))
    $patterns = @(
        'ZygoteMusic_*_Release.appxbundle',
        'ZygoteMusic_*_x64_Release.appx',
        'ZygoteMusic_*.appxbundle',
        'ZygoteMusic_*.appx'
    )
    foreach ($pattern in $patterns) {
        foreach ($dir in $dirs) {
            $full = [System.IO.Path]::GetFullPath($dir)
            if (-not (Test-Path -LiteralPath $full)) { continue }
            $found = Get-ChildItem -LiteralPath $full -Filter $pattern -File -ErrorAction SilentlyContinue |
                Sort-Object LastWriteTime -Descending |
                Select-Object -First 1
            if ($found) { return $found.FullName }
        }
    }
    return ''
}

function Find-CertificatePath {
    $candidates = @(
        (Join-Path $scriptDir 'ZygoteUwp_TemporaryKey.cer'),
        (Join-Path $scriptDir '.signing\ZygoteUwp_TemporaryKey.cer'),
        (Join-Path $scriptDir '..\..\package\ZygoteUwp_TemporaryKey.cer')
    )
    foreach ($candidate in $candidates) {
        $full = [System.IO.Path]::GetFullPath($candidate)
        if (Test-Path -LiteralPath $full) { return $full }
    }
    return ''
}

function Find-LooseManifest {
    if (-not [string]::IsNullOrWhiteSpace($LooseManifest)) {
        return Resolve-InputPath $LooseManifest (Get-Location).Path
    }
    $root = $scriptDir
    for ($level = 0; $level -lt 6; $level++) {
        $relative = @(
            'AppxManifest.xml',
            'ZygoteUwp\bin\x64\Release\AppxManifest.xml',
            'ZygoteUwp\bin\x64\Debug\AppxManifest.xml',
            'windows\ZygoteUwp\bin\x64\Release\AppxManifest.xml',
            'windows\ZygoteUwp\bin\x64\Debug\AppxManifest.xml'
        )
        foreach ($rel in $relative) {
            $candidate = Join-Path $root $rel
            if (Test-Path -LiteralPath $candidate) { return [System.IO.Path]::GetFullPath($candidate) }
        }
        $parent = Split-Path -Parent $root
        if ([string]::IsNullOrEmpty($parent) -or $parent -eq $root) { break }
        $root = $parent
    }
    return ''
}

function Get-VersionFromPackageName([string]$Path) {
    $name = Split-Path -Leaf $Path
    if ($name -match 'ZygoteMusic_(\d+\.\d+\.\d+\.\d+)_') { return $matches[1] }
    return ''
}

function Stop-RunningApp {
    Get-Process -Name 'ZygoteUwp' -ErrorAction SilentlyContinue |
        Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 500
}

function Remove-SameVersionPackages([string]$TargetVersion) {
    if ([string]::IsNullOrWhiteSpace($TargetVersion)) { return }
    $existing = @(Get-AppxPackage -Name $packageName -ErrorAction SilentlyContinue)
    if ($existing.Count -eq 0) { return }
    $newest = $existing | Sort-Object { [version]$_.Version } -Descending | Select-Object -First 1
    if ([version]$newest.Version -gt [version]$TargetVersion) {
        Fail "A newer package ($($newest.Version)) is already installed. Refusing to downgrade to $TargetVersion."
    }
    foreach ($pkg in $existing) {
        if ([version]$pkg.Version -eq [version]$TargetVersion) {
            Write-Info "Version $TargetVersion is already registered; replacing it and preserving application data."
            Remove-AppxPackage -Package $pkg.PackageFullName -PreserveApplicationData -ErrorAction Stop
        }
    }
    Start-Sleep -Milliseconds 500
}

function Install-TrustedCertificate([string]$CertPath) {
    $cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($CertPath)
    foreach ($storeName in @('Root', 'TrustedPeople')) {
        $store = New-Object System.Security.Cryptography.X509Certificates.X509Store(
            $storeName,
            [System.Security.Cryptography.X509Certificates.StoreLocation]::LocalMachine
        )
        $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
        try {
            $alreadyPresent = $false
            foreach ($stored in $store.Certificates) {
                if ($stored.Thumbprint -eq $cert.Thumbprint) {
                    $alreadyPresent = $true
                    break
                }
            }
            if (-not $alreadyPresent) {
                $store.Add($cert)
                Write-Info "Trusted certificate $($cert.Thumbprint) in LocalMachine\$storeName."
            } else {
                Write-Info "Certificate $($cert.Thumbprint) is already trusted in LocalMachine\$storeName."
            }
        } finally {
            $store.Close()
        }
    }
}

function Assert-CertificateMatchesPackage([string]$CertPath, [string]$PackagePath) {
    $signature = Get-AuthenticodeSignature -FilePath $PackagePath -ErrorAction Stop
    if (-not $signature -or -not $signature.SignerCertificate) {
        Fail "The package is not signed: $PackagePath. Rebuild it without -NoSign, or use -Loose with Developer Mode."
    }
    $cert = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($CertPath)
    if ($signature.SignerCertificate.Thumbprint -ne $cert.Thumbprint) {
        Fail "Certificate thumbprint $($cert.Thumbprint) does not match the package signer $($signature.SignerCertificate.Thumbprint). Use the .cer that was exported with the signing certificate."
    }
    return $cert
}

function Get-NormalizedArchitecture([string]$Architecture) {
    if ([string]::IsNullOrWhiteSpace($Architecture)) { return '' }
    switch ($Architecture.ToLowerInvariant()) {
        'x64' { return 'x64' }
        'amd64' { return 'x64' }
        'x86' { return 'x86' }
        'arm' { return 'ARM' }
        'arm64' { return 'x64' }
        default { return '' }
    }
}

function Get-HostArchitecture {
    $architecture = $env:PROCESSOR_ARCHITEW6432
    if ([string]::IsNullOrWhiteSpace($architecture)) { $architecture = $env:PROCESSOR_ARCHITECTURE }
    $normalized = Get-NormalizedArchitecture $architecture
    if ([string]::IsNullOrWhiteSpace($normalized)) { return 'x64' }
    return $normalized
}

function Get-AppxIdentityFromPackage([string]$PackagePath) {
    $zip = [System.IO.Compression.ZipFile]::OpenRead($PackagePath)
    try {
        $entry = $zip.Entries | Where-Object { $_.FullName -eq 'AppxManifest.xml' } | Select-Object -First 1
        if (-not $entry) { return $null }
        $reader = New-Object System.IO.StreamReader($entry.Open())
        try { $text = $reader.ReadToEnd() } finally { $reader.Dispose() }
        [xml]$xml = $text
        return [pscustomobject]@{
            Name = [string]$xml.Package.Identity.Name
            Version = [string]$xml.Package.Identity.Version
            Architecture = [string]$xml.Package.Identity.ProcessorArchitecture
        }
    } finally {
        $zip.Dispose()
    }
}

function Get-PackageArchitecture([string]$PackagePath) {
    $extension = [System.IO.Path]::GetExtension($PackagePath).ToLowerInvariant()
    if ($extension -eq '.appx') {
        try {
            $identity = Get-AppxIdentityFromPackage $PackagePath
            $normalized = Get-NormalizedArchitecture ([string]$identity.Architecture)
            if (-not [string]::IsNullOrWhiteSpace($normalized)) { return $normalized }
        } catch { }
        if ((Split-Path -Leaf $PackagePath) -match '_(x64|x86|ARM)_') {
            $normalized = Get-NormalizedArchitecture $matches[1]
            if (-not [string]::IsNullOrWhiteSpace($normalized)) { return $normalized }
        }
    }
    return Get-HostArchitecture
}

function Get-DependenciesRoot([string]$PackagePath) {
    $packageDirectory = Split-Path -Parent $PackagePath
    $candidates = @(
        (Join-Path $scriptDir 'Dependencies'),
        (Join-Path $packageDirectory 'Dependencies'),
        (Join-Path $scriptDir '..\..\package\Dependencies')
    )
    foreach ($candidate in $candidates) {
        $full = [System.IO.Path]::GetFullPath($candidate)
        if (Test-Path -LiteralPath $full) { return $full }
    }
    return ''
}

function Get-DependencyPackages([string]$PackagePath, [string]$ArchitectureOverride = '') {
    $root = Get-DependenciesRoot $PackagePath
    if ([string]::IsNullOrWhiteSpace($root)) { return @() }
    $architecture = if (-not [string]::IsNullOrWhiteSpace($ArchitectureOverride)) {
        Get-NormalizedArchitecture $ArchitectureOverride
    } else {
        Get-PackageArchitecture $PackagePath
    }
    if ([string]::IsNullOrWhiteSpace($architecture)) { $architecture = Get-HostArchitecture }

    $found = @()
    foreach ($filter in @('*.appx', '*.msix')) {
        $found += @(Get-ChildItem -LiteralPath $root -Filter $filter -File -ErrorAction SilentlyContinue)
    }
    $architectureDirectory = Join-Path $root $architecture
    if (Test-Path -LiteralPath $architectureDirectory) {
        foreach ($filter in @('*.appx', '*.msix')) {
            $found += @(Get-ChildItem -LiteralPath $architectureDirectory -Filter $filter -File -ErrorAction SilentlyContinue)
        }
    }
    $dependencies = @($found | Sort-Object FullName -Unique)
    foreach ($dependency in $dependencies) {
        $signature = Get-AuthenticodeSignature -FilePath $dependency.FullName -ErrorAction Stop
        if ($signature.Status -ne 'Valid') {
            Fail "Dependency signature is not trusted: $($dependency.Name) ($($signature.Status)). $($signature.StatusMessage)"
        }
    }
    if ($dependencies.Count -gt 0) {
        Write-Info "Found $($dependencies.Count) bundled framework package(s) for $architecture."
    }
    return @($dependencies | Sort-Object Name | Select-Object -ExpandProperty FullName)
}

function Install-DependencyPackages([string[]]$Dependencies, [string]$FallbackArchitecture = '') {
    if (-not $Dependencies -or $Dependencies.Count -eq 0) { return }
    foreach ($dependencyPath in $Dependencies) {
        $identity = Get-AppxIdentityFromPackage $dependencyPath
        if (-not $identity) {
            Fail "Cannot read the package identity from dependency: $dependencyPath"
        }
        $dependencyArch = Get-NormalizedArchitecture ([string]$identity.Architecture)
        if ([string]::IsNullOrWhiteSpace($dependencyArch)) { $dependencyArch = Get-NormalizedArchitecture $FallbackArchitecture }
        if ([string]::IsNullOrWhiteSpace($dependencyArch)) { $dependencyArch = Get-HostArchitecture }
        $installed = @(Get-AppxPackage -Name $identity.Name -ErrorAction SilentlyContinue | Where-Object {
            $installedArch = Get-NormalizedArchitecture ([string]$_.Architecture)
            [string]::IsNullOrWhiteSpace($installedArch) -or $installedArch -eq $dependencyArch
        })
        $newest = $installed | Sort-Object { [version]$_.Version } -Descending | Select-Object -First 1
        if ($newest -and [version]$newest.Version -ge [version]$identity.Version) {
            Write-Info "Framework $($identity.Name) $($newest.Version) ($dependencyArch) is already installed."
            continue
        }
        Write-Info "Installing framework $($identity.Name) $($identity.Version) ($dependencyArch)..."
        Add-AppxPackage -Path $dependencyPath -ForceApplicationShutdown -ErrorAction Stop
    }
}

# ----------------------------------------------------------------------------------------------------
# Loose layout mode: no certificate trust, no administrator rights, Developer Mode required.
# ----------------------------------------------------------------------------------------------------
if ($Loose) {
    $manifestPath = Find-LooseManifest
    if ([string]::IsNullOrWhiteSpace($manifestPath) -or -not (Test-Path -LiteralPath $manifestPath)) {
        Fail "No loose layout manifest found. Build Debug/Release first (npm run uwp:build:debug) or pass -LooseManifest <path to AppxManifest.xml>."
    }
    $manifest = [xml](Get-Content -LiteralPath $manifestPath -Raw)
    $targetVersion = [string]$manifest.Package.Identity.Version
    $manifestArchitecture = [string]$manifest.Package.Identity.ProcessorArchitecture
    $dependencies = @(Get-DependencyPackages $manifestPath $manifestArchitecture)
    Stop-RunningApp
    Remove-SameVersionPackages $targetVersion
    try {
        Install-DependencyPackages $dependencies $manifestArchitecture
        if ($dependencies.Count -gt 0) {
            Add-AppxPackage -Register $manifestPath -ErrorAction Stop
        } else {
            Write-Info 'No bundled Dependencies folder found; the required frameworks must already be installed.'
            Add-AppxPackage -Register $manifestPath -ErrorAction Stop
        }
    } catch {
        Fail "Loose registration failed: $($_.Exception.Message). Enable Windows Developer Mode (Settings > Update & Security > For developers > Developer Mode) or use the signed install (run install.cmd as administrator)."
    }
} else {
    if ([string]::IsNullOrWhiteSpace($Package)) {
        $Package = Find-PackagePath
    } else {
        $Package = Resolve-InputPath $Package (Get-Location).Path
    }
    if ([string]::IsNullOrWhiteSpace($Package) -or -not (Test-Path -LiteralPath $Package)) {
        Fail "No UWP package found. Keep install.ps1 next to ZygoteMusic_*.appxbundle / *.appx, or pass -Package <path>."
    }
    if ([string]::IsNullOrWhiteSpace($Certificate)) {
        $Certificate = Find-CertificatePath
    } else {
        $Certificate = Resolve-InputPath $Certificate (Get-Location).Path
    }
    if ([string]::IsNullOrWhiteSpace($Certificate) -or -not (Test-Path -LiteralPath $Certificate)) {
        Fail "No signing certificate (.cer) found. Keep ZygoteUwp_TemporaryKey.cer next to install.ps1, or pass -Certificate <path>."
    }
    $Package = [System.IO.Path]::GetFullPath($Package)
    $Certificate = [System.IO.Path]::GetFullPath($Certificate)

    $isAdministrator = Test-Administrator
    if ($TrustCertificateOnly) {
        if (-not $isAdministrator) {
            if ($NoElevate) {
                Fail "Administrator rights are required to trust the signing certificate in the Local Machine stores. Re-run from an Administrator PowerShell, or use -Loose with Developer Mode."
            }
            Write-Info 'Administrator rights are required once to trust the self-signed certificate in LocalMachine\Root and LocalMachine\TrustedPeople.'
            Write-Info 'Requesting elevation for certificate trust only...'
            $argList = @(
                '-NoProfile',
                '-ExecutionPolicy', 'Bypass',
                '-File', ('"' + $PSCommandPath + '"'),
                '-TrustCertificateOnly',
                '-Package', ('"' + $Package + '"'),
                '-Certificate', ('"' + $Certificate + '"')
            )
            try {
                $elevated = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $argList -Wait -PassThru
            } catch {
                Fail "Elevation was cancelled or failed. Run install.cmd again and accept the UAC prompt."
            }
            exit $elevated.ExitCode
        }
        $cert = Assert-CertificateMatchesPackage $Certificate $Package
        Write-Info "Certificate: $($cert.Subject) ($($cert.Thumbprint))"
        Install-TrustedCertificate $Certificate
        exit 0
    }

    if (-not $isAdministrator) {
        if ($NoElevate) {
            Fail "Administrator rights are required to trust the signing certificate in the Local Machine stores. Re-run from an Administrator PowerShell, or use -Loose with Developer Mode."
        }
        Write-Info 'Administrator rights are required once to trust the self-signed certificate in LocalMachine\Root and LocalMachine\TrustedPeople.'
        Write-Info 'Requesting elevation for certificate trust; the app will be installed for the current user.'
        $argList = @(
            '-NoProfile',
            '-ExecutionPolicy', 'Bypass',
            '-File', ('"' + $PSCommandPath + '"'),
            '-TrustCertificateOnly',
            '-Package', ('"' + $Package + '"'),
            '-Certificate', ('"' + $Certificate + '"')
        )
        try {
            $elevated = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $argList -Wait -PassThru
        } catch {
            Fail "Elevation was cancelled or failed. Run install.cmd again and accept the UAC prompt, or open an Administrator PowerShell and run: powershell -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Package `"$Package`" -Certificate `"$Certificate`""
        }
        if ($elevated.ExitCode -ne 0) { exit $elevated.ExitCode }
        Write-Info 'Certificate trust updated. Continuing installation as the current user...'
    } else {
        $cert = Assert-CertificateMatchesPackage $Certificate $Package
        Write-Info "Certificate: $($cert.Subject) ($($cert.Thumbprint))"
        Install-TrustedCertificate $Certificate
    }

    $signature = Get-AuthenticodeSignature -FilePath $Package -ErrorAction Stop
    if ($signature.Status -ne 'Valid') {
        Fail "The package signature is still not trusted after importing the certificate (status: $($signature.Status)). $($signature.StatusMessage)"
    }
    $dependencies = @(Get-DependencyPackages $Package)

    $targetVersion = Get-VersionFromPackageName $Package
    Stop-RunningApp
    Remove-SameVersionPackages $targetVersion
    if ($dependencies.Count -gt 0) {
        Install-DependencyPackages $dependencies
    }
    Write-Info "Installing $Package"
    try {
        if ($dependencies.Count -eq 0) {
            Write-Info 'No bundled Dependencies folder found; the required frameworks must already be installed.'
        }
        Add-AppxPackage -Path $Package -ForceApplicationShutdown -ErrorAction Stop
    } catch {
        Fail "Add-AppxPackage failed: $($_.Exception.Message)"
    }
}

$installed = Get-AppxPackage -Name $packageName -ErrorAction SilentlyContinue |
    Sort-Object { [version]$_.Version } -Descending |
    Select-Object -First 1
if (-not $installed) {
    Fail "The package was not registered. Check the output above."
}
Write-Info "Installed: $($installed.PackageFullName)"
Write-Info "Location:  $($installed.InstallLocation)"
if ($Launch) {
    Start-Process 'explorer.exe' -ArgumentList "shell:AppsFolder\$($installed.PackageFamilyName)!App"
}
Write-Info 'Done.'
exit 0
