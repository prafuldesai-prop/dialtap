# Start DialTip on the office PC: the API (port 8000) and the admin dashboard (port 3000),
# both reachable from other machines on the office network.
#
#   powershell -ExecutionPolicy Bypass -File scripts\start-office.ps1
#
# First time only: run scripts\open-firewall.ps1 as administrator, and build the dashboard
# (this script does it when apps\web\.next is missing).

$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root "services\api\.venv\Scripts\python.exe"
if (-not (Test-Path $python)) {
    Write-Host "Python environment missing. Run the one-time setup in README.md first." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path (Join-Path $root "apps\web\.next\BUILD_ID"))) {
    Write-Host "Building the dashboard (first run only)..."
    npm --prefix (Join-Path $root "apps\web") run build
}

function Test-Listening($port) {
    [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
}

# Safe to run any number of times (the task runs it every 5 minutes): only starts what is not
# running. Output goes to services\api\data\logs\ (one file per start), no windows to close by mistake.
$logs = Join-Path $root "services\api\data\logs"
New-Item -ItemType Directory -Force $logs | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$watch = Join-Path $logs "restarts.log"

if (Test-Listening 8000) {
    Write-Host "API already running on port 8000."
} else {
    Add-Content $watch "$(Get-Date -Format s) starting API"
    Start-Process -FilePath $python -WorkingDirectory $root -WindowStyle Hidden -ArgumentList @(
        "-m", "uvicorn", "app.main:app", "--app-dir", "services\api", "--host", "0.0.0.0", "--port", "8000"
    ) -RedirectStandardOutput (Join-Path $logs "api-$stamp.out.log") -RedirectStandardError (Join-Path $logs "api-$stamp.log")
}

if (Test-Listening 3000) {
    Write-Host "Dashboard already running on port 3000."
} else {
    Add-Content $watch "$(Get-Date -Format s) starting dashboard"
    Start-Process -FilePath "cmd.exe" -WorkingDirectory $root -WindowStyle Hidden -ArgumentList @(
        "/c", "npm --prefix apps\web run start"
    ) -RedirectStandardOutput (Join-Path $logs "web-$stamp.log") -RedirectStandardError (Join-Path $logs "web-$stamp.err.log")
}

# keep the last 20 starts of each (two files per start)
foreach ($kind in "api-*.log", "web-*.log") {
    Get-ChildItem $logs -Filter $kind | Sort-Object LastWriteTime -Descending | Select-Object -Skip 40 | Remove-Item -Force -ErrorAction SilentlyContinue
}

$ips = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.PrefixOrigin -ne "WellKnown" -and $_.InterfaceAlias -notlike "vEthernet*" } |
    Select-Object -ExpandProperty IPAddress

Write-Host ""
Write-Host "DialTip is running (in the background; logs in services\api\data\logs)." -ForegroundColor Green
foreach ($ip in $ips) {
    Write-Host "  Admin dashboard:  http://${ip}:3000"
    Write-Host "  Server address for the reps' DialTip app:  $ip"
}
Write-Host "Keep this PC on and awake while the team is calling."
