# Publish a new version of the DialTip rep app from the office PC.
# Rep apps signed in to this server pick it up by themselves (at start, or "Restart to update").
#
#   powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -Notes "Better transcripts"
#   powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -Version 0.3.0
#
# Without -Version the last number goes up by one (0.1.3 -> 0.1.4).
# Needs the signing key in %USERPROFILE%\.dialtip\ (updater.key + updater.password). Keep a backup
# of that folder: without the key, installed apps cannot be updated any more.

param(
    [string]$Version = "",
    [string]$Notes = ""
)
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path $root "apps\desktop"
$keyDir = Join-Path $env:USERPROFILE ".dialtip"
$updates = Join-Path $root "services\api\data\updates"

if (-not (Test-Path (Join-Path $keyDir "updater.key"))) {
    throw "Signing key not found in $keyDir. It was created when automatic updates were set up; restore it from your backup."
}

# 1. version: tauri.conf.json, package.json and Cargo.toml stay in step
$Version = node (Join-Path $PSScriptRoot "set-version.mjs") $desktop $Version
if ($LASTEXITCODE -ne 0) { throw "Could not set the version" }
Write-Host "Building DialTip $Version (takes a few minutes)..." -ForegroundColor Cyan

# 2. build + sign
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw (Join-Path $keyDir "updater.key")
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content -Raw (Join-Path $keyDir "updater.password")).Trim()
Push-Location $desktop
try {
    npx tauri build
    if ($LASTEXITCODE -ne 0) { throw "Build failed" }
} finally {
    Pop-Location
    Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY, Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
}

$nsis = Join-Path $desktop "src-tauri\target\release\bundle\nsis"
$exe = Get-ChildItem $nsis -Filter "*_${Version}_x64-setup.exe" | Select-Object -First 1
if (-not $exe -or -not (Test-Path "$($exe.FullName).sig")) { throw "Installer or its signature not found in $nsis" }

# 3. publish on this server
New-Item -ItemType Directory -Force $updates | Out-Null
Copy-Item $exe.FullName $updates -Force
$release = [ordered]@{
    version   = $Version
    notes     = $Notes
    pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    file      = $exe.Name
    signature = (Get-Content -Raw "$($exe.FullName).sig").Trim()
}
[IO.File]::WriteAllText((Join-Path $updates "release.json"), ($release | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))

# keep the last 3 installers
Get-ChildItem $updates -Filter "*-setup.exe" | Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 | Remove-Item -Force

Write-Host ""
Write-Host "Published DialTip $Version." -ForegroundColor Green
Write-Host "Rep apps update when they next start, or show 'Restart to update' within 30 minutes."
Write-Host "New laptop: open http://<this-pc-address>:8000/download to get the installer."
