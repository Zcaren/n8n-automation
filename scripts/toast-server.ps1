param(
  [int]$Port = 8787,
  [string]$Secret = "",
  [string]$LogFile = "",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

function Write-Log([string]$line) {
  if ($LogFile) {
    $dir = Split-Path -Parent $LogFile
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Add-Content -Path $LogFile -Value $line -Encoding UTF8
  }
}

function Show-Toast([string]$title, [string]$message) {
  if ($DryRun) {
    Write-Log ("[DRY-RUN] " + (ConvertTo-Json -Compress @{ title = $title; message = $message }))
    return
  }
  try {
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
    $template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
    $xml = $template.GetXml()
    $doc = New-Object Windows.Data.Xml.Dom.XmlDocument
    $doc.LoadXml($xml)
    $texts = $doc.GetElementsByTagName("text")
    $texts.Item(0).InnerText = $title
    $texts.Item(1).InnerText = $message
    $pageUrl = ""
    $actionLabel = "查看详情"
    if ($title -like "*简报*") {
      $pageUrl = "http://127.0.0.1:$Port/briefing"
      $actionLabel = "查看完整简报"
    } elseif ($title -like "*学业*" -or $title -like "*截止*") {
      $pageUrl = "http://127.0.0.1:$Port/deadlines"
      $actionLabel = "查看学业日程"
    } elseif ($title -like "*通知*") {
      $pageUrl = "http://127.0.0.1:$Port/notices"
      $actionLabel = "查看通知"
    }
    if ($pageUrl) {
      $doc.DocumentElement.SetAttribute("activationType", "protocol")
      $doc.DocumentElement.SetAttribute("launch", $pageUrl)
      $actions = $doc.CreateElement("actions")
      $action = $doc.CreateElement("action")
      $action.SetAttribute("content", $actionLabel)
      $action.SetAttribute("activationType", "protocol")
      $action.SetAttribute("arguments", $pageUrl)
      [void]$actions.AppendChild($action)
      [void]$doc.DocumentElement.AppendChild($actions)
    }
    $toast = [Windows.UI.Notifications.ToastNotification]::new($doc)
    $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
    Write-Log ("[TOAST-OK] " + $title)
  } catch {
    Write-Log ("[TOAST-ERR] " + $_.Exception.Message)
    try { & msg.exe $env:USERNAME ("{0}`n{1}" -f $title, $message) 2>$null } catch {}
  }
}

function Send-Response($stream, [int]$status, [string]$body, [string]$contentType = "application/json; charset=utf-8") {
  $reason = switch ($status) {
    200 { "OK" }
    400 { "Bad Request" }
    401 { "Unauthorized" }
    404 { "Not Found" }
    default { "OK" }
  }
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
  $head = "HTTP/1.1 $status $reason`r`nContent-Type: $contentType`r`nContent-Length: $($bytes.Length)`r`nConnection: close`r`n`r`n"
  $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
  $stream.Write($headBytes, 0, $headBytes.Length)
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
}

function Render-View([string]$scriptName) {
  $nodeExe = "C:\Program Files\nodejs\node.exe"
  $viewScript = "C:\Users\Mikasa\n8n\scripts\$scriptName"
  $tmpFile = Join-Path $env:TEMP ("view-" + [guid]::NewGuid().ToString("N") + ".html")
  & $nodeExe $viewScript $tmpFile 2>$null | Out-Null
  $html = ""
  if (Test-Path $tmpFile) {
    $html = Get-Content -Path $tmpFile -Raw -Encoding UTF8
    Remove-Item $tmpFile -Force -ErrorAction SilentlyContinue
  }
  if (-not $html -or -not $html.Trim()) {
    $html = "<!doctype html><html><body style='font-family:sans-serif;padding:40px'><h2>页面暂不可用</h2><p>请稍后重试。</p></body></html>"
  }
  Write-Log ("[VIEW] " + $scriptName + " served")
  return $html
}

$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $Port)
$listener.Start()
Write-Log ("[START] port=" + $Port + " dryRun=" + $DryRun)

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $stream = $client.GetStream()
    $stream.ReadTimeout = 5000
    $buffer = New-Object byte[] 8192
    $bytes = New-Object System.Collections.Generic.List[byte]
    $headerEnd = -1

    while ($true) {
      $n = $stream.Read($buffer, 0, $buffer.Length)
      if ($n -le 0) { break }
      for ($i = 0; $i -lt $n; $i++) { $bytes.Add($buffer[$i]) }
      $text = [System.Text.Encoding]::ASCII.GetString($bytes.ToArray())
      $headerEnd = $text.IndexOf("`r`n`r`n")
      if ($headerEnd -ge 0) { break }
      if ($bytes.Count -gt 65536) { break }
    }
    if ($headerEnd -lt 0) { continue }

    $all = $bytes.ToArray()
    $headerText = [System.Text.Encoding]::ASCII.GetString($all, 0, $headerEnd)
    $lines = $headerText -split "`r`n"
    $parts = $lines[0] -split " "
    $method = $parts[0]
    $path = $parts[1]

    $headers = @{}
    for ($i = 1; $i -lt $lines.Count; $i++) {
      $idx = $lines[$i].IndexOf(":")
      if ($idx -gt 0) {
        $headers[$lines[$i].Substring(0, $idx).Trim().ToLower()] = $lines[$i].Substring($idx + 1).Trim()
      }
    }

    $contentLength = 0
    if ($headers.ContainsKey("content-length")) {
      [int]::TryParse($headers["content-length"], [ref]$contentLength) | Out-Null
    }

    $bodyBytes = New-Object System.Collections.Generic.List[byte]
    for ($i = $headerEnd + 4; $i -lt $all.Length; $i++) { $bodyBytes.Add($all[$i]) }
    while ($bodyBytes.Count -lt $contentLength) {
      $n = $stream.Read($buffer, 0, $buffer.Length)
      if ($n -le 0) { break }
      for ($i = 0; $i -lt $n; $i++) { $bodyBytes.Add($buffer[$i]) }
    }
    $bodyText = [System.Text.Encoding]::UTF8.GetString($bodyBytes.ToArray())

    if ($method -eq "GET" -and $path -eq "/health") {
      Send-Response $stream 200 '{"ok":true}'
    } elseif ($method -eq "GET" -and $path -eq "/briefing") {
      Send-Response $stream 200 (Render-View "briefing-view.mjs") "text/html; charset=utf-8"
    } elseif ($method -eq "GET" -and $path -eq "/deadlines") {
      Send-Response $stream 200 (Render-View "deadlines-view.mjs") "text/html; charset=utf-8"
    } elseif ($method -eq "GET" -and $path -eq "/notices") {
      Send-Response $stream 200 (Render-View "notices-view.mjs") "text/html; charset=utf-8"
    } elseif ($method -eq "POST" -and $path -eq "/notify") {
      if ($Secret -and $headers["x-auth"] -ne $Secret) {
        Send-Response $stream 401 '{"ok":false,"error":"unauthorized"}'
      } else {
        $payload = $null
        try { $payload = $bodyText | ConvertFrom-Json } catch {}
        if (-not $payload -or -not $payload.title) {
          Send-Response $stream 400 '{"ok":false,"error":"invalid json"}'
        } else {
          Show-Toast ([string]$payload.title) ([string]$payload.message)
          Send-Response $stream 200 '{"ok":true}'
        }
      }
    } else {
      Send-Response $stream 404 '{"ok":false,"error":"not found"}'
    }
  } catch {
    Write-Log ("[ERR] " + $_.Exception.Message)
  } finally {
    $client.Close()
  }
}
