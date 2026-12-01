<#
.SYNOPSIS
    Downloads the libmpv runtime required by AetherPlayer.Host.

.DESCRIPTION
    libmpv-2.dll is a 120 MB third-party binary and is not stored in Git
    (it exceeds GitHub's 100 MB per-file limit). It ships as a GitHub Release
    asset. This script fetches it, verifies the SHA256, and places it where
    AetherPlayer.Host.csproj expects it.

.PARAMETER Force
    Re-download even if the file already exists and matches.

.PARAMETER VerifyOnly
    Only check the existing file; do not download.

.EXAMPLE
    .\scripts\fetch-libmpv.ps1
#>
[CmdletBinding()]
param(
    [switch]$Force,
    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'

$ExpectedSha256 = '94FB87247732C59915CD59808BC582E843A71C22214B7B6C1E5563AA8149CEF4'
$ExpectedSize   = 125790720
$RepoRoot       = Split-Path -Parent $PSScriptRoot
$TargetDir      = Join-Path $RepoRoot 'native\AetherPlayer.Host\libmpv'
$TargetFile     = Join-Path $TargetDir 'libmpv-2.dll'
$AssetUrl       = 'https://github.com/evangel2022/aether-player-agent/releases/download/v1.0.0/libmpv-2.dll'

function Get-Sha256($path) {
    (Get-FileHash -Path $path -Algorithm SHA256).Hash.ToUpperInvariant()
}

# --- existing file check ---
if (Test-Path $TargetFile) {
    $size = (Get-Item $TargetFile).Length
    $hash = Get-Sha256 $TargetFile
    if ($size -eq $ExpectedSize -and $hash -eq $ExpectedSha256) {
        Write-Host "libmpv-2.dll already present and verified." -ForegroundColor Green
        Write-Host "  path  : $TargetFile"
        Write-Host "  size  : $size B"
        Write-Host "  sha256: $hash"
        exit 0
    }
    if ($VerifyOnly) {
        Write-Error "libmpv-2.dll present but does not match the expected hash.`n  expected: $ExpectedSha256`n  actual  : $hash"
        exit 1
    }
    Write-Warning "Existing libmpv-2.dll does not match; re-downloading."
}
elseif ($VerifyOnly) {
    Write-Error "libmpv-2.dll not found at $TargetFile"
    exit 1
}

# --- download ---
New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
$temp = "$TargetFile.download"

Write-Host "Downloading libmpv-2.dll (~120 MB)..."
try {
    # BITS is resumable; fall back to Invoke-WebRequest.
    Start-BitsTransfer -Source $AssetUrl -Destination $temp -ErrorAction Stop
} catch {
    Invoke-WebRequest -Uri $AssetUrl -OutFile $temp -UseBasicParsing
}

# --- verify before moving into place ---
$size = (Get-Item $temp).Length
$hash = Get-Sha256 $temp

if ($size -ne $ExpectedSize) {
    Remove-Item $temp -Force
    Write-Error "Downloaded file has wrong size: $size (expected $ExpectedSize). Refusing to install."
    exit 1
}
if ($hash -ne $ExpectedSha256) {
    Remove-Item $temp -Force
    Write-Error "Downloaded file has wrong SHA256:`n  expected: $ExpectedSha256`n  actual  : $hash`n  Refusing to install."
    exit 1
}

Move-Item -Path $temp -Destination $TargetFile -Force

Write-Host "libmpv-2.dll installed and verified." -ForegroundColor Green
Write-Host "  path  : $TargetFile"
Write-Host "  size  : $size B"
Write-Host "  sha256: $hash"
