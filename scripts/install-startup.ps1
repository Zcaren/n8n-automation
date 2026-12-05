param([string]$Root = (Split-Path -Parent $PSScriptRoot))

$envFile = Join-Path $Root ".env"
if (-not (Test-Path $envFile)) { throw ".env not found: $envFile" }

$secret = ""
Get-Content $envFile -Encoding UTF8 | ForEach-Object {
  if ($_ -match '^\s*TOAST_BRIDGE_SECRET\s*=\s*(.+)\s*$') { $secret = $Matches[1].Trim().Trim('"') }
}
if (-not $secret) { throw "TOAST_BRIDGE_SECRET missing in .env" }

$startup = [Environment]::GetFolderPath("Startup")
$vbsPath = Join-Path $startup "n8n-toast.vbs"
$serverPath = Join-Path $Root "scripts\toast-server.ps1"
$logPath = Join-Path $Root "data\toast-server.log"

$line = 'CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""' +
  $serverPath + '"" -Secret ""' + $secret + '"" -LogFile ""' + $logPath + '""", 0, False'
Set-Content -Path $vbsPath -Value $line -Encoding ASCII
Write-Host "Startup entry written: $vbsPath"

$summaryVbsPath = Join-Path $startup "n8n-boot-summary.vbs"
$nodeExe = "C:\Program Files\nodejs\node.exe"
$summaryScript = Join-Path $Root "scripts\boot-summary.mjs"
$summaryLine = 'CreateObject("WScript.Shell").Run """' + $nodeExe + '"" ""' + $summaryScript + '""", 0, False'
Set-Content -Path $summaryVbsPath -Value $summaryLine -Encoding ASCII
Write-Host "Startup entry written: $summaryVbsPath"
