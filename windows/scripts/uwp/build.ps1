<#
.SYNOPSIS
Builds the Zygote Music UWP shell (C#/XAML + WebView) and packages it for Windows 10 Mobile 1703+ and desktop Windows 10+.

.DESCRIPTION
  1. Stages the web bundle (windows\web\dist) into windows\ZygoteUwp\Assets\www and injects the
     synchronous host-marker script (zygote-uwp-host.js) before any bundle script. If dist is missing
     (or -UsePlaceholder is passed) the built-in bridge self-test page is staged instead.
  2. Restores NuGet packages and builds the UWP project with VS2017 MSBuild against SDK 10.0.15063.0.
  3. Produces a signed .appx per architecture (x64, x86, ARM) in windows\package\ and, when all three
     architectures are built, an .appxbundle containing them.
  4. Uses a local self-signed code-signing certificate (created on first run under
     windows\scripts\uwp\.signing, trusted in CurrentUser\TrustedPeople). No administrator rights needed.
  5. Copies install.ps1/install.cmd and the public certificate next to the packages and creates a
     distribution zip (ZygoteMusic_<version>_<Configuration>[_<arch>].zip) for every build.

.PARAMETER Configuration
  Debug or Release (default Release). Release is built as IL (no .NET Native toolchain installed here).

.PARAMETER Architectures
  Subset of x64, x86, ARM (default: all three). ARM is the Windows 10 Mobile target.

.PARAMETER UsePlaceholder
  Stage the built-in bridge self-test page instead of windows\web\dist.

.PARAMETER SkipRestore
  Skip the NuGet restore step.

.PARAMETER SkipBundle
  Do not build the .appxbundle even if all three architectures were built.

.PARAMETER NoSign
  Skip signing (packages are then only installable via loose-file registration with developer mode).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\build.ps1
  powershell -ExecutionPolicy Bypass -File windows\scripts\uwp\build.ps1 -Configuration Debug -Architectures x64
#>
[CmdletBinding()]
param(
    [ValidateSet('Debug', 'Release')]
    [string]$Configuration = 'Release',

    [ValidateSet('x64', 'x86', 'ARM')]
    [string[]]$Architectures = @('x64', 'x86', 'ARM'),

    [switch]$UsePlaceholder,
    [switch]$SkipRestore,
    [switch]$SkipBundle,
    [switch]$NoSign,

    [string]$MSBuildPath = '',
    [string]$SignToolPath = '',
    [string]$MakeAppxPath = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$windowsDir = (Resolve-Path (Join-Path $scriptDir '..\..')).Path
$repoRoot = (Resolve-Path (Join-Path $windowsDir '..')).Path
$projectDir = Join-Path $windowsDir 'ZygoteUwp'
$projectFile = Join-Path $projectDir 'ZygoteUwp.csproj'
$packageDir = Join-Path $windowsDir 'package'
$distDir = Join-Path $windowsDir 'web\dist'
$wwwDir = Join-Path $projectDir 'Assets\www'
$hostJs = Join-Path $projectDir 'host\zygote-uwp-host.js'
$placeholderDir = Join-Path $projectDir 'placeholder'
$signDir = Join-Path $scriptDir '.signing'
$pfxPath = Join-Path $signDir 'ZygoteUwp_TemporaryKey.pfx'
$cerPath = Join-Path $signDir 'ZygoteUwp_TemporaryKey.cer'
$thumbPath = Join-Path $signDir 'thumbprint.txt'

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Find-Tool([string]$Explicit, [string[]]$Candidates, [string]$Name) {
    if ($Explicit -and (Test-Path $Explicit)) { return (Resolve-Path $Explicit).Path }
    foreach ($c in $Candidates) {
        if ($c -and (Test-Path $c)) { return (Resolve-Path $c).Path }
    }
    throw "Could not find $Name. Pass it explicitly or install the VS2017 / Windows SDK 10.0.15063.0 components."
}

$msbuildCandidates = @(
    'D:\Apps\VS2017\MSBuild\15.0\Bin\MSBuild.exe',
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2017\Community\MSBuild\15.0\Bin\MSBuild.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2017\Professional\MSBuild\15.0\Bin\MSBuild.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2017\Enterprise\MSBuild\15.0\Bin\MSBuild.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2017\BuildTools\MSBuild\15.0\Bin\MSBuild.exe')
)
$msbuild = Find-Tool $MSBuildPath $msbuildCandidates 'MSBuild.exe (Visual Studio 2017)'

# Locate the Windows 10 SDK tools (prefer 10.0.15063.0, the SDK this project targets).
$kitsRoot = 'D:\Windows Kits\10\'
try {
    $regRoot = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots' -Name KitsRoot10 -ErrorAction Stop).KitsRoot10
    if ($regRoot) { $kitsRoot = $regRoot }
} catch { }
$sdkVersionCandidates = @('10.0.15063.0', '10.0.14393.0', '10.0.19041.0')
$sdkBin = $null
foreach ($v in $sdkVersionCandidates) {
    $candidate = Join-Path $kitsRoot "bin\$v\x64"
    if (Test-Path (Join-Path $candidate 'signtool.exe')) { $sdkBin = $candidate; break }
}
if (-not $sdkBin) {
    $binRoot = Join-Path $kitsRoot 'bin'
    if (Test-Path $binRoot) {
        foreach ($d in (Get-ChildItem $binRoot -Directory | Sort-Object Name -Descending)) {
            $candidate = Join-Path $d.FullName 'x64'
            if (Test-Path (Join-Path $candidate 'signtool.exe')) { $sdkBin = $candidate; break }
        }
    }
}
if (-not $sdkBin) { throw "Could not find signtool.exe under $kitsRoot\bin." }
$signtool = Find-Tool $SignToolPath @((Join-Path $sdkBin 'signtool.exe')) 'signtool.exe'
$makeappx = Find-Tool $MakeAppxPath @((Join-Path $sdkBin 'makeappx.exe')) 'makeappx.exe'

# Read package version from the manifest so artifact names stay in sync.
$manifestPath = Join-Path $projectDir 'Package.appxmanifest'
[xml]$manifestXml = Get-Content -Path $manifestPath -Raw -Encoding UTF8
$packageVersion = [string]$manifestXml.Package.Identity.Version
$packageIdentity = [string]$manifestXml.Package.Identity.Name
Write-Host "Zygote Music UWP build"
Write-Host "  repo:          $repoRoot"
Write-Host "  project:       $projectFile"
Write-Host "  configuration: $Configuration"
Write-Host "  architectures: $($Architectures -join ', ')"
Write-Host "  version:       $packageVersion ($packageIdentity)"
Write-Host "  MSBuild:       $msbuild"
Write-Host "  SDK tools:     $sdkBin"

New-Item -ItemType Directory -Force -Path $packageDir | Out-Null

# ----------------------------------------------------------------------------------------------------
# 1. Stage the web bundle into Assets\www
# ----------------------------------------------------------------------------------------------------
Write-Step "Staging web bundle into Assets\www"
if (Test-Path $wwwDir) { Remove-Item -Recurse -Force $wwwDir }
New-Item -ItemType Directory -Force -Path $wwwDir | Out-Null
$distIndex = Join-Path $distDir 'index.html'
if ($UsePlaceholder -or -not (Test-Path $distIndex)) {
    Copy-Item -Path (Join-Path $placeholderDir '*') -Destination $wwwDir -Recurse -Force
    Write-Host "  staged: placeholder self-test page (windows\web\dist\index.html not found or -UsePlaceholder)"
} else {
    Copy-Item -Path (Join-Path $distDir '*') -Destination $wwwDir -Recurse -Force
    Write-Host "  staged: windows\web\dist -> Assets\www"
}
if (-not (Test-Path $hostJs)) { throw "Missing host marker script: $hostJs" }
Copy-Item -Path $hostJs -Destination (Join-Path $wwwDir 'zygote-uwp-host.js') -Force

$indexPath = Join-Path $wwwDir 'index.html'
$html = [System.IO.File]::ReadAllText($indexPath, [System.Text.Encoding]::UTF8)
if ($html -notmatch 'zygote-uwp-host\.js') {
    $tag = '<script src="./zygote-uwp-host.js"></script>' + "`n    "
    $match = [regex]::Match($html, '<script\b', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if ($match.Success) {
        $html = $html.Substring(0, $match.Index) + $tag + $html.Substring($match.Index)
    } else {
        $html = [regex]::Replace($html, '(?i)</head>', ($tag + '</head>'), 1)
    }
    Write-Host "  injected: zygote-uwp-host.js as the first script in index.html"
} else {
    Write-Host "  index.html already references zygote-uwp-host.js"
}

# Cache-bust the main bundle/CSS with a content hash. ms-appx-web content can otherwise be served from
# the WebView's cache across rebuilds of the same package version.
function Add-CacheBuster([string]$Html, [string]$RelativePath, [string]$Attribute) {
    $file = Join-Path $wwwDir ($RelativePath -replace '/', '\')
    if (-not (Test-Path $file)) { return $Html }
    $hash = (Get-FileHash -Path $file -Algorithm SHA256).Hash.Substring(0, 10).ToLowerInvariant()
    $pattern = [regex]::Escape($RelativePath) + '(?:\?v=[0-9a-f]+)?'
    $replacement = $RelativePath + '?v=' + $hash
    return [regex]::Replace($Html, $pattern, $replacement)
}
$html = Add-CacheBuster $html './assets/app.js' 'src'
$html = Add-CacheBuster $html './assets/style.css' 'href'
[System.IO.File]::WriteAllText($indexPath, $html, (New-Object System.Text.UTF8Encoding($false)))
$scriptTag = [regex]::Match($html, '<script[^>]*assets/app\.js[^>]*>').Value
$styleTag = [regex]::Match($html, '<link[^>]*assets/style\.css[^>]*>').Value
if ($scriptTag) { Write-Host "  bundle:  $scriptTag" }
if ($styleTag) { Write-Host "  styles:  $styleTag" }

# EdgeHTML WebView exposes window.external.notify only during HTML parsing (it is already absent when
# the <head> scripts run, and gone again by the time deferred bundle scripts execute). Capture the native
# method from an inline script that runs while the body is parsed, and keep window.external.notify
# callable for the bundle. The placeholder page and the real bundle both go through this injection.
if ($html -notmatch '__ZYGOTE_NATIVE_NOTIFY__') {
    $capture = '<script>(function(){try{var e=window.external;var h=window.__ZYGOTE_HOST_EXT__||(window.__ZYGOTE_HOST_EXT__={});if(e&&typeof e.notify==="function"){var n=e.notify;window.__ZYGOTE_NATIVE_NOTIFY__=function(m){return n.call(e,m)};var w=function(m){return window.__ZYGOTE_NATIVE_NOTIFY__(m)};try{e.notify=w}catch(a){}try{Object.defineProperty(e,"notify",{configurable:true,writable:true,value:w})}catch(a){}h.capturedNotify=true;h.notifyAtCapture="function"}else{h.notifyAtCapture="missing"}}catch(x){}})();</script>'
    if ($html -match '(?i)</body>') {
        $html = [regex]::Replace($html, '(?i)</body>', ($capture + "`n</body>"), 1)
    } else {
        $html = [regex]::Replace($html, '(?i)</head>', ($capture + "`n</head>"), 1)
    }
    [System.IO.File]::WriteAllText($indexPath, $html, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "  injected: parse-time window.external.notify capture"
}
$stagedFiles = Get-ChildItem $wwwDir -Recurse -File
$stagedBytes = ($stagedFiles | Measure-Object -Property Length -Sum).Sum
Write-Host "  staged $($stagedFiles.Count) files, $([math]::Round($stagedBytes / 1MB, 2)) MB"

# ----------------------------------------------------------------------------------------------------
# 2. Dev signing certificate (self-signed, current user only, no admin required)
# ----------------------------------------------------------------------------------------------------
function Ensure-DevCertificate {
    if (-not (Test-Path $signDir)) { New-Item -ItemType Directory -Force -Path $signDir | Out-Null }
    $subject = 'CN=Zygote Music Dev'
    $cert = $null
    if (Test-Path $pfxPath) {
        try {
            $candidate = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($pfxPath)
            if ($candidate.HasPrivateKey) { $cert = $candidate }
        } catch { $cert = $null }
    }
    if (-not $cert) {
        $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $subject -and $_.HasPrivateKey } | Sort-Object NotAfter -Descending | Select-Object -First 1
        if (-not $cert) {
            Write-Host "  creating self-signed code-signing certificate '$subject' in CurrentUser\My"
            $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject -FriendlyName 'Zygote Music Dev Signing' -CertStoreLocation 'Cert:\CurrentUser\My' -KeyUsage DigitalSignature -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(5) -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256
        }
        # Passwordless PFX so signtool can use it non-interactively. This is a development-only key.
        $pfxBytes = $cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx)
        [System.IO.File]::WriteAllBytes($pfxPath, $pfxBytes)
    }
    Export-Certificate -Cert $cert -FilePath $cerPath -Type CERT -Force | Out-Null
    Set-Content -Path $thumbPath -Value $cert.Thumbprint -Encoding ASCII
    $trusted = Get-ChildItem Cert:\CurrentUser\TrustedPeople -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $cert.Thumbprint }
    if (-not $trusted) {
        try {
            Import-Certificate -FilePath $cerPath -CertStoreLocation 'Cert:\CurrentUser\TrustedPeople' -ErrorAction Stop | Out-Null
            Write-Host "  trusted public certificate in CurrentUser\TrustedPeople"
        } catch {
            Write-Warning "Could not add the dev certificate to CurrentUser\TrustedPeople: $($_.Exception.Message)"
        }
    }
    return $cert
}

$cert = $null
if (-not $NoSign) {
    Write-Step "Ensuring development signing certificate"
    $cert = Ensure-DevCertificate
    Write-Host "  subject: $($cert.Subject)  thumbprint: $($cert.Thumbprint)"
    if (Test-Path $pfxPath) {
        $pfxCheck = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($pfxPath)
        if ($pfxCheck.Thumbprint -ne $cert.Thumbprint) {
            # PFX and exported cert diverged (e.g. stale .signing folder); make them match.
            $pfxBytes = $cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx)
            [System.IO.File]::WriteAllBytes($pfxPath, $pfxBytes)
            Write-Host "  refreshed passwordless PFX from the current certificate"
        }
    }
}

# ----------------------------------------------------------------------------------------------------
# 3. Restore + build/package per architecture
# ----------------------------------------------------------------------------------------------------
$env:MSBUILDDISABLENODEREUSE = '1'
$built = @()
$dependencySources = @{}
$appPackagesRoot = Join-Path $projectDir 'AppPackages'

foreach ($arch in $Architectures) {
    $plat = $arch
    Write-Step "Building $Configuration | $plat (appx)"
    $started = Get-Date
    $msbuildArgs = @(
        $projectFile,
        '/nologo',
        '/m',
        '/nr:false',
        '/v:minimal',
        "/p:Configuration=$Configuration",
        "/p:Platform=$plat",
        '/p:AppxBundle=Never',
        '/p:GenerateAppxPackageOnBuild=true',
        '/p:AppxPackageSigningEnabled=false'
    )
    if (-not $SkipRestore) {
        $msbuildArgs += '/restore'
    }
    & $msbuild @msbuildArgs
    if ($LASTEXITCODE -ne 0) {
        throw "MSBuild failed for $Configuration|$plat (exit code $LASTEXITCODE)."
    }

    # Locate the freshly produced appx. MSBuild names Debug packages `ZygoteUwp_<ver>_<arch>_Debug.appx`
    # and Release packages `ZygoteUwp_<ver>_<arch>.appx` (folder `..._<arch>_Test` for Release).
    $allAppx = @(Get-ChildItem -Path $appPackagesRoot -Recurse -Filter "ZygoteUwp_${packageVersion}_${plat}*.appx" -ErrorAction SilentlyContinue |
        Where-Object { $Configuration -eq 'Debug' -or $_.Name -notmatch '_Debug' })
    $appx = $allAppx | Where-Object { $_.LastWriteTime -ge $started.AddMinutes(-2) } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $appx) {
        # Fall back to the newest matching appx (timestamp resolution can be coarse on some file systems).
        $appx = $allAppx | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    }
    if (-not $appx) {
        throw "Build succeeded but no .appx was found under $appPackagesRoot for $plat/$Configuration."
    }

    $artifactName = "ZygoteMusic_${packageVersion}_${plat}_${Configuration}.appx"
    $artifactPath = Join-Path $packageDir $artifactName
    Copy-Item -Path $appx.FullName -Destination $artifactPath -Force
    $dependencySource = Join-Path $appx.DirectoryName 'Dependencies'
    if (Test-Path -LiteralPath $dependencySource) {
        $dependencySources[$arch] = $dependencySource
    }

    if (-not $NoSign) {
        & $signtool sign /fd SHA256 /f $pfxPath $artifactPath | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "signtool failed for $artifactPath" }
    }
    $sizeMB = [math]::Round((Get-Item $artifactPath).Length / 1MB, 2)
    Write-Host "  -> $artifactPath ($sizeMB MB, signed=$(-not $NoSign))"
    $built += [pscustomobject]@{ Arch = $arch; Path = $artifactPath; Name = $artifactName }
}

