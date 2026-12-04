# n8n 求职简报与定时提醒自动化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在本机 Windows 上用 Docker 运行 n8n，实现每日 8:00/12:30 求职简报（腾讯校招 + 大厂网申日程 + 今日提醒）与每 10 分钟定时提醒，通过 PushPlus 微信 + Windows 桌面 Toast 双通道推送。

**Architecture:** Docker Compose 运行 n8n 单容器；宿主 PowerShell 提供本地 HTTP → Windows Toast 通知桥；n8n 内 WF1（每日简报）/WF2（定时提醒）两个定时工作流共用 WF3 通知子流程，WF4 为错误兜底。纯逻辑（解析、去重、日期计算、简报组装）放在 `lib/` 中用 Node 测试，构建脚本注入到工作流 Code 节点，避免重复实现。

**Tech Stack:** Docker Desktop (WSL2) · n8n (Docker) · n8n-mcp (MCP server) · PowerShell 5.1 · Node.js 24（测试与构建脚本）· PushPlus HTTP API · 腾讯校招公开 API · 牛客校招日程页面（SSR JSON）

**设计文档:** `docs/superpowers/specs/2026-12-04-n8n-job-and-reminder-automation-design.md`

---

## 文件结构

```
C:\Users\Mikasa\n8n\
├─ compose.yaml                         # n8n 容器定义
├─ .env.example                         # 环境变量模板（提交）
├─ .env                                 # 实际密钥（gitignore，不提交）
├─ .gitignore                           # 忽略 .env / data / *.final.json
├─ data\
│  ├─ config.json                       # 关注公司等配置（用户可改）
│  ├─ todos.json                        # 提醒清单（用户可改）
│  └─ logs\.gitkeep                     # 发送日志目录
├─ scripts\
│  ├─ toast-server.ps1                  # 桌面通知桥（TcpListener + WinRT Toast）
│  ├─ install-startup.ps1               # 写入启动文件夹 VBS
│  └─ build-workflows.mjs               # 合并 lib+glue → workflows/*.final.json
├─ lib\
│  ├─ sources-core.js                   # 腾讯/牛客解析、关注过滤、岗位去重
│  ├─ reminders-core.js                 # 到期提醒计算（once/daily/weekly + 补发）
│  └─ digest-core.js                    # 简报 Markdown 组装
├─ tests\
│  ├─ lib\sources-core.test.js
│  ├─ lib\reminders-core.test.js
│  ├─ lib\digest-core.test.js
│  └─ toast-server.test.ps1
├─ workflows\
│  ├─ src\wf0-test-notify.json          # 模板：通知测试工作流
│  ├─ src\wf1-daily-digest.json         # 模板：每日简报
│  ├─ src\wf2-reminders.json            # 模板：定时提醒
│  ├─ src\wf3-notify.json               # 模板：通知子流程
│  ├─ src\wf4-error-alert.json          # 模板：错误告警
│  ├─ code\wf1-input.js                 # 各 Code 节点的 glue 代码
│  ├─ code\wf1-tencent.js
│  ├─ code\wf1-nowcoder.js
│  ├─ code\wf1-digest.js
│  ├─ code\wf2-reminders.js
│  ├─ code\wf3-log.js
│  └─ *.final.json                      # 构建产物（gitignore）
└─ docs\superpowers\{specs,plans}\...   # 设计与计划文档
```

**职责边界：**
- `lib/*.core.js`：无依赖纯函数，可在 Node 与 n8n Code 节点运行（用 `typeof module` 守卫导出）。
- `workflows/code/*.js`：只含 n8n 运行时胶水（`$input`、`$()`、`Buffer`），通过构建脚本与 lib 拼接。
- `workflows/src/*.json`：工作流模板，Code 节点用 `__CODE:<NAME>__` 占位，Execute Workflow 用 `__WF3_ID__` 占位。

---

## Task 1: 安装 Docker Desktop 并验证

**Files:** 无（环境安装）

> **人工检查点**：安装需要 UAC 授权，可能重启。以下步骤由用户配合执行，完成后才能继续。

- [ ] **Step 1: 检查 WSL2 状态**

Run:
```bash
wsl --status
wsl -l -v
```
Expected: 显示 WSL 版本 2。若提示未安装或没有发行版，执行 Step 2。

- [ ] **Step 2: 启用 WSL2（若无）**

以管理员 PowerShell 运行：
```powershell
wsl --install --no-distribution
```
Expected: 安装完成后重启电脑（人工）。

- [ ] **Step 3: 安装 Docker Desktop**

Run:
```bash
winget install --id Docker.DockerDesktop -e --accept-source-agreements --accept-package-agreements
```
Expected: 安装成功。若 winget 下载慢或失败，人工从 https://www.docker.com/products/docker-desktop/ 下载安装包安装。

- [ ] **Step 4: 启动并设置开机自启（人工）**

1. 启动 Docker Desktop，接受许可协议。
2. Settings → General → 勾选 "Start Docker Desktop when you sign in"。
3. 等待左下角显示 "Engine running"。

- [ ] **Step 5: 验证 Docker 可用**

Run（Git Bash）:
```bash
"/c/Program Files/Docker/Docker/resources/bin/docker.exe" version
"/c/Program Files/Docker/Docker/resources/bin/docker.exe" run --rm hello-world
```
Expected: `version` 同时输出 Client 与 Server；hello-world 输出 "Hello from Docker!"。若提示找不到 docker，重开终端或使用上面的绝对路径。

- [ ] **Step 6: 镜像拉取失败时的兜底**

若 `docker pull` 超时：Docker Desktop → Settings → Docker Engine，加入镜像加速后 Apply & restart：
```json
{
  "registry-mirrors": ["https://docker.m.daocloud.io", "https://docker.xuanyuan.me", "https://docker.1ms.run"]
}
```
Expected: 重启后能拉取 `n8nio/n8n`。

---

## Task 2: 项目骨架与配置文件

**Files:**
- Create: `compose.yaml`
- Create: `.env.example`
- Create: `data/config.json`
- Create: `data/todos.json`
- Create: `data/logs/.gitkeep`
- Modify: `.gitignore`

- [ ] **Step 1: 写 compose.yaml**

```yaml
services:
  n8n:
    image: n8nio/n8n:latest
    container_name: n8n
    restart: unless-stopped
    ports:
      - "127.0.0.1:5678:5678"
    environment:
      - TZ=Asia/Shanghai
      - GENERIC_TIMEZONE=Asia/Shanghai
      - N8N_SECURE_COOKIE=false
      - 'N8N_ENCRYPTION_KEY=${N8N_ENCRYPTION_KEY:?N8N_ENCRYPTION_KEY missing in .env}'
      - PUSHPLUS_TOKEN=${PUSHPLUS_TOKEN}
      - 'TOAST_BRIDGE_SECRET=${TOAST_BRIDGE_SECRET:?TOAST_BRIDGE_SECRET missing in .env}'
      - N8N_BLOCK_ENV_ACCESS_IN_NODE=false
      - N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS=false
      - N8N_RESTRICT_FILE_ACCESS_TO=/data
      - 'NODES_EXCLUDE=["n8n-nodes-base.localFileTrigger"]'
    volumes:
      - ./n8n_data:/home/node/.n8n
      - ./data:/data
    logging:
      options:
        max-size: "10m"
        max-file: "3"
```

- [ ] **Step 2: 写 .env.example**

```dotenv
# n8n 加密密钥（首次生成后不要修改，否则已保存的凭据无法解密）
N8N_ENCRYPTION_KEY=change-me
# PushPlus token（微信扫码后获取，见 Task 4）
PUSHPLUS_TOKEN=
# 桌面通知桥共享密钥（32 位随机十六进制）
TOAST_BRIDGE_SECRET=change-me
```

- [ ] **Step 3: 生成 .env（随机密钥 + 空 PushPlus token）**

Run:
```bash
cd "C:/Users/Mikasa/n8n"
node -e "const c=require('crypto');const fs=require('fs');fs.writeFileSync('.env',['N8N_ENCRYPTION_KEY='+c.randomBytes(32).toString('hex'),'PUSHPLUS_TOKEN=','TOAST_BRIDGE_SECRET='+c.randomBytes(16).toString('hex')].join('\n')+'\n')"
node -e "console.log(require('fs').readFileSync('.env','utf8').replace(/=.*/g,'=***'))"
```
Expected: 三个键存在，密钥已随机生成。

- [ ] **Step 4: 写 data/config.json**

```json
{
  "watchCompanies": ["腾讯", "字节跳动", "阿里巴巴", "美团", "网易", "百度", "华为", "小米", "京东", "快手", "拼多多", "滴滴", "小红书", "哔哩哔哩", "大疆", "米哈游"],
  "catchUpHours": 24,
  "timezone": "Asia/Shanghai"
}
```

- [ ] **Step 5: 写 data/todos.json**

```json
{
  "reminders": [
    { "id": "novel-wed", "title": "写小说更新", "repeat": "weekly", "weekday": 3, "time": "20:00", "enabled": true },
    { "id": "water", "title": "起来喝水活动一下", "repeat": "daily", "time": "15:00", "channels": ["desktop"], "enabled": true }
  ]
}
```

- [ ] **Step 6: 写 data/logs/.gitkeep**

Run:
```bash
mkdir -p data/logs && touch data/logs/.gitkeep
```

- [ ] **Step 7: 更新 .gitignore**

把 `.gitignore` 内容替换为（保留配置文件入库、只忽略运行时状态与密钥）：
```gitignore
# 运行时数据与密钥，不入库
.env
n8n_data/
data/state-jobs.json
data/state-reminders.json
data/toast-server.log
data/*.bak
data/*.tmp
data/logs/*
!data/logs/.gitkeep
workflows/*.final.json

# 系统杂物
.DS_Store
Thumbs.db
```

- [ ] **Step 8: 验证 compose 配置**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && docker compose config >/dev/null && echo "COMPOSE OK"
```
Expected: `COMPOSE OK`。

- [ ] **Step 9: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add compose.yaml .env.example .gitignore data/config.json data/todos.json data/logs/.gitkeep
git commit -m "chore: 项目骨架与 n8n compose 配置"
```

---

## Task 3: 启动 n8n 并接入 n8n-mcp

**Files:** 无仓库文件（配置 MCP client）

> **人工检查点**：首次打开 n8n 需创建本地账号并复制 API key。

