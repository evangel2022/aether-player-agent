<#
.SYNOPSIS
    Downloads the libmpv runtime required by AetherPlayer.Host.

.DESCRIPTION
    libmpv-2.dll is a 120 MB third-party binary and is not stored in Git
    (it exceeds GitHub's 100 MB per-file limit). It ships as a GitHub Release
    asset. This script fetches it, verifies the SHA256, and places it where
    AetherPlayer.Host.csproj expects it.

    The repository is private, so the release asset cannot be downloaded
    anonymously. The script tries, in order:
      1. gh CLI (if installed and authenticated)
      2. GITHUB_TOKEN / GH_TOKEN environment variable
      3. anonymous HTTP (only works if the repository is made public)

.PARAMETER Force
    Re-download even if the file already exists and matches.

.PARAMETER VerifyOnly
    Only check the existing file; do not download.

.EXAMPLE
    .\scripts\fetch-libmpv.ps1

.EXAMPLE
    $env:GITHUB_TOKEN = 'ghp_...'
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
$RepoSlug       = 'evangel2022/aether-player-agent'
$AssetName      = 'libmpv-2.dll'

function Get-Sha256($path) {
    (Get-FileHash -Path $path -Algorithm SHA256).Hash.ToUpperInvariant()
}

# --- existing file check ---
if ((Test-Path $TargetFile) -and -not $Force) {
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

New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
$temp = "$TargetFile.download"
if (Test-Path $temp) { Remove-Item $temp -Force }

# --- pick a download strategy ---
$downloaded = $false

# 1) gh CLI
$gh = Get-Command gh -ErrorAction SilentlyContinue
if ($gh) {
    $authOk = $false
    try {
        gh auth status --hostname github.com *> $null
        $authOk = ($LASTEXITCODE -eq 0)
    }
    catch { $authOk = $false }

    if ($authOk) {
        Write-Host "Downloading via gh CLI (authenticated)..."
        $downloadDir = Split-Path -Parent $temp
        gh release download v1.0.0 --repo $RepoSlug --pattern $AssetName --dir $downloadDir --clobber
        if ($LASTEXITCODE -eq 0) {
            $produced = Join-Path $downloadDir $AssetName
            if (Test-Path $produced) {
                Move-Item -Path $produced -Destination $temp -Force
                $downloaded = $true
            }
        }
        if (-not $downloaded) {
            Write-Warning "gh release download failed (exit $LASTEXITCODE)."
        }
    }
    else {
        Write-Verbose "gh is installed but not authenticated."
    }
}

# 2) token
if (-not $downloaded) {
    $token = if ($env:GITHUB_TOKEN) { $env:GITHUB_TOKEN } elseif ($env:GH_TOKEN) { $env:GH_TOKEN } else { $null }
    if ($token) {
        Write-Host "Downloading via GITHUB_TOKEN..."
        $headers = @{
            Authorization          = "Bearer $token"
            Accept                 = 'application/octet-stream'
        }
        try {
            Invoke-WebRequest -Uri $AssetUrl -Headers $headers -OutFile $temp -UseBasicParsing
            $downloaded = $true
        }
        catch {
            Write-Warning "Token download failed: $($_.Exception.Message)"
        }
    }
}

# 3) anonymous (only works for a public repository)
if (-not $downloaded) {
    Write-Host "Downloading anonymously (requires a public repository)..."
    try {
        Invoke-WebRequest -Uri $AssetUrl -OutFile $temp -UseBasicParsing
        $downloaded = $true
    }
    catch {
        Write-Warning "Anonymous download failed: $($_.Exception.Message)"
    }
}

# --- hard stop: nothing was downloaded ---
if (-not $downloaded -or -not (Test-Path $temp)) {
    if (Test-Path $temp) { Remove-Item $temp -Force }
    Write-Error @"
Could not download libmpv-2.dll.

The repository is private, so the release asset needs authentication.
Do one of the following, then re-run this script:

  a) Install and authenticate the GitHub CLI, then re-run:
       gh auth login

  b) Set a token with 'repo' scope, then re-run in the same session:
       `$env:GITHUB_TOKEN = 'ghp_...'

  c) Download the asset manually from:
       $AssetUrl
     and save it to:
       $TargetFile
     (verify the SHA256 is $ExpectedSha256)

Asset URL: $AssetUrl
"@
    exit 1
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