# ----------------------------------------------------------------------------------------------------
# 4. Bundle (all three architectures) + checksums
# ----------------------------------------------------------------------------------------------------
$bundlePath = $null
if (-not $SkipBundle -and $Architectures.Count -ge 2 -and $built.Count -eq $Architectures.Count) {
    Write-Step "Creating appxbundle"
    # Build the bundle in a private temp workspace and launch makeappx with redirected stdout/stderr and a
    # hard timeout. Piping makeappx output (or using /v) through PowerShell can hang when the script itself
    # runs under a redirected/background host; this form is reliable in both interactive and background runs.
    $bundleWork = Join-Path $env:TEMP ("zygote-bundle-" + [guid]::NewGuid().ToString('N'))
    $bundleStage = Join-Path $bundleWork 'payload'
    New-Item -ItemType Directory -Force -Path $bundleStage | Out-Null
    foreach ($b in $built) {
        Copy-Item -Path $b.Path -Destination (Join-Path $bundleStage $b.Name) -Force
    }
    $bundleName = "ZygoteMusic_${packageVersion}_${Configuration}.appxbundle"
    $tmpBundle = Join-Path $bundleWork $bundleName
    $bundlePath = Join-Path $packageDir $bundleName
    $makeOut = Join-Path $bundleWork 'makeappx.out.log'
    $makeErr = Join-Path $bundleWork 'makeappx.err.log'
    $makeProc = Start-Process -FilePath $makeappx -ArgumentList @('bundle', '/d', "`"$bundleStage`"", '/p', "`"$tmpBundle`"", '/o') -PassThru -WindowStyle Hidden -RedirectStandardOutput $makeOut -RedirectStandardError $makeErr
    $makeDone = $false
    try {
        Wait-Process -Id $makeProc.Id -Timeout 180 -ErrorAction Stop
        $makeDone = $true
    } catch {
        try { Stop-Process -Id $makeProc.Id -Force -ErrorAction SilentlyContinue } catch { }
    }
    if (-not $makeDone -or -not (Test-Path $tmpBundle)) {
        Get-Content $makeOut, $makeErr -ErrorAction SilentlyContinue | Select-Object -Last 20 | Out-Host
        Remove-Item -Recurse -Force $bundleWork -ErrorAction SilentlyContinue
        throw "makeappx bundle failed or timed out (finished=$makeDone, output exists=$(Test-Path $tmpBundle))."
    }
    Get-Content $makeOut -ErrorAction SilentlyContinue | Select-Object -Last 3 | Out-Host
    if (-not $NoSign) {
        # Sign under the real .appxbundle name in the temp workspace; signtool rejects odd double extensions.
        & $signtool sign /fd SHA256 /f $pfxPath $tmpBundle | Out-Host
        if ($LASTEXITCODE -ne 0) {
            Remove-Item -Recurse -Force $bundleWork -ErrorAction SilentlyContinue
            throw "signtool failed for $tmpBundle"
        }
    }
    Copy-Item -Path $tmpBundle -Destination $bundlePath -Force
    Remove-Item -Recurse -Force $bundleWork -ErrorAction SilentlyContinue
    $sizeMB = [math]::Round((Get-Item $bundlePath).Length / 1MB, 2)
    Write-Host "  -> $bundlePath ($sizeMB MB, signed=$(-not $NoSign))"
}
# Clean any staging folder left by older versions of this script.
$legacyStage = Join-Path $packageDir '.bundle-staging'
if (Test-Path $legacyStage) { Remove-Item -Recurse -Force $legacyStage -ErrorAction SilentlyContinue }

# Ship the framework dependencies MSBuild resolved for the built architectures
# (Microsoft.VCLibs.140.00 and Microsoft.NET.CoreRuntime.1.1, including the Debug VCLibs variant).
$dependenciesDir = Join-Path $packageDir 'Dependencies'
if (Test-Path -LiteralPath $dependenciesDir) { Remove-Item -Recurse -Force $dependenciesDir }
foreach ($arch in $Architectures) {
    if (-not $dependencySources.ContainsKey($arch)) { continue }
    $sourceRoot = $dependencySources[$arch]
    $archSource = Join-Path $sourceRoot $arch
    if (Test-Path -LiteralPath $archSource) {
        $archDestination = Join-Path $dependenciesDir $arch
        New-Item -ItemType Directory -Force -Path $archDestination | Out-Null
        foreach ($pattern in @('*.appx', '*.msix')) {
            Get-ChildItem -LiteralPath $archSource -Filter $pattern -File -ErrorAction SilentlyContinue | ForEach-Object {
                Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $archDestination $_.Name) -Force
            }
        }
    }
    # Architecture-neutral dependencies live directly under Dependencies\.
    foreach ($pattern in @('*.appx', '*.msix')) {
        Get-ChildItem -LiteralPath $sourceRoot -Filter $pattern -File -ErrorAction SilentlyContinue | ForEach-Object {
            New-Item -ItemType Directory -Force -Path $dependenciesDir | Out-Null
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $dependenciesDir $_.Name) -Force
        }
    }
}
$dependencyFiles = @()
if (Test-Path -LiteralPath $dependenciesDir) {
    $dependencyFiles = @(Get-ChildItem -LiteralPath $dependenciesDir -Recurse -File |
        Where-Object { $_.Extension -in '.appx', '.msix' } | Sort-Object FullName)
    if ($dependencyFiles.Count -eq 0) {
        Remove-Item -Recurse -Force $dependenciesDir -ErrorAction SilentlyContinue
    }
}

