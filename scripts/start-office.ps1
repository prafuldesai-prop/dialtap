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

Start-Process -FilePath $python -WorkingDirectory $root -ArgumentList @(
    "-m", "uvicorn", "app.main:app", "--app-dir", "services\api", "--host", "0.0.0.0", "--port", "8000"
) -WindowStyle Minimized

Start-Process -FilePath "npm.cmd" -WorkingDirectory $root -ArgumentList @(
    "--prefix", "apps\web", "run", "start"
) -WindowStyle Minimized

$ips = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.PrefixOrigin -ne "WellKnown" -and $_.InterfaceAlias -notlike "vEthernet*" } |
    Select-Object -ExpandProperty IPAddress

Write-Host ""
Write-Host "DialTip is starting (two minimized windows)." -ForegroundColor Green
foreach ($ip in $ips) {
    Write-Host "  Admin dashboard:  http://${ip}:3000"
    Write-Host "  Server address for the reps' DialTip app:  $ip"
}
Write-Host "Keep this PC on and awake while the team is calling."