- [ ] **Step 1: 启动容器**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && docker compose up -d
docker compose ps
```
Expected: `n8n` 状态 Up。

- [ ] **Step 2: 等待并检查健康**

Run:
```bash
for i in $(seq 1 30); do code=$(curl -s --ssl-no-revoke -o /dev/null -w "%{http_code}" http://localhost:5678/healthz || true); [ "$code" = "200" ] && break; sleep 2; done; echo "healthz=$code"
```
Expected: `healthz=200`。

- [ ] **Step 3: 创建 n8n 本地账号 + API key（人工）**

1. 浏览器打开 http://localhost:5678
2. 创建 owner 账号（邮箱可随意，仅本地）。
3. 左下角 Settings → n8n API → Create an API key → 复制。

- [ ] **Step 4: 检查当前 MCP 配置**

Run:
```bash
claude mcp list
claude mcp get n8n-mcp
```
Expected: 显示 n8n-mcp（stdio，npx n8n-mcp）当前 env。记录原配置。

- [ ] **Step 5: 写入 N8N_API_URL / N8N_API_KEY**

Run（把 `<KEY>` 替换为 Step 3 的 key）：
```bash
claude mcp remove n8n-mcp --scope user
claude mcp add n8n-mcp --scope user --env N8N_API_URL=http://localhost:5678 --env N8N_API_KEY=<KEY> -- npx n8n-mcp
claude mcp get n8n-mcp
```
Expected: 配置中可见两个 env。若参数不识别，运行 `claude mcp add --help` 按提示调整。

- [ ] **Step 6: 重启会话并验证（人工）**

关闭并重新打开 Claude Code 会话，然后：
- 用 ToolSearch 查询 `select:mcp__n8n-mcp__n8n_health_check`。
- 调用 `n8n_health_check`。
Expected: 连通 `http://localhost:5678`，无报错。

- [ ] **Step 7: 提交（无文件变更则跳过）**

```bash
cd "C:/Users/Mikasa/n8n" && git status --short
```
Expected: 无变更（MCP 配置在 Claude 用户目录，不在仓库）。

---

## Task 4: 配置 PushPlus 微信推送

**Files:** `.env`（本地，不提交）

> **人工检查点**：需要微信扫码获取 token。

- [ ] **Step 1: 注册并获取 token（人工）**

1. 打开 https://www.pushplus.plus/
2. 微信扫码登录 → 进入「一对一推送」→ 复制 token。

- [ ] **Step 2: 写入 .env**

```bash
cd "C:/Users/Mikasa/n8n"
node -e "const fs=require('fs');let s=fs.readFileSync('.env','utf8');s=s.replace(/^PUSHPLUS_TOKEN=.*$/m,'PUSHPLUS_TOKEN=<TOKEN>');fs.writeFileSync('.env',s)"
```
把 `<TOKEN>` 替换为真实 token。

- [ ] **Step 3: 让容器读取新环境变量**

```bash
cd "C:/Users/Mikasa/n8n" && docker compose up -d --force-recreate n8n
```

- [ ] **Step 4: 直接测试 PushPlus**

```bash
TOKEN=$(grep '^PUSHPLUS_TOKEN=' "C:/Users/Mikasa/n8n/.env" | cut -d= -f2)
curl -s --ssl-no-revoke -X POST "https://www.pushplus.plus/send" -H "Content-Type: application/json" -d "{\"token\":\"$TOKEN\",\"title\":\"n8n 测试\",\"content\":\"PushPlus 配置成功\",\"template\":\"markdown\"}"
```
Expected: 微信收到消息；返回 JSON 中 `"code":200`。

- [ ] **Step 5: 验证容器内可见变量**

```bash
docker compose exec -T n8n sh -c 'echo ${PUSHPLUS_TOKEN:0:6}...'
```
Expected: 输出 token 前 6 位。

---

## Task 5: 桌面通知桥（TDD）

**Files:**
- Create: `tests/toast-server.test.ps1`
- Create: `scripts/toast-server.ps1`

- [ ] **Step 1: 写失败的测试**

`tests/toast-server.test.ps1`：
```powershell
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
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
cd "C:/Users/Mikasa/n8n"
powershell -NoProfile -ExecutionPolicy Bypass -File tests/toast-server.test.ps1
```
Expected: FAIL，报错包含 "server did not start"（脚本还不存在）。

- [ ] **Step 3: 实现 toast-server.ps1**

`scripts/toast-server.ps1`：
```powershell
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
    $toast = [Windows.UI.Notifications.ToastNotification]::new($doc)
    $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
    Write-Log ("[TOAST-OK] " + $title)
  } catch {
    Write-Log ("[TOAST-ERR] " + $_.Exception.Message)
    try { & msg.exe $env:USERNAME ("{0}`n{1}" -f $title, $message) 2>$null } catch {}
  }
}

function Send-Response($stream, [int]$status, [string]$body) {
  $reason = switch ($status) {
    200 { "OK" }
    400 { "Bad Request" }
    401 { "Unauthorized" }
    404 { "Not Found" }
    default { "OK" }
  }
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
  $head = "HTTP/1.1 $status $reason`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: $($bytes.Length)`r`nConnection: close`r`n`r`n"
  $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
  $stream.Write($headBytes, 0, $headBytes.Length)
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Flush()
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
```

- [ ] **Step 4: 运行测试确认通过**

Run:
```bash
powershell -NoProfile -ExecutionPolicy Bypass -File tests/toast-server.test.ps1
```
Expected: `PASS: toast server health/auth/dry-run notify`。

- [ ] **Step 5: 手动验证真实弹窗**

Run:
```bash
SECRET=$(grep '^TOAST_BRIDGE_SECRET=' "C:/Users/Mikasa/n8n/.env" | cut -d= -f2)
powershell -NoProfile -ExecutionPolicy Bypass -File "C:/Users/Mikasa/n8n/scripts/toast-server.ps1" -Port 8787 -Secret "$SECRET" -LogFile "C:/Users/Mikasa/n8n/data/toast-server.log" &
sleep 2
curl -s --ssl-no-revoke -X POST "http://127.0.0.1:8787/notify" -H "Content-Type: application/json" -H "X-Auth: $SECRET" -d '{"title":"桌面通知测试","message":"如果你看到这个弹窗，通知桥工作正常。"}'
```
Expected: Windows 右下角弹出 Toast。

- [ ] **Step 6: 停止测试进程**

Run:
```bash
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*toast-server.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
```

- [ ] **Step 7: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add scripts/toast-server.ps1 tests/toast-server.test.ps1
git commit -m "feat: 桌面通知桥（TcpListener + WinRT Toast）及测试"
```

---

## Task 6: 通知桥开机自启

**Files:**
- Create: `scripts/install-startup.ps1`

- [ ] **Step 1: 写安装脚本**

`scripts/install-startup.ps1`：
```powershell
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
```

- [ ] **Step 2: 安装到启动文件夹**

Run:
```bash
cd "C:/Users/Mikasa/n8n"
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install-startup.ps1
```
Expected: 输出 `Startup entry written: ...\Startup\n8n-toast.vbs`。

- [ ] **Step 3: 验证启动项**

Run:
```bash
STARTUP="$APPDATA/Microsoft/Windows/Start Menu/Programs/Startup"
cat "$STARTUP/n8n-toast.vbs"
```
Expected: 一行 VBS，包含 toast-server.ps1 路径与 secret 参数。

- [ ] **Step 4: 启动并验证健康**

Run:
```bash
wscript.exe "$APPDATA/Microsoft/Windows/Start Menu/Programs/Startup/n8n-toast.vbs"
sleep 2
curl -s --ssl-no-revoke http://127.0.0.1:8787/health
```
Expected: `{"ok":true}`。

- [ ] **Step 5: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add scripts/install-startup.ps1
git commit -m "feat: 通知桥开机自启（启动文件夹 VBS）"
```

---

## Task 7: 纯逻辑库 — sources-core（TDD）

**Files:**
- Create: `tests/lib/sources-core.test.js`
- Create: `lib/sources-core.js`

- [ ] **Step 1: 写失败测试**

`tests/lib/sources-core.test.js`：
```js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeTencentResponse,
  extractInitialState,
  extractNowcoderSchedules,
  normalizeNowcoderSchedules,
  filterWatchCompanies,
  diffJobs,
} = require('../../lib/sources-core.js');