# Checksums for the package artifacts and bundled framework dependencies.
$artifacts = @(Get-ChildItem -Path $packageDir -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Extension -in '.appx', '.appxbundle', '.msix', '.msixbundle' })
$checksumEntries = @()
foreach ($a in ($artifacts | Sort-Object Name)) {
    $checksumEntries += [pscustomobject]@{ File = $a; Relative = $a.Name }
}
foreach ($d in $dependencyFiles) {
    $checksumEntries += [pscustomobject]@{
        File = $d
        Relative = $d.FullName.Substring($packageDir.Length + 1)
    }
}
$checksumLines = @()
foreach ($entry in ($checksumEntries | Sort-Object Relative)) {
    $hash = (Get-FileHash -Path $entry.File.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $checksumLines += "$hash  $($entry.Relative)"
}
if ($checksumLines.Count -gt 0) {
    [System.IO.File]::WriteAllLines((Join-Path $packageDir 'SHA256SUMS.txt'), $checksumLines, (New-Object System.Text.UTF8Encoding($false)))
}

# Keep the package folder self-contained: ship the public signing certificate and the
# install helper next to the artifacts so another PC can trust and sideload the app.
foreach ($helper in @('install.ps1', 'install.cmd')) {
    $helperSource = Join-Path $scriptDir $helper
    if (Test-Path -LiteralPath $helperSource) {
        Copy-Item -LiteralPath $helperSource -Destination (Join-Path $packageDir $helper) -Force
    }
}
if (-not $NoSign -and (Test-Path -LiteralPath $cerPath)) {
    Copy-Item -LiteralPath $cerPath -Destination (Join-Path $packageDir 'ZygoteUwp_TemporaryKey.cer') -Force
}

# ----------------------------------------------------------------------------------------------------
# 5. Distribution zip for this build (artifacts + certificate + installers + README + checksums)
# ----------------------------------------------------------------------------------------------------
Write-Step "Creating distribution zip"
$zipArchSuffix = if ($Architectures.Count -lt 3) { '_' + ($Architectures -join '-') } else { '' }
$zipBaseName = "ZygoteMusic_${packageVersion}_${Configuration}${zipArchSuffix}"
$zipPath = Join-Path $packageDir "$zipBaseName.zip"
$zipWork = Join-Path $env:TEMP ("zygote-zip-" + [guid]::NewGuid().ToString('N'))
$zipStage = Join-Path $zipWork $zipBaseName
New-Item -ItemType Directory -Force -Path $zipStage | Out-Null
try {
    $zipArtifacts = @()
    foreach ($b in $built) {
        $stagedArtifact = Join-Path $zipStage $b.Name
        Copy-Item -LiteralPath $b.Path -Destination $stagedArtifact -Force
        $zipArtifacts += $stagedArtifact
    }
    if ($bundlePath -and (Test-Path -LiteralPath $bundlePath)) {
        $stagedBundle = Join-Path $zipStage (Split-Path -Leaf $bundlePath)
        Copy-Item -LiteralPath $bundlePath -Destination $stagedBundle -Force
        $zipArtifacts += $stagedBundle
    }
    foreach ($extra in @('install.ps1', 'install.cmd', 'README.md')) {
        $extraSource = Join-Path $packageDir $extra
        if (Test-Path -LiteralPath $extraSource) {
            Copy-Item -LiteralPath $extraSource -Destination (Join-Path $zipStage $extra) -Force
        }
    }
    if (-not $NoSign -and (Test-Path -LiteralPath (Join-Path $packageDir 'ZygoteUwp_TemporaryKey.cer'))) {
        Copy-Item -LiteralPath (Join-Path $packageDir 'ZygoteUwp_TemporaryKey.cer') -Destination (Join-Path $zipStage 'ZygoteUwp_TemporaryKey.cer') -Force
    }
    $zipDependencyFiles = @()
    if (Test-Path -LiteralPath $dependenciesDir) {
        Copy-Item -LiteralPath $dependenciesDir -Destination (Join-Path $zipStage 'Dependencies') -Recurse -Force
        $zipDependencyFiles = @(Get-ChildItem -LiteralPath (Join-Path $zipStage 'Dependencies') -Recurse -File |
            Where-Object { $_.Extension -in '.appx', '.msix' } | Sort-Object FullName)
    }
    $zipChecksumEntries = @()
    foreach ($a in ($zipArtifacts | Sort-Object)) {
        $zipChecksumEntries += [pscustomobject]@{ File = $a; Relative = (Split-Path -Leaf $a) }
    }
    foreach ($d in $zipDependencyFiles) {
        $zipChecksumEntries += [pscustomobject]@{
            File = $d.FullName
            Relative = $d.FullName.Substring($zipStage.Length + 1)
        }
    }
    $zipChecksumLines = @()
    foreach ($entry in ($zipChecksumEntries | Sort-Object Relative)) {
        $hash = (Get-FileHash -LiteralPath $entry.File -Algorithm SHA256).Hash.ToLowerInvariant()
        $zipChecksumLines += "$hash  $($entry.Relative)"
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    if ($zipChecksumLines.Count -gt 0) {
        [System.IO.File]::WriteAllLines((Join-Path $zipStage 'SHA256SUMS.txt'), $zipChecksumLines, $utf8NoBom)
    }
    $mobileNote = if ($Architectures -contains 'ARM') {
        'Windows 10 Mobile: copy the ARM .appx, the .cer and Dependencies\ARM\*.appx to the phone; trust the .cer, install the ARM dependency packages if missing, then tap the app .appx; see README.md.'
    } else {
        'Windows 10 Mobile: use an ARM package from the Release zip; this build does not contain an ARM package.'
    }
    $dependencyInfo = if ($zipDependencyFiles.Count -gt 0) {
        @('', 'Dependencies:') + @($zipDependencyFiles | ForEach-Object { '  ' + $_.FullName.Substring($zipStage.Length + 1) })
    } else { @() }
    $buildInfo = @(
        'Zygote Music UWP distribution',
        "Version: $packageVersion",
        "Configuration: $Configuration",
        "Architectures: $($Architectures -join ', ')",
        "Built: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
        "Signed: $(-not $NoSign)",
        '',
        'Artifacts:'
    ) + @($zipArtifacts | Sort-Object | ForEach-Object { '  ' + (Split-Path -Leaf $_) }) + $dependencyInfo + @(
        '',
        'Verify the package files with SHA256SUMS.txt (PowerShell: Get-FileHash <file> -Algorithm SHA256).',
        'Desktop Windows: run install.cmd and accept the UAC prompt; it trusts the .cer and installs the matching framework dependencies automatically.',
        $mobileNote
    )
    [System.IO.File]::WriteAllLines((Join-Path $zipStage 'BUILD-INFO.txt'), $buildInfo, $utf8NoBom)
    Compress-Archive -Path $zipStage -DestinationPath $zipPath -CompressionLevel Optimal -Force -ErrorAction Stop
} catch {
    Remove-Item -Recurse -Force $zipWork -ErrorAction SilentlyContinue
    throw "Failed to create distribution zip ${zipPath}: $($_.Exception.Message)"
}
Remove-Item -Recurse -Force $zipWork -ErrorAction SilentlyContinue
$zipSizeMB = [math]::Round((Get-Item -LiteralPath $zipPath).Length / 1MB, 2)
Write-Host "  -> $zipPath ($zipSizeMB MB)"

Write-Step "Build summary"
Write-Host "  configuration: $Configuration"
Write-Host "  web bundle:    $(if ($UsePlaceholder -or -not (Test-Path $distIndex)) { 'placeholder self-test page' } else { 'windows\web\dist' })"
foreach ($a in ($artifacts | Sort-Object Name)) {
    Write-Host ("  {0,-52} {1,8:N2} MB" -f $a.Name, ($a.Length / 1MB))
}
Write-Host "  artifacts:     $packageDir"
Write-Host "  dependencies:  $($dependencyFiles.Count) package(s) in $dependenciesDir"
Write-Host "  checksums:     $(Join-Path $packageDir 'SHA256SUMS.txt')"
Write-Host "  zip:           $zipPath ($zipSizeMB MB)"
Write-Host ""
Write-Host "Done."
