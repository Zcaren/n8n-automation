# n8n 求职简报与定时提醒

## 这套东西做什么

- **每天 08:00 / 12:30**：推送求职简报（腾讯岗位精选 + 职责/要求、关注大厂网申日程、今日提醒）到微信 + Windows 桌面。精选数量与关键词可在 `data/config.json` 调整。
- **每 10 分钟**：检查 `data/todos.json`，到期提醒即时推送（支持 once / daily / weekly）。
- 数据源故障不阻断：简报里标注「⚠️ 暂不可用」。
- 错误兜底：WF4 通过桌面通知告警（对定时/生产执行生效）。

## 当前部署

- n8n **3.4.4**，Docker 容器 `n8n`，地址 http://127.0.0.1:5678
- 桌面通知桥：PowerShell 监听 `127.0.0.1:8787`，随登录自启（启动文件夹 `n8n-toast.vbs`）
- 工作流（n8n 3.x 用 **Publish** 代替旧的 Activate）：
  - **WF1 每日求职简报**：Schedule 08:00 / 12:30 + 手动触发
  - **WF2 定时提醒**：Schedule 每 10 分钟 + 手动触发
  - **WF3 通知发送子流程**：被 WF1/WF2 调用；微信 PushPlus + 桌面 Toast
  - **WF4 工作流错误告警**：Error Trigger，仅桌面通道
  - **WF0 通知测试（手动）**：用于单独测试通知链路

## 常用操作

### 启动 / 停止

```bash
cd C:/Users/Mikasa/n8n
docker compose up -d      # 启动 n8n
docker compose stop       # 停止
```

桌面通知桥随登录自启。手动启动/检查：
```bash
wscript.exe "$APPDATA/Microsoft/Windows/Start Menu/Programs/Startup/n8n-toast.vbs"
curl http://127.0.0.1:8787/health   # 应返回 {"ok":true}
```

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
- 修改后无需重启，WF2 每 10 分钟读取一次

### 维护关注公司

编辑 `data/config.json` 的 `watchCompanies`（模糊匹配牛客公司名）。

### 调整简报精选

`data/config.json` 的 `digest`：

- `maxTencentJobs`：每期精选岗位数（默认 6）
- `preferKeywords`：打分关键词
- `priorityTitles`：优先展示的核心岗位名（默认 AI应用工程师 / Agent开发工程师 / AI全栈工程师 / AI算法工程）

简报里的每个精选岗位会附带「岗位职责」和「任职要求」（来自腾讯岗位详情接口）。

### 创建 n8n API Key（需要脚本操作 n8n 时）

n8n 左下角 Settings → **n8n API** → Create an API key。密钥只显示一次，注意保存。本项目不会把 API Key 写入仓库文件。

### 重置状态

```bash
rm data/state-jobs.json        # 下次简报重建岗位基线
rm data/state-reminders.json   # 下次检查重建提醒基线
```

### 查看日志

- 通知发送日志：`data/logs/`
- 通知桥日志：`data/toast-server.log`
- n8n 执行历史：浏览器 → Executions

## 数据源

- 腾讯校招：`POST https://join.qq.com/api/v1/position/searchPosition`（单次 pageSize=1000，当前约 879 个岗位）
- 牛客校招日程：`GET https://www.nowcoder.com/jobs/school/schedule`（解析页面内嵌 `window.__INITIAL_STATE__`）
- 南理工就业网（91job）：待接入（v1.1）

## 微信推送配置

PushPlus（https://www.pushplus.plus/）微信扫码获取 token 后，写入 `.env` 的 `PUSHPLUS_TOKEN=`，然后：
```bash
docker compose up -d --force-recreate n8n
```
未配置 token 时微信通道会失败，但桌面通道不受影响，n8n 执行仍成功。

## 故障排查

- **n8n 打不开**：`curl http://127.0.0.1:5678/healthz` 应返回 200；确认 Docker Desktop 在运行。
- **桌面不弹**：`curl http://127.0.0.1:8787/health`；不行则重新运行启动 VBS。
- **拉镜像卡住**：本机网络直连 Docker Hub 不稳定，使用镜像加速或 `crane` 导出再 `docker load`。
- **简报没按时来**：确认 WF1 处于 Active（Published）；电脑睡眠期间错过的定时由 misfirePolicy=coalesce 在恢复后补跑一次。

## 已知限制

- 需要电脑开机且 Docker Desktop 运行；关机期间错过的简报会在恢复后补跑一次（可能晚点）。
- 牛客只取第 1 页（最新 20 条日程）。
- 南理工就业网 91job 接口未接入。
- PushPlus 免费额度 200 条/天。
