# Start DialTip (API + dashboard) automatically when you sign in to this PC.
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
# To remove:  Unregister-ScheduledTask -TaskName "DialTip server" -Confirm:$false

$start = Join-Path $PSScriptRoot "start-office.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$start`""
# 30 s after sign-in, so Wi-Fi is up first
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$trigger.Delay = "PT30S"
# and every 5 minutes: restarts the API or dashboard if either has stopped
$watchdog = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "DialTip server" -Action $action -Trigger @($trigger, $watchdog) -Settings $settings `
    -Description "Starts the DialTip API (8000) and dashboard (3000) for the sales team" -Force | Out-Null
Write-Host "DialTip starts when $env:USERNAME signs in, and is restarted within 5 minutes if it stops." -ForegroundColor Green