test('normalizeTencentResponse maps positionList', () => {
  const out = normalizeTencentResponse({
    data: {
      positionList: [
        { postId: '1', positionTitle: 'AI应用工程师', projectName: '实习生', workCities: '深圳 北京', bgs: 'CSIG' },
      ],
    },
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'AI应用工程师');
  assert.equal(out[0].postId, '1');
});

test('normalizeTencentResponse tolerates errors', () => {
  assert.deepEqual(normalizeTencentResponse({ error: { message: 'x' } }), []);
  assert.deepEqual(normalizeTencentResponse(null), []);
});

test('extractInitialState handles braces inside strings', () => {
  const html = '<script>window.__INITIAL_STATE__={"a":"x}y","b":{"c":1}};</script>';
  assert.deepEqual(extractInitialState(html), { a: 'x}y', b: { c: 1 } });
});

test('extractNowcoderSchedules finds nested scheduleData', () => {
  const state = {
    pageProps: {
      scheduleData: {
        datas: [
          { companyId: 1, name: '腾讯', wangshenBeginDate: 1000, wangshenEndDate: 2000, cityList: ['深圳'] },
        ],
      },
    },
  };
  const html = 'window.__INITIAL_STATE__=' + JSON.stringify(state) + ';';
  const datas = extractNowcoderSchedules(html);
  assert.equal(datas.length, 1);
  assert.equal(datas[0].name, '腾讯');
});

test('filterWatchCompanies matches fuzzy names', () => {
  const list = [{ name: '腾讯科技' }, { name: '小卖部' }];
  assert.equal(filterWatchCompanies(list, ['腾讯']).length, 1);
});

test('diffJobs baseline marks seen but reports nothing', () => {
  const r = diffJobs({
    state: null,
    tencentJobs: [{ postId: '1', title: 'A' }],
    nowcoderSchedules: [],
    watchCompanies: ['腾讯'],
    nowMs: Date.parse('2026-12-04T08:00:00+08:00'),
  });
  assert.equal(r.baseline, true);
  assert.equal(r.newTencent.length, 0);
  assert.equal(r.nextState.initialized, true);
  assert.ok(r.nextState.sentJobs.tencent['1']);
});

test('diffJobs reports only unseen jobs afterwards and prunes older than 60d', () => {
  const now = Date.parse('2026-12-04T08:00:00+08:00');
  const state = {
    initialized: true,
    sentJobs: {
      tencent: {
        '1': new Date(now).toISOString(),
        '99': new Date(now - 70 * 864e5).toISOString(),
      },
      nowcoder: {},
    },
  };
  const r = diffJobs({
    state,
    tencentJobs: [{ postId: '1', title: 'A' }, { postId: '2', title: 'B' }],
    nowcoderSchedules: [],
    watchCompanies: [],
    nowMs: now,
  });
  assert.deepEqual(r.newTencent.map((j) => j.postId), ['2']);
  assert.ok(!r.nextState.sentJobs.tencent['99']);
  assert.ok(r.nextState.sentJobs.tencent['2']);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node --test tests/lib/
```
Expected: FAIL，`Cannot find module '../../lib/sources-core.js'`。

- [ ] **Step 3: 实现 lib/sources-core.js**

```js
// 纯函数库：腾讯/牛客数据解析与岗位去重。
// 该文件同时被 Node 测试和 n8n Code 节点使用（保持无外部依赖）。

function normalizeTencentResponse(payload) {
  const list = payload && payload.data && payload.data.positionList;
  if (!Array.isArray(list)) return [];
  return list
    .map((p) => ({
      postId: String(p.postId !== undefined && p.postId !== null ? p.postId : p.id || ''),
      title: p.positionTitle || '(未命名岗位)',
      project: p.projectName || '',
      cities: (p.workCities || '').trim(),
      bgs: (p.bgs || '').trim(),
    }))
    .filter((p) => p.postId);
}

function extractInitialState(html) {
  const marker = 'window.__INITIAL_STATE__=';
  const start = String(html || '').indexOf(marker);
  if (start === -1) throw new Error('INITIAL_STATE not found');
  let i = start + marker.length;
  while (i < html.length && html[i] !== '{') i++;
  const begin = i;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (; i < html.length; i++) {
    const ch = html[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(begin, i + 1));
    }
  }
  throw new Error('INITIAL_STATE JSON unbalanced');
}

function extractNowcoderSchedules(html) {
  const state = extractInitialState(html);
  const stack = [state];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object') continue;
    if (cur.scheduleData && Array.isArray(cur.scheduleData.datas)) return cur.scheduleData.datas;
    for (const v of Object.values(cur)) {
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  throw new Error('scheduleData not found');
}

function normalizeNowcoderSchedules(datas) {
  return (datas || [])
    .map((d) => ({
      companyId: String(d.companyId !== undefined && d.companyId !== null ? d.companyId : ''),
      name: d.name || '',
      begin: Number(d.wangshenBeginDate) || 0,
      end: Number(d.wangshenEndDate) || 0,
      cities: Array.isArray(d.cityList) ? d.cityList : [],
    }))
    .filter((d) => d.companyId && d.begin);
}

function filterWatchCompanies(schedules, watchCompanies) {
  const keywords = (watchCompanies || []).filter(Boolean);
  return (schedules || []).filter((s) => keywords.some((k) => String(s.name || '').includes(k)));
}

const JOB_TTL_MS = 60 * 24 * 3600 * 1000;

function pruneSentJobs(sentJobs, nowMs, ttlMs = JOB_TTL_MS) {
  const out = {};
  for (const [key, value] of Object.entries(sentJobs || {})) {
    const at = Date.parse(value);
    if (Number.isFinite(at) && nowMs - at < ttlMs) out[key] = value;
  }
  return out;
}

function diffJobs({ state, tencentJobs, nowcoderSchedules, watchCompanies, nowMs }) {
  const initialized = !!(state && state.initialized === true);
  const sentTencent = pruneSentJobs(state && state.sentJobs && state.sentJobs.tencent, nowMs);
  const sentNowcoder = pruneSentJobs(state && state.sentJobs && state.sentJobs.nowcoder, nowMs);

  const newTencent = (tencentJobs || []).filter((j) => !sentTencent[j.postId]);
  const watched = filterWatchCompanies(nowcoderSchedules, watchCompanies);
  const newNowcoder = watched.filter((s) => !sentNowcoder[`${s.companyId}_${s.begin}`]);

  const iso = new Date(nowMs).toISOString();
  const nextTencent = { ...sentTencent };
  const nextNowcoder = { ...sentNowcoder };
  const baseline = !initialized;

  if (baseline) {
    for (const j of tencentJobs || []) nextTencent[j.postId] = iso;
    for (const s of watched) nextNowcoder[`${s.companyId}_${s.begin}`] = iso;
  } else {
    for (const j of newTencent) nextTencent[j.postId] = iso;
    for (const s of newNowcoder) nextNowcoder[`${s.companyId}_${s.begin}`] = iso;
  }

  return {
    baseline,
    newTencent: baseline ? [] : newTencent,
    newNowcoder: baseline ? [] : newNowcoder,
    nextState: { version: 1, initialized: true, sentJobs: { tencent: nextTencent, nowcoder: nextNowcoder } },
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    normalizeTencentResponse,
    extractInitialState,
    extractNowcoderSchedules,
    normalizeNowcoderSchedules,
    filterWatchCompanies,
    pruneSentJobs,
    diffJobs,
    JOB_TTL_MS,
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node --test tests/lib/
```
Expected: 7 个测试全部 PASS。

- [ ] **Step 5: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add lib/sources-core.js tests/lib/sources-core.test.js
git commit -m "feat: 岗位数据解析与去重逻辑（含测试）"
```

---

## Task 8: 纯逻辑库 — reminders-core（TDD）

**Files:**
- Create: `tests/lib/reminders-core.test.js`
- Create: `lib/reminders-core.js`

- [ ] **Step 1: 写失败测试**

`tests/lib/reminders-core.test.js`：
```js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeDueReminders,
  computeTodayReminders,
} = require('../../lib/reminders-core.js');

const T = (s) => Date.parse(s);

test('once reminder fires within window', () => {
  const r = computeDueReminders({
    reminders: [{ id: 'a', title: '交作业', repeat: 'once', due: '2026-12-04T12:30:00+08:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T12:20:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T12:30:30+08:00'),
  });
  assert.equal(r.due.length, 1);
  assert.equal(r.due[0].id, 'a');
});

test('daily reminder fires at its time', () => {
  const r = computeDueReminders({
    reminders: [{ id: 'w', title: '喝水', repeat: 'daily', time: '15:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T14:50:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T15:00:05+08:00'),
  });
  assert.equal(r.due.length, 1);
});

test('weekly reminder fires only on its weekday', () => {
  const ok = computeDueReminders({
    reminders: [{ id: 'n', title: '写小说', repeat: 'weekly', weekday: 3, time: '20:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-02T19:50:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-02T20:00:10+08:00'),
  });
  assert.equal(ok.due.length, 1);

  const wrongDay = computeDueReminders({
    reminders: [{ id: 'n', title: '写小说', repeat: 'weekly', weekday: 3, time: '20:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T19:50:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T20:00:10+08:00'),
  });
  assert.equal(wrongDay.due.length, 0);
});

test('dedupe by fire key', () => {
  const key = 'a@2026-12-04T12:30:00+08:00';
  const r = computeDueReminders({
    reminders: [{ id: 'a', title: 'x', repeat: 'once', due: '2026-12-04T12:30:00+08:00' }],
    sentReminders: { [key]: 'sent' },
    lastCheckIso: '2026-12-04T12:20:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T12:31:00+08:00'),
  });
  assert.equal(r.due.length, 0);
});

test('catch-up within 24h marks isCatchUp', () => {
  const r = computeDueReminders({
    reminders: [{ id: 'a', title: 'x', repeat: 'once', due: '2026-12-03T20:00:00+08:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T12:00:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T12:30:00+08:00'),
  });
  assert.equal(r.due.length, 1);
  assert.equal(r.due[0].isCatchUp, true);
});

test('beyond catch-up window is skipped', () => {
  const r = computeDueReminders({
    reminders: [{ id: 'a', title: 'x', repeat: 'once', due: '2026-12-02T20:00:00+08:00' }],
    sentReminders: {},
    lastCheckIso: '2026-12-04T12:00:00+08:00',
    catchUpHours: 24,
    nowMs: T('2026-12-04T12:30:00+08:00'),
  });
  assert.equal(r.due.length, 0);
});

test('computeTodayReminders includes daily and matching weekly', () => {
  const now = T('2026-12-02T09:00:00+08:00'); // Wednesday
  const out = computeTodayReminders(
    [
      { id: 'd', title: '每日', repeat: 'daily', time: '15:00' },
      { id: 'w', title: '每周', repeat: 'weekly', weekday: 3, time: '20:00' },
      { id: 'w2', title: '别的日子', repeat: 'weekly', weekday: 1, time: '20:00' },
      { id: 'o', title: '一次性今天', repeat: 'once', due: '2026-12-02T18:00:00+08:00' },
    ],
    now,
  );
  assert.deepEqual(out.map((r) => r.id).sort(), ['d', 'o', 'w']);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node --test tests/lib/
```
Expected: FAIL，缺少 `reminders-core.js`。

- [ ] **Step 3: 实现 lib/reminders-core.js**

```js
// 纯函数库：提醒到期计算（Asia/Shanghai 固定 +08:00，无夏令时）。

const SH_OFFSET_MS = 8 * 3600 * 1000;
const REMINDER_TTL_MS = 60 * 24 * 3600 * 1000;
const DEFAULT_CHANNELS = ['wechat', 'desktop'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function localParts(ms) {
  const d = new Date(ms + SH_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
    dow: d.getUTCDay(),
  };
}

function localDayKey(ms) {
  const p = localParts(ms);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
}

function localIso(ms) {
  const p = localParts(ms);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}T${pad2(p.hh)}:${pad2(p.mm)}:00+08:00`;
}

function localTimeToday(nowMs, hh, mm) {
  const p = localParts(nowMs);
  return Date.UTC(p.y, p.m - 1, p.d, hh, mm, 0, 0) - SH_OFFSET_MS;
}

function parseHm(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  return { hh, mm };
}

function parseMs(value) {
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function isoWeekdayToJs(weekday) {
  const w = Number(weekday);
  if (w === 7) return 0;
  if (w >= 1 && w <= 6) return w;
  return null;
}

function normalizeChannels(channels) {
  const list = Array.isArray(channels) ? channels : [];
  const valid = list.filter((c) => c === 'wechat' || c === 'desktop');
  return valid.length ? Array.from(new Set(valid)) : DEFAULT_CHANNELS.slice();
}

function pruneSent(sent, nowMs, ttlMs = REMINDER_TTL_MS) {
  const out = {};
  for (const [key, value] of Object.entries(sent || {})) {
    const at = Date.parse(value);
    if (Number.isFinite(at) && nowMs - at < ttlMs) out[key] = value;
  }
  return out;
}

function buildReminderNotification(dueItems, nowMs) {
  if (!dueItems.length) return null;
  const title = dueItems.length === 1 ? `⏰ ${dueItems[0].title}` : `⏰ ${dueItems.length} 条提醒`;
  const lines = dueItems.map(
    (it) => `- ${it.title}${it.detail ? '：' + it.detail : ''}${it.isCatchUp ? '（补发）' : ''}`,
  );
  const markdown = `## ${title}\n\n${lines.join('\n')}\n\n> ${localIso(nowMs)}`;
  const shortText =
    lines.slice(0, 4).join('\n') + (dueItems.length > 4 ? `\n… 等 ${dueItems.length} 条` : '');
  const channels = Array.from(new Set(dueItems.flatMap((it) => it.channels)));
  return { title, markdown, shortText, channels };
}

function computeDueReminders({ reminders, sentReminders, lastCheckIso, catchUpHours, nowMs }) {
  const sent = pruneSent(sentReminders, nowMs);
  const catchUpMs = (Number(catchUpHours) || 0) * 3600 * 1000;
  const parsedLast = parseMs(lastCheckIso);
  const start = parsedLast === null ? nowMs - 10 * 60 * 1000 : parsedLast;
  const due = [];

  const consider = (r, occurrenceMs) => {
    if (occurrenceMs === null || occurrenceMs > nowMs) return;
    if (nowMs - occurrenceMs > catchUpMs) return;
    const fireKey = `${r.id}@${localIso(occurrenceMs)}`;
    if (sent[fireKey]) return;
    due.push({
      id: r.id,
      title: r.title || '(未命名提醒)',
      detail: r.detail || '',
      isCatchUp: occurrenceMs <= start,
      fireKey,
      occurrenceIso: localIso(occurrenceMs),
      channels: normalizeChannels(r.channels),
    });
  };

  for (const r of Array.isArray(reminders) ? reminders : []) {
    if (!r || r.enabled === false || !r.id || !r.title) continue;
    if (r.repeat === 'once') {
      consider(r, parseMs(r.due));
    } else if (r.repeat === 'daily') {
      const hm = parseHm(r.time);
      if (hm) consider(r, localTimeToday(nowMs, hm.hh, hm.mm));
    } else if (r.repeat === 'weekly') {
      const hm = parseHm(r.time);
      const jsDay = isoWeekdayToJs(r.weekday);
      if (!hm || jsDay === null) continue;
      const occurrence = localTimeToday(nowMs, hm.hh, hm.mm);
      if (localParts(occurrence).dow !== jsDay) continue;
      consider(r, occurrence);
    }
  }

  const nextSentReminders = { ...sent };
  for (const item of due) nextSentReminders[item.fireKey] = new Date(nowMs).toISOString();

  return {
    due,
    notification: buildReminderNotification(due, nowMs),
    nextSentReminders: pruneSent(nextSentReminders, nowMs),
  };
}

function computeTodayReminders(reminders, nowMs) {
  const out = [];
  for (const r of Array.isArray(reminders) ? reminders : []) {
    if (!r || r.enabled === false || !r.title) continue;
    let hit = false;
    if (r.repeat === 'once') {
      const dueMs = parseMs(r.due);
      hit = dueMs !== null && localDayKey(dueMs) === localDayKey(nowMs);
    } else if (r.repeat === 'daily') {
      hit = true;
    } else if (r.repeat === 'weekly') {
      const jsDay = isoWeekdayToJs(r.weekday);
      hit = jsDay !== null && localParts(nowMs).dow === jsDay;
    }
    if (hit) out.push({ id: r.id, title: r.title, detail: r.detail || '', repeat: r.repeat, time: r.time || '' });
  }
  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SH_OFFSET_MS,
    DEFAULT_CHANNELS,
    localDayKey,
    localIso,
    computeDueReminders,
    computeTodayReminders,
    buildReminderNotification,
    pruneSent,
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node --test tests/lib/
```
Expected: 全部 PASS（7 + 7 个）。

- [ ] **Step 5: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add lib/reminders-core.js tests/lib/reminders-core.test.js
git commit -m "feat: 提醒到期计算逻辑（含补发与去重，含测试）"
```

---

## Task 9: 纯逻辑库 — digest-core（TDD）

**Files:**
- Create: `tests/lib/digest-core.test.js`
- Create: `lib/digest-core.js`

- [ ] **Step 1: 写失败测试**

`tests/lib/digest-core.test.js`：
```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDigest } = require('../../lib/digest-core.js');

const T = (s) => Date.parse(s);

test('buildDigest includes sections and counts', () => {
  const d = buildDigest({
    tencentDiff: [{ title: 'AI应用工程师', project: '实习生', cities: '深圳' }],
    nowcoderDiff: [{ name: '腾讯', begin: T('2027-03-01T00:00:00+08:00'), cities: ['深圳', '北京'] }],
    todayReminders: [{ title: '写小说', time: '20:00' }],
    sourceStatus: { '腾讯校招': true, '牛客校招日程': false },
    baseline: false,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.title, /求职简报/);
  assert.match(d.markdown, /AI应用工程师/);
  assert.match(d.markdown, /腾讯/);
  assert.match(d.markdown, /⚠️ 牛客校招日程/);
  assert.match(d.shortText, /腾讯新岗位 1/);
});

test('buildDigest baseline note suppresses job counts', () => {
  const d = buildDigest({
    tencentDiff: [],
    nowcoderDiff: [],
    todayReminders: [],
    sourceStatus: { '腾讯校招': true, '牛客校招日程': true },
    baseline: true,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.markdown, /首次运行/);
  assert.match(d.shortText, /腾讯新岗位 0/);
});

test('buildDigest handles empty content', () => {
  const d = buildDigest({
    tencentDiff: [],
    nowcoderDiff: [],
    todayReminders: [],
    sourceStatus: {},
    baseline: false,
    nowMs: T('2026-12-04T08:00:00+08:00'),
  });
  assert.match(d.markdown, /今天没有待办提醒/);
  assert.match(d.markdown, /暂无新岗位/);
  assert.match(d.markdown, /暂无新日程/);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node --test tests/lib/
```
Expected: FAIL，缺少 `digest-core.js`。

- [ ] **Step 3: 实现 lib/digest-core.js**

```js
// 纯函数库：组装每日简报 Markdown 与桌面摘要。

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtLocalDate(ms) {
  const d = new Date(ms + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function buildDigest({ tencentDiff, nowcoderDiff, todayReminders, sourceStatus, baseline, nowMs }) {
  const date = fmtLocalDate(nowMs);
  const title = `📋 求职简报 ${date}`;
  const lines = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push('## ⏰ 今日提醒');
  lines.push('');
  if (todayReminders && todayReminders.length) {
    for (const r of todayReminders) {
      lines.push(`- ${r.title}${r.detail ? '：' + r.detail : ''}${r.time ? '（' + r.time + '）' : ''}`);
    }
  } else {
    lines.push('- 今天没有待办提醒');
  }
  lines.push('');
  lines.push('## 🏢 腾讯校招新岗位');
  lines.push('');
  if (baseline) {
    lines.push('- 首次运行：已建立岗位基线，后续只推送新增');
  } else if (!tencentDiff || !tencentDiff.length) {
    lines.push('- 暂无新岗位');
  } else {
    for (const j of tencentDiff.slice(0, 20)) {
      lines.push(`- ${j.title}${j.project ? '｜' + j.project : ''}${j.cities ? '｜' + j.cities : ''}`);
    }
    if (tencentDiff.length > 20) lines.push(`- …… 还有 ${tencentDiff.length - 20} 条`);
  }
  lines.push('');
  lines.push('## 🗓️ 关注大厂网申日程');
  lines.push('');
  if (baseline) {
    lines.push('- 首次运行：已建立日程基线');
  } else if (!nowcoderDiff || !nowcoderDiff.length) {
    lines.push('- 暂无新日程');
  } else {
    for (const s of nowcoderDiff.slice(0, 20)) {
      lines.push(
        `- ${s.name}：${fmtLocalDate(s.begin)} 开始网申${
          s.cities && s.cities.length ? '｜' + s.cities.slice(0, 6).join('/') : ''
        }`,
      );
    }
    if (nowcoderDiff.length > 20) lines.push(`- …… 还有 ${nowcoderDiff.length - 20} 条`);
  }
  lines.push('');
  lines.push('## 🔌 数据源状态');
  lines.push('');
  for (const [name, ok] of Object.entries(sourceStatus || {})) {
    lines.push(`- ${ok ? '✅' : '⚠️'} ${name}${ok ? '正常' : '暂不可用'}`);
  }

  const markdown = lines.join('\n');
  const shortText = `今日提醒 ${(todayReminders || []).length} 条｜腾讯新岗位 ${
    baseline ? 0 : (tencentDiff || []).length
  } 个｜大厂新日程 ${baseline ? 0 : (nowcoderDiff || []).length} 条`;
  return { title, markdown, shortText };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildDigest, fmtLocalDate };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node --test tests/lib/
```
Expected: 全部 PASS。

- [ ] **Step 5: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add lib/digest-core.js tests/lib/digest-core.test.js
git commit -m "feat: 简报组装逻辑（含测试）"
```

---

## Task 10: 构建工作流模板与通知子流程 WF3

**Files:**
- Create: `workflows/code/wf3-log.js`
- Create: `workflows/src/wf3-notify.json`
- Create: `workflows/src/wf0-test-notify.json`
- Create: `scripts/build-workflows.mjs`

- [ ] **Step 1: 写 WF3 glue 代码**

`workflows/code/wf3-log.js`：
```js
const pick = (name) => {
  try {
    return $(name).all().map((i) => i.json);
  } catch (e) {
    return [];
  }
};

let trigger = {};
try {
  trigger = $('被调用时执行').first().json;
} catch (e) {}

const log = {
  at: new Date().toISOString(),
  title: trigger.title || '',
  channels: trigger.channels || '',
  pushplus: pick('PushPlus 微信'),
  desktop: pick('桌面通知'),
};
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

return [{
  json: {
    logJson: JSON.stringify(log),
    logPath: '/data/logs/' + stamp + '.json',
  },
}];
```

- [ ] **Step 2: 写 WF3 模板**

`workflows/src/wf3-notify.json`：
```json
{
  "name": "WF3 通知发送子流程",
  "nodes": [
    {
      "id": "a1000001-0000-4000-8000-000000000001",
      "name": "被调用时执行",
      "type": "n8n-nodes-base.executeWorkflowTrigger",
      "typeVersion": 1.3,
      "position": [0, 0],
      "parameters": {
        "inputSource": "workflowInputs",
        "workflowInputs": {
          "values": [
            { "name": "title", "type": "string" },
            { "name": "markdown", "type": "string" },
            { "name": "shortText", "type": "string" },
            { "name": "channels", "type": "string" }
          ]
        }
      }
    },
    {
      "id": "a1000001-0000-4000-8000-000000000002",
      "name": "有微信通道",
      "type": "n8n-nodes-base.if",
      "typeVersion": 2.2,
      "position": [220, -120],
      "parameters": {
        "conditions": {
          "options": { "caseSensitive": true, "leftValue": "", "typeValidation": "strict", "version": 2 },
          "conditions": [
            {
              "id": "c1000001-0000-4000-8000-000000000001",
              "leftValue": "={{ $json.channels ? String($json.channels).includes('wechat') : true }}",
              "rightValue": "",
              "operator": { "type": "boolean", "operation": "true", "singleValue": true }
            }
          ],
          "combinator": "and"
        },
        "options": {}
      }
    },
    {
      "id": "a1000001-0000-4000-8000-000000000003",
      "name": "有桌面通道",
      "type": "n8n-nodes-base.if",
      "typeVersion": 2.2,
      "position": [220, 160],
      "parameters": {
        "conditions": {
          "options": { "caseSensitive": true, "leftValue": "", "typeValidation": "strict", "version": 2 },
          "conditions": [
            {
              "id": "c1000001-0000-4000-8000-000000000002",
              "leftValue": "={{ $json.channels ? String($json.channels).includes('desktop') : true }}",
              "rightValue": "",
              "operator": { "type": "boolean", "operation": "true", "singleValue": true }
            }
          ],
          "combinator": "and"
        },
        "options": {}
      }
    },
    {
      "id": "a1000001-0000-4000-8000-000000000004",
      "name": "PushPlus 微信",
      "type": "n8n-nodes-base.httpRequest",
      "typeVersion": 4.5,
      "position": [460, -140],
      "parameters": {
        "method": "POST",
        "url": "https://www.pushplus.plus/send",
        "sendBody": true,
        "contentType": "json",
        "specifyBody": "json",
        "jsonBody": "={{ { token: $env.PUSHPLUS_TOKEN, title: $json.title, content: $json.markdown, template: 'markdown' } }}",
        "options": { "timeout": 15000 }
      },
      "retryOnFail": true,
      "maxTries": 3,
      "waitBetweenTries": 5000,
      "onError": "continueErrorOutput",
      "notes": "Why HTTP: PushPlus 无官方 n8n 节点",
      "notesInFlow": true
    },
    {
      "id": "a1000001-0000-4000-8000-000000000005",
      "name": "桌面通知",
      "type": "n8n-nodes-base.httpRequest",
      "typeVersion": 4.5,
      "position": [460, 160],
      "parameters": {
        "method": "POST",
        "url": "http://host.docker.internal:8787/notify",
        "sendHeaders": true,
        "headerParameters": {
          "parameters": [{ "name": "X-Auth", "value": "={{ $env.TOAST_BRIDGE_SECRET }}" }]
        },
        "sendBody": true,
        "contentType": "json",
        "specifyBody": "json",
        "jsonBody": "={{ { title: $json.title, message: $json.shortText } }}",
        "options": { "timeout": 10000 }
      },
      "retryOnFail": true,
      "maxTries": 3,
      "waitBetweenTries": 5000,
      "onError": "continueErrorOutput",
      "notes": "Why HTTP: 桌面通知桥为自定义 HTTP 服务",
      "notesInFlow": true
    },
    {
      "id": "a1000001-0000-4000-8000-000000000006",
      "name": "汇总结果",
      "type": "n8n-nodes-base.code",
      "typeVersion": 2,
      "position": [720, 0],
      "parameters": {
        "jsCode": "__CODE:WF3_LOG__",
        "mode": "runOnceForAllItems"
      },
      "notes": "Why Code: 汇总多分支发送结果并生成日志",
      "notesInFlow": true
    },
    {
      "id": "a1000001-0000-4000-8000-000000000007",
      "name": "生成日志文件",
      "type": "n8n-nodes-base.convertToFile",
      "typeVersion": 1.1,
      "position": [940, 0],
      "parameters": {
        "operation": "toText",
        "sourceProperty": "logJson",
        "binaryPropertyName": "data"
      }
    },
    {
      "id": "a1000001-0000-4000-8000-000000000008",
      "name": "写入日志",
      "type": "n8n-nodes-base.readWriteFile",
      "typeVersion": 1.1,
      "position": [1160, 0],
      "parameters": {
        "operation": "write",
        "fileName": "={{ $('汇总结果').first().json.logPath }}",
        "dataPropertyName": "data",
        "options": {}
      }
    }
  ],
  "connections": {
    "被调用时执行": {
      "main": [[
        { "node": "有微信通道", "type": "main", "index": 0 },
        { "node": "有桌面通道", "type": "main", "index": 0 }
      ]]
    },
    "有微信通道": {
      "main": [
        [{ "node": "PushPlus 微信", "type": "main", "index": 0 }],
        [{ "node": "汇总结果", "type": "main", "index": 0 }]
      ]
    },
    "有桌面通道": {
      "main": [
        [{ "node": "桌面通知", "type": "main", "index": 0 }],
        [{ "node": "汇总结果", "type": "main", "index": 0 }]
      ]
    },
    "PushPlus 微信": {
      "main": [
        [{ "node": "汇总结果", "type": "main", "index": 0 }],
        [{ "node": "汇总结果", "type": "main", "index": 0 }]
      ]
    },
    "桌面通知": {
      "main": [
        [{ "node": "汇总结果", "type": "main", "index": 0 }],
        [{ "node": "汇总结果", "type": "main", "index": 0 }]
      ]
    },
    "汇总结果": {
      "main": [[{ "node": "生成日志文件", "type": "main", "index": 0 }]]
    },
    "生成日志文件": {
      "main": [[{ "node": "写入日志", "type": "main", "index": 0 }]]
    }
  },
  "settings": { "executionOrder": "v1", "timezone": "Asia/Shanghai" }
}
```

- [ ] **Step 3: 写 WF0 通知测试模板**

`workflows/src/wf0-test-notify.json`：
```json
{
  "name": "WF0 通知测试（手动）",
  "nodes": [
    {
      "id": "a0000000-0000-4000-8000-000000000001",
      "name": "手动执行",
      "type": "n8n-nodes-base.manualTrigger",
      "typeVersion": 1,
      "position": [0, 0],
      "parameters": {}
    },
    {
      "id": "a0000000-0000-4000-8000-000000000002",
      "name": "测试内容",
      "type": "n8n-nodes-base.set",
      "typeVersion": 3.5,
      "position": [220, 0],
      "parameters": {
        "mode": "manual",
        "assignments": {
          "assignments": [
            { "id": "s0000000-0000-4000-8000-000000000001", "name": "title", "value": "🧪 通知测试", "type": "string" },
            { "id": "s0000000-0000-4000-8000-000000000002", "name": "markdown", "value": "## 通知测试\n\n这是一条来自 n8n 的测试消息。", "type": "string" },
            { "id": "s0000000-0000-4000-8000-000000000003", "name": "shortText", "value": "通知测试：微信与桌面双通道。", "type": "string" },
            { "id": "s0000000-0000-4000-8000-000000000004", "name": "channels", "value": "wechat,desktop", "type": "string" }
          ]
        },
        "options": {}
      }
    },
    {
      "id": "a0000000-0000-4000-8000-000000000003",
      "name": "调用 WF3",
      "type": "n8n-nodes-base.executeWorkflow",
      "typeVersion": 1.4,
      "position": [460, 0],
      "parameters": {
        "workflowId": { "__rl": true, "mode": "id", "value": "__WF3_ID__" },
        "workflowInputs": {
          "mappingMode": "defineBelow",
          "value": {
            "title": "={{ $json.title }}",
            "markdown": "={{ $json.markdown }}",
            "shortText": "={{ $json.shortText }}",
            "channels": "={{ $json.channels }}"
          },
          "matchingColumns": [],
          "schema": [
            { "id": "title", "displayName": "title", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "markdown", "displayName": "markdown", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "shortText", "displayName": "shortText", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "channels", "displayName": "channels", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true }
          ],
          "attemptToConvertTypes": false,
          "convertFieldsToString": false
        },
        "options": {}
      }
    }
  ],
  "connections": {
    "手动执行": { "main": [[{ "node": "测试内容", "type": "main", "index": 0 }]] },
    "测试内容": { "main": [[{ "node": "调用 WF3", "type": "main", "index": 0 }]] }
  },
  "settings": { "executionOrder": "v1", "timezone": "Asia/Shanghai" }
}
```

- [ ] **Step 4: 写构建脚本**

`scripts/build-workflows.mjs`：
```js
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const wf3Id = process.argv[2] || process.env.WF3_ID || '';
const libFiles = ['sources-core.js', 'reminders-core.js', 'digest-core.js'];
const libCode = libFiles
  .map((f) => fs.readFileSync(path.join(root, 'lib', f), 'utf8'))
  .join('\n\n');

const srcDir = path.join(root, 'workflows', 'src');
const codeDir = path.join(root, 'workflows', 'code');
const outDir = path.join(root, 'workflows');

for (const file of fs.readdirSync(srcDir).filter((f) => f.endsWith('.json'))) {
  const wf = JSON.parse(fs.readFileSync(path.join(srcDir, file), 'utf8'));
  for (const node of wf.nodes || []) {
    const token = node.parameters && node.parameters.jsCode;
    if (typeof token === 'string' && token.startsWith('__CODE:')) {
      const name = token.slice('__CODE:'.length, -2);
      const glue = fs.readFileSync(path.join(codeDir, name + '.js'), 'utf8');
      node.parameters.jsCode = libCode + '\n\n' + glue;
    }
  }
  let out = JSON.stringify(wf, null, 2);
  if (wf3Id) out = out.replaceAll('__WF3_ID__', wf3Id);
  const target = path.join(outDir, file.replace('.json', '.final.json'));
  fs.writeFileSync(target, out + '\n', 'utf8');
  console.log('built', path.relative(root, target));
}
```

- [ ] **Step 5: 构建并检查**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node scripts/build-workflows.mjs
grep -R "__CODE:" workflows/*.final.json || echo "NO CODE PLACEHOLDERS"
```
Expected: 生成 `wf0-test-notify.final.json`、`wf3-notify.final.json`（其余模板此时还不存在），且没有 `__CODE:` 残留。此时 WF0 内仍有 `__WF3_ID__`（符合预期，待 WF3 创建后替换）。

- [ ] **Step 6: 创建 WF3（通过 n8n-mcp）**

先加载工具：
- ToolSearch 查询 `select:mcp__n8n-mcp__n8n_create_workflow,mcp__n8n-mcp__n8n_validate_workflow,mcp__n8n-mcp__n8n_get_workflow,mcp__n8n-mcp__n8n_update_partial_workflow,mcp__n8n-mcp__n8n_health_check`。
- 读取 `workflows/wf3-notify.final.json` 内容，调用 `n8n_create_workflow`（参数为完整 workflow JSON）。
Expected: 返回新 workflow 的 id。记录为 `WF3_ID`。

> 兜底：若重启会话后 MCP 管理工具仍不可用，先用离线 `validate_workflow` 校验 JSON，再通过 n8n Public API 创建：
> ```bash
> curl -s --ssl-no-revoke -X POST http://localhost:5678/api/v1/workflows \
>   -H "X-N8N-API-KEY: <KEY>" -H "Content-Type: application/json" \
>   --data-binary @workflows/wf3-notify.final.json
> ```
> 返回 JSON 的 `id` 即 `WF3_ID`。后续工作流创建方式相同。

- [ ] **Step 7: 校验 WF3 并检查连接**

调用：
- `n8n_validate_workflow({ id: WF3_ID })`
- `n8n_get_workflow({ id: WF3_ID })`

Expected: 校验无 errors；connections 中 `<被调用时执行>` 连到两个 IF，两个 IF 的 true 分别连 HTTP、false 连 `<汇总结果>`，两个 HTTP 的成功/错误输出都连 `<汇总结果>`。若有缺失，用 `n8n_update_partial_workflow` 的 `addConnection` 修补后重新校验。

- [ ] **Step 8: 构建并创建 WF0 测试工作流**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node scripts/build-workflows.mjs <WF3_ID>
```
然后用 `n8n_create_workflow` 创建 `workflows/wf0-test-notify.final.json`。
调用 `n8n_validate_workflow({ id: WF0_ID })`。
Expected: 无错误。

- [ ] **Step 9: 手动测试通知（人工）**

1. 确保桌面通知桥正在运行（Task 6 Step 4 已启动；或重新运行 VBS）。
2. 浏览器打开 WF0 → 点击 "Execute workflow"。
Expected: 微信收到「🧪 通知测试」，桌面弹出 Toast；`data/logs/` 出现一条日志文件。

- [ ] **Step 10: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add scripts/build-workflows.mjs workflows/src/wf3-notify.json workflows/src/wf0-test-notify.json workflows/code/wf3-log.js
git commit -m "feat: 通知子流程 WF3 与构建脚本"
```

---

## Task 11: 定时提醒工作流 WF2

**Files:**
- Create: `workflows/code/wf2-reminders.js`
- Create: `workflows/src/wf2-reminders.json`

- [ ] **Step 1: 写 WF2 glue 代码**

`workflows/code/wf2-reminders.js`：
```js
const raw = ($input.first().json.stdout || '').replace(/\uFEFF/g, '');
let data;
try {
  data = JSON.parse(raw);
} catch (e) {
  throw new Error('读取配置失败：' + e.message);
}

const config = data.config || {};
const reminders = Array.isArray((data.todos || {}).reminders) ? data.todos.reminders : [];
const state = data.state || {};
const nowMs = Date.now();

const res = computeDueReminders({
  reminders,
  sentReminders: state.sentReminders || {},
  lastCheckIso: state.lastReminderCheck || null,
  catchUpHours: config.catchUpHours || 24,
  nowMs,
});

const nextState = {
  version: 1,
  lastReminderCheck: new Date(nowMs).toISOString(),
  sentReminders: res.nextSentReminders,
};

return [{
  json: {
    dueCount: res.due.length,
    notification: res.notification,
    nextStateB64: Buffer.from(JSON.stringify(nextState), 'utf8').toString('base64'),
  },
}];
```

- [ ] **Step 2: 写 WF2 模板**

`workflows/src/wf2-reminders.json`：
```json
{
  "name": "WF2 定时提醒",
  "nodes": [
    {
      "id": "a2000000-0000-4000-8000-000000000001",
      "name": "每10分钟",
      "type": "n8n-nodes-base.scheduleTrigger",
      "typeVersion": 1.4,
      "position": [0, -120],
      "parameters": {
        "rule": {
          "interval": [{ "field": "cronExpression", "expression": "*/10 * * * *" }]
        },
        "misfirePolicy": "coalesce"
      }
    },
    {
      "id": "a2000000-0000-4000-8000-000000000002",
      "name": "手动执行",
      "type": "n8n-nodes-base.manualTrigger",
      "typeVersion": 1,
      "position": [0, 80],
      "parameters": {}
    },
    {
      "id": "a2000000-0000-4000-8000-000000000003",
      "name": "读取数据",
      "type": "n8n-nodes-base.executeCommand",
      "typeVersion": 1,
      "position": [240, 0],
      "parameters": {
        "command": "printf '{\"config\":'; cat /data/config.json; printf ',\"todos\":'; cat /data/todos.json; printf ',\"state\":'; cat /data/state-reminders.json 2>/dev/null || printf 'null'; printf '}'"
      }
    },
    {
      "id": "a2000000-0000-4000-8000-000000000004",
      "name": "计算到期提醒",
      "type": "n8n-nodes-base.code",
      "typeVersion": 2,
      "position": [480, 0],
      "parameters": {
        "jsCode": "__CODE:WF2_REMINDERS__",
        "mode": "runOnceForAllItems"
      },
      "notes": "Why Code: 需要按 once/daily/weekly 与补发窗口计算到期并做跨运行去重",
      "notesInFlow": true
    },
    {
      "id": "a2000000-0000-4000-8000-000000000005",
      "name": "有到期提醒",
      "type": "n8n-nodes-base.if",
      "typeVersion": 2.2,
      "position": [720, 0],
      "parameters": {
        "conditions": {
          "options": { "caseSensitive": true, "leftValue": "", "typeValidation": "strict", "version": 2 },
          "conditions": [
            {
              "id": "c2000000-0000-4000-8000-000000000001",
              "leftValue": "={{ $json.dueCount > 0 }}",
              "rightValue": "",
              "operator": { "type": "boolean", "operation": "true", "singleValue": true }
            }
          ],
          "combinator": "and"
        },
        "options": {}
      }
    },
    {
      "id": "a2000000-0000-4000-8000-000000000006",
      "name": "发送通知",
      "type": "n8n-nodes-base.executeWorkflow",
      "typeVersion": 1.4,
      "position": [960, -120],
      "parameters": {
        "workflowId": { "__rl": true, "mode": "id", "value": "__WF3_ID__" },
        "workflowInputs": {
          "mappingMode": "defineBelow",
          "value": {
            "title": "={{ $json.notification.title }}",
            "markdown": "={{ $json.notification.markdown }}",
            "shortText": "={{ $json.notification.shortText }}",
            "channels": "={{ Array.isArray($json.notification.channels) ? $json.notification.channels.join(',') : 'wechat,desktop' }}"
          },
          "matchingColumns": [],
          "schema": [
            { "id": "title", "displayName": "title", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "markdown", "displayName": "markdown", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "shortText", "displayName": "shortText", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "channels", "displayName": "channels", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true }
          ],
          "attemptToConvertTypes": false,
          "convertFieldsToString": false
        },
        "options": {}
      }
    },
    {
      "id": "a2000000-0000-4000-8000-000000000007",
      "name": "写入状态",
      "type": "n8n-nodes-base.executeCommand",
      "typeVersion": 1,
      "position": [960, 140],
      "parameters": {
        "command": "printf '%s' '{{ $('计算到期提醒').first().json.nextStateB64 }}' | base64 -d > /data/state-reminders.json.tmp && mv /data/state-reminders.json.tmp /data/state-reminders.json"
      }
    }
  ],
  "connections": {
    "每10分钟": { "main": [[{ "node": "读取数据", "type": "main", "index": 0 }]] },
    "手动执行": { "main": [[{ "node": "读取数据", "type": "main", "index": 0 }]] },
    "读取数据": { "main": [[{ "node": "计算到期提醒", "type": "main", "index": 0 }]] },
    "计算到期提醒": { "main": [[{ "node": "有到期提醒", "type": "main", "index": 0 }]] },
    "有到期提醒": {
      "main": [
        [{ "node": "发送通知", "type": "main", "index": 0 }],
        [{ "node": "写入状态", "type": "main", "index": 0 }]
      ]
    },
    "发送通知": { "main": [[{ "node": "写入状态", "type": "main", "index": 0 }]] }
  },
  "settings": { "executionOrder": "v1", "timezone": "Asia/Shanghai" }
}
```

- [ ] **Step 3: 构建并创建 WF2**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node scripts/build-workflows.mjs <WF3_ID>
```
用 `n8n_create_workflow` 创建 `workflows/wf2-reminders.final.json`。
调用 `n8n_validate_workflow({ id: WF2_ID })` 与 `n8n_get_workflow({ id: WF2_ID })`。
Expected: 校验无错误；connections 与模板一致（注意 IF 的 false 分支连到 `<写入状态>`）。

- [ ] **Step 4: E2E 测试提醒（人工触发）**

1. 准备一条 2 分钟后到期的提醒：
```bash
cd "C:/Users/Mikasa/n8n"
node -e "const fs=require('fs');const p='data/todos.json';const d=JSON.parse(fs.readFileSync(p,'utf8'));const due=new Date(Date.now()+2*60*1000).toISOString();d.reminders.push({id:'e2e-test',title:'E2E 测试提醒',detail:'2 分钟后触发',repeat:'once',due,enabled:true});fs.writeFileSync(p,JSON.stringify(d,null,2));console.log('due',due)"
```
2. 浏览器打开 WF2 → Execute workflow 一次（此时 due 未到，应写入 lastReminderCheck、无通知）。
3. 等待 2 分钟后再次 Execute workflow。
Expected: 微信 + 桌面收到「⏰ E2E 测试提醒」；`data/state-reminders.json` 出现 `sentReminders` 对应键。
4. 再执行一次。
Expected: 不重复收到通知。

- [ ] **Step 5: 清理测试提醒**

```bash
cd "C:/Users/Mikasa/n8n"
node -e "const fs=require('fs');const p='data/todos.json';const d=JSON.parse(fs.readFileSync(p,'utf8'));d.reminders=d.reminders.filter(r=>r.id!=='e2e-test');fs.writeFileSync(p,JSON.stringify(d,null,2))"
```

- [ ] **Step 6: 激活 WF2**

调用 `n8n_update_partial_workflow({ id: WF2_ID, operations: [{ type: "activateWorkflow" }], intent: "启用每10分钟提醒" })`。
Expected: 返回激活成功。

- [ ] **Step 7: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add workflows/src/wf2-reminders.json workflows/code/wf2-reminders.js
git commit -m "feat: 定时提醒工作流 WF2"
```

---

## Task 12: 每日简报工作流 WF1

**Files:**
- Create: `workflows/code/wf1-input.js`
- Create: `workflows/code/wf1-tencent.js`
- Create: `workflows/code/wf1-nowcoder.js`
- Create: `workflows/code/wf1-digest.js`
- Create: `workflows/src/wf1-daily-digest.json`

- [ ] **Step 1: 写 WF1 glue 代码**

`workflows/code/wf1-input.js`：
```js
const raw = ($input.first().json.stdout || '').replace(/\uFEFF/g, '');
let data;
try {
  data = JSON.parse(raw);
} catch (e) {
  throw new Error('读取配置失败：' + e.message + '；原始内容前 200 字：' + raw.slice(0, 200));
}

return [{
  json: {
    _source: 'input',
    config: data.config || {},
    reminders: Array.isArray((data.todos || {}).reminders) ? data.todos.reminders : [],
    state: data.state || null,
  },
}];
```

`workflows/code/wf1-tencent.js`：
```js
const items = $input.all().map((i) => i.json);
let ok = false;
let sawError = false;
const seen = new Set();
const jobs = [];

for (const payload of items) {
  if (payload && payload.error) sawError = true;
  if (payload && payload.data && Array.isArray(payload.data.positionList)) ok = true;
  for (const job of normalizeTencentResponse(payload)) {
    if (!seen.has(job.postId)) {
      seen.add(job.postId);
      jobs.push(job);
    }
  }
}

return [{ json: { _source: 'tencent', jobs, ok: ok && !sawError } }];
```

`workflows/code/wf1-nowcoder.js`：
```js
const item = $input.first().json || {};
if (typeof item.data !== 'string' || !item.data) {
  return [{ json: { _source: 'nowcoder', schedules: [], ok: false } }];
}
try {
  const datas = extractNowcoderSchedules(item.data);
  return [{ json: { _source: 'nowcoder', schedules: normalizeNowcoderSchedules(datas), ok: true } }];
} catch (e) {
  return [{ json: { _source: 'nowcoder', schedules: [], ok: false, error: e.message } }];
}
```

`workflows/code/wf1-digest.js`：
```js
const inputItem = $('解析输入').first().json;
const items = $input.all().map((i) => i.json);
const tencentItem = items.find((i) => i._source === 'tencent') || { jobs: [], ok: false };
const nowcoderItem = items.find((i) => i._source === 'nowcoder') || { schedules: [], ok: false };
const nowMs = Date.now();

const diff = diffJobs({
  state: inputItem.state,
  tencentJobs: tencentItem.jobs || [],
  nowcoderSchedules: nowcoderItem.schedules || [],
  watchCompanies: (inputItem.config && inputItem.config.watchCompanies) || [],
  nowMs,
});

const todayReminders = computeTodayReminders(inputItem.reminders || [], nowMs);
const digest = buildDigest({
  tencentDiff: diff.newTencent,
  nowcoderDiff: diff.newNowcoder,
  todayReminders,
  sourceStatus: {
    '腾讯校招': tencentItem.ok !== false,
    '牛客校招日程': nowcoderItem.ok !== false,
  },
  baseline: diff.baseline,
  nowMs,
});

return [{
  json: {
    notification: {
      title: digest.title,
      markdown: digest.markdown,
      shortText: digest.shortText,
      channels: ['wechat', 'desktop'],
    },
    nextStateB64: Buffer.from(JSON.stringify(diff.nextState), 'utf8').toString('base64'),
  },
}];
```

- [ ] **Step 2: 写 WF1 模板**

`workflows/src/wf1-daily-digest.json`：
```json
{
  "name": "WF1 每日求职简报",
  "nodes": [
    {
      "id": "a3000000-0000-4000-8000-000000000001",
      "name": "每天两次",
      "type": "n8n-nodes-base.scheduleTrigger",
      "typeVersion": 1.4,
      "position": [0, -160],
      "parameters": {
        "rule": {
          "interval": [
            { "field": "cronExpression", "expression": "0 8 * * *" },
            { "field": "cronExpression", "expression": "30 12 * * *" }
          ]
        },
        "misfirePolicy": "coalesce"
      }
    },
    {
      "id": "a3000000-0000-4000-8000-000000000002",
      "name": "手动执行",
      "type": "n8n-nodes-base.manualTrigger",
      "typeVersion": 1,
      "position": [0, 100],
      "parameters": {}
    },
    {
      "id": "a3000000-0000-4000-8000-000000000003",
      "name": "读取数据",
      "type": "n8n-nodes-base.executeCommand",
      "typeVersion": 1,
      "position": [240, -30],
      "parameters": {
        "command": "printf '{\"config\":'; cat /data/config.json; printf ',\"todos\":'; cat /data/todos.json; printf ',\"state\":'; cat /data/state-jobs.json 2>/dev/null || printf 'null'; printf '}'"
      }
    },
    {
      "id": "a3000000-0000-4000-8000-000000000004",
      "name": "解析输入",
      "type": "n8n-nodes-base.code",
      "typeVersion": 2,
      "position": [480, -30],
      "parameters": {
        "jsCode": "__CODE:WF1_INPUT__",
        "mode": "runOnceForAllItems"
      },
      "notes": "Why Code: 解析一次性读取的三份 CLI 输出并容错 BOM",
      "notesInFlow": true
    },
    {
      "id": "a3000000-0000-4000-8000-000000000005",
      "name": "腾讯岗位",
      "type": "n8n-nodes-base.httpRequest",
      "typeVersion": 4.5,
      "position": [720, -200],
      "parameters": {
        "method": "POST",
        "url": "https://join.qq.com/api/v1/position/searchPosition",
        "sendHeaders": true,
        "headerParameters": {
          "parameters": [
            { "name": "User-Agent", "value": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36" },
            { "name": "Referer", "value": "https://join.qq.com/post.html" }
          ]
        },
        "sendBody": true,
        "contentType": "json",
        "specifyBody": "json",
        "jsonBody": "={{ { pageIndex: 1, pageSize: 1000, keyword: '' } }}",
        "options": { "timeout": 20000 }
      },
      "retryOnFail": true,
      "maxTries": 3,
      "waitBetweenTries": 5000,
      "onError": "continueErrorOutput",
      "notes": "Why HTTP: 腾讯校招无 n8n 官方节点；实测一次请求返回全部 879 个岗位",
      "notesInFlow": true
    },
    {
      "id": "a3000000-0000-4000-8000-000000000007",
      "name": "整理腾讯",
      "type": "n8n-nodes-base.code",
      "typeVersion": 2,
      "position": [960, -120],
      "parameters": {
        "jsCode": "__CODE:WF1_TENCENT__",
        "mode": "runOnceForAllItems"
      },
      "notes": "Why Code: 标准化岗位字段、按 postId 去重并标记数据源健康状态",
      "notesInFlow": true
    },
    {
      "id": "a3000000-0000-4000-8000-000000000008",
      "name": "牛客日程",
      "type": "n8n-nodes-base.httpRequest",
      "typeVersion": 4.5,
      "position": [720, 200],
      "parameters": {
        "method": "GET",
        "url": "https://www.nowcoder.com/jobs/school/schedule",
        "sendHeaders": true,
        "headerParameters": {
          "parameters": [
            { "name": "User-Agent", "value": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36" },
            { "name": "Referer", "value": "https://www.nowcoder.com/jobs/school/schedule" }
          ]
        },
        "options": {
          "response": { "response": { "responseFormat": "text" } },
          "timeout": 20000
        }
      },
      "retryOnFail": true,
      "maxTries": 3,
      "waitBetweenTries": 5000,
      "onError": "continueErrorOutput",
      "notes": "Why HTTP: 牛客无 n8n 官方节点",
      "notesInFlow": true
    },
    {
      "id": "a3000000-0000-4000-8000-000000000009",
      "name": "解析牛客",
      "type": "n8n-nodes-base.code",
      "typeVersion": 2,
      "position": [960, 200],
      "parameters": {
        "jsCode": "__CODE:WF1_NOWCODER__",
        "mode": "runOnceForAllItems"
      },
      "notes": "Why Code: 从 SSR HTML 中提取 __INITIAL_STATE__ JSON，无现成节点可做",
      "notesInFlow": true
    },
    {
      "id": "a3000000-0000-4000-8000-00000000000a",
      "name": "组装简报",
      "type": "n8n-nodes-base.code",
      "typeVersion": 2,
      "position": [1200, 40],
      "parameters": {
        "jsCode": "__CODE:WF1_DIGEST__",
        "mode": "runOnceForAllItems"
      },
      "notes": "Why Code: 组合三路输入做去重、基线判断与 Markdown 组装",
      "notesInFlow": true
    },
    {
      "id": "a3000000-0000-4000-8000-00000000000b",
      "name": "发送简报",
      "type": "n8n-nodes-base.executeWorkflow",
      "typeVersion": 1.4,
      "position": [1440, 40],
      "parameters": {
        "workflowId": { "__rl": true, "mode": "id", "value": "__WF3_ID__" },
        "workflowInputs": {
          "mappingMode": "defineBelow",
          "value": {
            "title": "={{ $json.notification.title }}",
            "markdown": "={{ $json.notification.markdown }}",
            "shortText": "={{ $json.notification.shortText }}",
            "channels": "={{ Array.isArray($json.notification.channels) ? $json.notification.channels.join(',') : 'wechat,desktop' }}"
          },
          "matchingColumns": [],
          "schema": [
            { "id": "title", "displayName": "title", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "markdown", "displayName": "markdown", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "shortText", "displayName": "shortText", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true },
            { "id": "channels", "displayName": "channels", "required": false, "defaultMatch": false, "display": true, "type": "string", "canBeUsedToMatch": true }
          ],
          "attemptToConvertTypes": false,
          "convertFieldsToString": false
        },
        "options": {}
      }
    },
    {
      "id": "a3000000-0000-4000-8000-00000000000c",
      "name": "写入岗位状态",
      "type": "n8n-nodes-base.executeCommand",
      "typeVersion": 1,
      "position": [1680, 40],
      "parameters": {
        "command": "printf '%s' '{{ $('组装简报').first().json.nextStateB64 }}' | base64 -d > /data/state-jobs.json.tmp && mv /data/state-jobs.json.tmp /data/state-jobs.json"
      }
    }
  ],
  "connections": {
    "每天两次": { "main": [[{ "node": "读取数据", "type": "main", "index": 0 }]] },
    "手动执行": { "main": [[{ "node": "读取数据", "type": "main", "index": 0 }]] },
    "读取数据": { "main": [[{ "node": "解析输入", "type": "main", "index": 0 }]] },
    "解析输入": {
      "main": [[
        { "node": "腾讯岗位", "type": "main", "index": 0 },
        { "node": "牛客日程", "type": "main", "index": 0 }
      ]]
    },
    "腾讯岗位": {
      "main": [
        [{ "node": "整理腾讯", "type": "main", "index": 0 }],
        [{ "node": "整理腾讯", "type": "main", "index": 0 }]
      ]
    },
    "整理腾讯": { "main": [[{ "node": "组装简报", "type": "main", "index": 0 }]] },
    "牛客日程": {
      "main": [
        [{ "node": "解析牛客", "type": "main", "index": 0 }],
        [{ "node": "解析牛客", "type": "main", "index": 0 }]
      ]
    },
    "解析牛客": { "main": [[{ "node": "组装简报", "type": "main", "index": 0 }]] },
    "组装简报": { "main": [[{ "node": "发送简报", "type": "main", "index": 0 }]] },
    "发送简报": { "main": [[{ "node": "写入岗位状态", "type": "main", "index": 0 }]] }
  },
  "settings": { "executionOrder": "v1", "timezone": "Asia/Shanghai" }
}
```

- [ ] **Step 3: 构建并创建 WF1**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node scripts/build-workflows.mjs <WF3_ID>
```
用 `n8n_create_workflow` 创建 `workflows/wf1-daily-digest.final.json`。
调用 `n8n_validate_workflow({ id: WF1_ID })` 与 `n8n_get_workflow({ id: WF1_ID })`。
Expected: 校验无错误；腾讯岗位与牛客日程两个分支的 success/error 输出都正确汇入对应 Code 节点。

- [ ] **Step 4: 首次运行（基线）**

浏览器打开 WF1 → Execute workflow。
Expected:
- 微信 + 桌面收到简报，含「首次运行：已建立岗位基线」；
- `data/state-jobs.json` 被创建，`initialized: true`，`sentJobs` 有内容；
- 不出现大量历史岗位。

- [ ] **Step 5: 第二次运行（去重）**

再次 Execute workflow。
Expected: 简报显示「暂无新岗位」「暂无新日程」，`state-jobs.json` 的 `sentJobs` 键数量基本不变。

- [ ] **Step 6: 模拟新岗位（可选）**

```bash
cd "C:/Users/Mikasa/n8n"
node -e "const fs=require('fs');const p='data/state-jobs.json';const s=JSON.parse(fs.readFileSync(p,'utf8'));const k=Object.keys(s.sentJobs.tencent)[0];if(k){delete s.sentJobs.tencent[k];fs.writeFileSync(p,JSON.stringify(s,null,2));console.log('removed',k)}"
```
再次 Execute WF1。
Expected: 该岗位作为「新岗位」出现在简报里（如果它仍在腾讯接口返回结果中）。

- [ ] **Step 7: 激活 WF1**

调用 `n8n_update_partial_workflow({ id: WF1_ID, operations: [{ type: "activateWorkflow" }], intent: "启用每日 8:00/12:30 简报" })`。
Expected: 返回激活成功。

- [ ] **Step 8: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add workflows/src/wf1-daily-digest.json workflows/code/wf1-input.js workflows/code/wf1-tencent.js workflows/code/wf1-nowcoder.js workflows/code/wf1-digest.js
git commit -m "feat: 每日求职简报工作流 WF1"
```

---

## Task 13: 错误告警 WF4 与绑定

**Files:**
- Create: `workflows/src/wf4-error-alert.json`

- [ ] **Step 1: 写 WF4 模板**

`workflows/src/wf4-error-alert.json`：
```json
{
  "name": "WF4 工作流错误告警",
  "nodes": [
    {
      "id": "a4000000-0000-4000-8000-000000000001",
      "name": "工作流出错",
      "type": "n8n-nodes-base.errorTrigger",
      "typeVersion": 1,
      "position": [0, 0],
      "parameters": {}
    },
    {
      "id": "a4000000-0000-4000-8000-000000000002",
      "name": "桌面告警",
      "type": "n8n-nodes-base.httpRequest",
      "typeVersion": 4.5,
      "position": [240, 0],
      "parameters": {
        "method": "POST",
        "url": "http://host.docker.internal:8787/notify",
        "sendHeaders": true,
        "headerParameters": {
          "parameters": [{ "name": "X-Auth", "value": "={{ $env.TOAST_BRIDGE_SECRET }}" }]
        },
        "sendBody": true,
        "contentType": "json",
        "specifyBody": "json",
        "jsonBody": "={{ { title: '⚠️ n8n 工作流出错', message: (($json.workflow && $json.workflow.name) || '未知工作流') + '：' + (($json.execution && $json.execution.lastNodeExecuted) || '') + ' — ' + (($json.execution && $json.execution.error && $json.execution.error.message) || '未知错误') } }}",
        "options": { "timeout": 10000 }
      },
      "retryOnFail": true,
      "maxTries": 3,
      "waitBetweenTries": 5000,
      "notes": "Why HTTP: 仅桌面通道，避免与 PushPlus 同通道递归",
      "notesInFlow": true
    }
  ],
  "connections": {
    "工作流出错": { "main": [[{ "node": "桌面告警", "type": "main", "index": 0 }]] }
  },
  "settings": { "executionOrder": "v1", "timezone": "Asia/Shanghai" }
}
```

- [ ] **Step 2: 构建并创建 WF4**

Run:
```bash
cd "C:/Users/Mikasa/n8n" && node scripts/build-workflows.mjs <WF3_ID>
```
用 `n8n_create_workflow` 创建 `workflows/wf4-error-alert.final.json`。
调用 `n8n_validate_workflow({ id: WF4_ID })`。
Expected: 无错误。

- [ ] **Step 3: 绑定错误工作流（人工，UI 操作）**

在 n8n 中分别打开 WF1、WF2 → 右上角 Settings → Error Workflow → 选择「WF4 工作流错误告警」→ Save。
Expected: 两个工作流的设置里显示已绑定。

- [ ] **Step 4: 触发一次真实错误验证（可选）**

1. 临时把 `data/config.json` 改坏（如写成 `{bad`）：
```bash
cd "C:/Users/Mikasa/n8n" && cp data/config.json data/config.json.bak && printf '{bad' > data/config.json
```
2. 在 WF1 中手动 Execute workflow。
3. 恢复配置：
```bash
cd "C:/Users/Mikasa/n8n" && mv data/config.json.bak data/config.json
```
Expected: 桌面弹出「⚠️ n8n 工作流出错 ...」告警。

- [ ] **Step 5: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add workflows/src/wf4-error-alert.json
git commit -m "feat: 错误告警工作流 WF4"
```

---

## Task 14: 全链路验收与使用文档

**Files:**
- Create: `README.md`

- [ ] **Step 1: 写 README**

`README.md`：
```markdown
# n8n 求职简报与定时提醒

## 这套东西做什么

- 每天 08:00 / 12:30：推送求职简报（腾讯校招新岗位、关注大厂网申日程、今日提醒）到微信 + Windows 桌面。
- 每 10 分钟：检查 `data/todos.json`，到期提醒即时推送（支持 once / daily / weekly）。
- 数据源故障不阻断：简报里标注「⚠️ 暂不可用」。
- 错误兜底：WF4 通过桌面通知告警。

## 常用操作

### 启动 / 停止

```bash
cd C:/Users/Mikasa/n8n
docker compose up -d      # 启动 n8n
docker compose stop       # 停止
```
打开 http://localhost:5678 进入 n8n。

桌面通知桥随登录自启（启动文件夹 `n8n-toast.vbs`）。手动启动：
```bash
wscript.exe "$APPDATA/Microsoft/Windows/Start Menu/Programs/Startup/n8n-toast.vbs"
```
检查：`curl http://127.0.0.1:8787/health` 应返回 `{"ok":true}`。

### 维护提醒

编辑 `data/todos.json`：

```json
{
  "reminders": [
    { "id": "hw-1", "title": "交课程作业", "repeat": "once", "due": "2026-12-10T23:59:00+08:00" },
    { "id": "water", "title": "喝水", "repeat": "daily", "time": "15:00" },
    { "id": "novel", "title": "写小说更新", "repeat": "weekly", "weekday": 3, "time": "20:00" }
  ]
}
```

- `weekday`：周一=1 … 周日=7
- `channels`：可选，`["wechat"]` 或 `["desktop"]`，默认两个都发
- `enabled: false` 可暂停某条

### 维护关注公司

编辑 `data/config.json` 的 `watchCompanies`（模糊匹配公司名）。

### 重置状态

删除对应文件即可重新建立基线：
```bash
rm data/state-jobs.json        # 下次简报重建岗位基线
rm data/state-reminders.json   # 下次检查重建提醒基线
```

### 查看日志

- 发送日志：`data/logs/`
- 通知桥日志：`data/toast-server.log`
- n8n 执行历史：浏览器 → Executions

## 故障排查

- 微信收不到：检查 `.env` 的 `PUSHPLUS_TOKEN`，执行 `docker compose up -d --force-recreate n8n`。
- 桌面不弹：`curl http://127.0.0.1:8787/health`；不行则重新运行启动 VBS。
- 简报没按时来：确认 Docker Desktop 在运行、WF1 处于 Active；电脑睡眠期间错过的时间由 `misfirePolicy: coalesce` 在恢复后补跑一次。
- 端口冲突：`netstat -ano | findstr :5678` / `:8787`。
```

- [ ] **Step 2: 按验收标准逐项验证**

| 需求 | 验证动作 | 预期 |
|---|---|---|
| R1 双通道定时简报 | 检查 WF1 Active；手动执行一次 | 微信 + 桌面都收到 |
| R2 简报三节内容 | 查看消息 | 今日提醒 / 腾讯新岗位 / 大厂日程 / 数据源状态 |
| R3 定时提醒 | 设 5 分钟后 once 提醒，等待下一个 10 分钟调度（非手动，最多约 10 分钟延迟） | 自动收到 |
| R4 去重 | 连续两次运行 WF1/WF2 | 不重复推送 |
| R5 单源故障 | 临时改坏牛客 URL，跑 WF1 | 简报仍发出且标注 ⚠️ |
| R6 首跑基线 | 删除 state-jobs.json 后跑 WF1 | 无历史岗位轰炸 |

- [ ] **Step 3: 确认定时触发真实生效**

等待下一个整 10 分钟（WF2）或 08:00/12:30（WF1），在 n8n → Executions 查看状态为 success。
Expected: 自动执行记录出现。

- [ ] **Step 4: 提交**

```bash
cd "C:/Users/Mikasa/n8n"
git add README.md
git commit -m "docs: 使用说明与验收清单"
```

- [ ] **Step 5: 更新项目记忆**

在 Claude 记忆目录更新 `project_n8n_setup.md`：记录 n8n 已用 Docker 部署、项目路径 `C:\Users\Mikasa\n8n`、MCP 已接 API、工作流状态与已知限制（南理工源待接入）。

---

## 附：关键配置速查

| 项 | 值 |
|---|---|
| n8n 地址 | http://localhost:5678 |
| 通知桥地址 | http://127.0.0.1:8787（容器内用 `host.docker.internal:8787`） |
| 时区 | Asia/Shanghai（工作流设置 + 容器 env） |
| WF1 触发 | `0 8 * * *`、`30 12 * * *`，misfire coalesce |
| WF2 触发 | `*/10 * * * *`，misfire coalesce |
| 腾讯接口 | `POST https://join.qq.com/api/v1/position/searchPosition` |
| 牛客页面 | `GET https://www.nowcoder.com/jobs/school/schedule`（解析 `window.__INITIAL_STATE__`） |
| 微信推送 | `POST https://www.pushplus.plus/send` |
| 状态文件 | `data/state-jobs.json`、`data/state-reminders.json` |
| 数据源降级 | 失败时简报标注 ⚠️，不中断其他分支 |

## 已知限制（与设计文档一致）

- 需要电脑开机且 Docker Desktop 运行；关机期间错过的简报由 coalesce 在恢复后补跑一次（可能晚点，不会丢）。
- 腾讯岗位一次请求取 `pageSize=1000`（实测当前 879 条，单页覆盖；未来超过 1000 需加分页）。
- 牛客只取第 1 页（最新 20 条日程）。
- 南理工就业网 91job 接口未接入（v1.1 研究）；当前简报数据源为腾讯 + 牛客。
- PushPlus 免费额度 200 条/天，用量远低于上限。

## 实施记录与计划偏离（2026-12-04）

实际执行中根据环境与 n8n 3.4.4 的行为做了以下调整（均已验证）：

1. **n8n 版本**：实际为 3.4.4；3.x 用 `POST /api/v1/workflows/{id}/publish` 代替旧的 activate，且被引用的子工作流必须先发布，否则父工作流发布报 400。
2. **镜像获取**：Docker Hub 直连不可用，镜像站拉取会在最后几层卡住（Docker 29 兼容问题）。最终用 `crane pull docker.m.daocloud.io/n8nio/n8n:latest` + `docker load` 完成。
3. **状态文件写入**：原计划的 base64 + Execute Command 方案会因命令长度截断（`base64: truncated input`），改为原生的 Convert to File (toText) → Read/Write Files from Disk (write)。
4. **WF1 数据合并**：Code 节点多条输入连线会被 n8n 分别触发，改为 Merge(append, 2 输入) 合并腾讯/牛客两路后只执行一次组装。
5. **工作流创建方式**：用户选择 API Key 不落盘，因此通过 n8n Public API（curl + 临时 key）创建/更新，未使用 n8n-mcp 管理工具（需重启会话加载）。
6. **子代理限制**：本会话子代理无法写文件（auto mode 安全检查不可用），实现由主会话完成，子代理用于规格与代码质量审查。
7. **PushPlus**：截至本文档更新时尚未配置 token，微信通道待用户扫码后补上；桌面通道已全链路验证。
8. **错误工作流**：WF4 已通过 `settings.errorWorkflow` 绑定到 WF1/WF2；n8n 的错误工作流只对生产/定时执行触发，手动执行不触发。
9. **测试命令**：`node --test tests/lib/` 在 Node 24 下把目录当测试文件，改用 `node --test tests/lib/*.test.js`。
10. **简报改为岗位精选（用户 2026-12-04 追加需求）**：WF1 新增 `筛选代表`（按 `config.digest.priorityTitles/preferKeywords` 打分，默认 5 条）→ `岗位详情`（GET `/api/v1/jobDetails/getJobDetailsByPostId?postId=...`）→ `整理详情`（按 postId 配对，`desc/request` 为空时回退 `topicDetail/topicRequirement`）→ Merge 汇总；简报只展示精选岗位的职责与要求（截断 120/180 字）。
11. **PushPlus 绑定**：用户关注公众号后打通，发送日志 `code 200`；此前「接收用户未关注公众号」为绑定未生效。
