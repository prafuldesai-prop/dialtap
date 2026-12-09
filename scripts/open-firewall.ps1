# One time, as administrator: let other PCs on the office network reach DialTip.
# Opens TCP 8000 (API) and 3000 (dashboard) for the Private network profile only.
#
#   Right-click PowerShell > Run as administrator, then:
#   powershell -ExecutionPolicy Bypass -File scripts\open-firewall.ps1

New-NetFirewallRule -DisplayName "DialTip API (8000)" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private
New-NetFirewallRule -DisplayName "DialTip dashboard (3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
Write-Host "Done. If the office Wi-Fi is marked Public in Windows, switch it to Private (Settings > Network)."
