$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$server = Join-Path $root "scripts\toast-server.ps1"
$port = 18787
$secret = "test-secret-123"
$log = Join-Path $env:TEMP ("toast-test-" + [guid]::NewGuid().ToString("N") + ".log")

$proc = Start-Process -FilePath "powershell.exe" -ArgumentList @(
  "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $server,
  "-Port", $port, "-Secret", $secret, "-DryRun", "-LogFile", $log
) -PassThru -WindowStyle Hidden

function Wait-Health {
  for ($i = 0; $i -lt 20; $i++) {
    try {
      $r = Invoke-WebRequest -Uri "http://127.0.0.1:$port/health" -UseBasicParsing -TimeoutSec 2
      if ($r.StatusCode -eq 200) { return }
    } catch {}
    Start-Sleep -Milliseconds 300
  }
  throw "server did not start"
}

try {
  Wait-Health

  $authStatus = 0
  try {
    Invoke-WebRequest -Uri "http://127.0.0.1:$port/notify" -Method Post -Body '{"title":"t","message":"m"}' -ContentType "application/json" -UseBasicParsing -TimeoutSec 5 | Out-Null
    throw "expected 401 without X-Auth"
  } catch {
    $authStatus = [int]$_.Exception.Response.StatusCode
    if ($authStatus -ne 401) { throw "expected 401, got $authStatus" }
  }

  $body = '{"title":"测试标题","message":"测试内容"}'
  $r2 = Invoke-WebRequest -Uri "http://127.0.0.1:$port/notify" -Method Post `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($body)) `
    -ContentType "application/json; charset=utf-8" `
    -Headers @{ "X-Auth" = $secret } -UseBasicParsing -TimeoutSec 5
  if ($r2.StatusCode -ne 200) { throw "expected 200, got $($r2.StatusCode)" }

  Start-Sleep -Milliseconds 500
  $content = Get-Content -Path $log -Raw -Encoding UTF8
  if ($content -notmatch "测试标题") { throw "toast log missing expected content" }

  Write-Host "PASS: toast server health/auth/dry-run notify"
} finally {
  if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force }
  Remove-Item $log -ErrorAction SilentlyContinue
}
