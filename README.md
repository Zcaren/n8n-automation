# n8n 求职简报与定时提醒

## 这套东西做什么

- **每天 12:30（本地）**：推送求职简报（腾讯岗位精选 + 职责/要求、关注大厂网申日程、今日提醒）到微信 + Windows 桌面；**每天 08:05（云端）** 发合并早报（学业提醒 + 求职简报），电脑关机也能收。精选数量与关键词可在 `data/config.json` 调整。
- **每 10 分钟**：检查 `data/todos.json`，到期提醒即时推送（支持 once / daily / weekly）。
- **每天 08:05**：学业截止多级提醒（T-7 / T-3 / T-1 / 当天），覆盖作业、考试、竞赛报名、保研节点。云端每天都会发一条合并早报：学业提醒 + 腾讯岗位精选 + 大厂网申日程。
- **每天 08:10**：竞赛官网新通知监控（v1 接入数学建模官网），发现新公告推送标题 + 链接。
- **云端微信推送**：GitHub Actions 每天 08:05 发一条合并早报（学业提醒 + 腾讯岗位精选 + 大厂网申日程），电脑关机也发；本地 WF5 只发桌面通知，避免重复。
- **开机摘要**：登录后自动弹一条「即将到期」桌面提醒，不管几点开机。
- **AI-Agent 学习计划**：阶段 A–H 的 13 个学习里程碑接入提醒（提前 30/14/7/3/1/0 天）；每周日 20:00 复盘提醒。
- 数据源故障不阻断：简报里标注「⚠️ 暂不可用」。
- 错误兜底：WF4 通过桌面通知告警（对定时/生产执行生效）。

## 当前部署

- n8n **3.4.4**，Docker 容器 `n8n`，地址 http://127.0.0.1:5678
- 桌面通知桥：PowerShell 监听 `127.0.0.1:8787`，随登录自启（启动文件夹 `n8n-toast.vbs`）；通知自带「查看详情」按钮：简报 → `/briefing`，学业截止 → `/deadlines`，竞赛通知 → `/notices`
- 工作流（n8n 3.x 用 **Publish** 代替旧的 Activate）：
  - **WF1 每日求职简报**：Schedule 12:30 + 手动触发（08:05 的早报由云端负责）
  - **WF2 定时提醒**：Schedule 每 10 分钟 + 手动触发
  - **WF3 通知发送子流程**：被 WF1/WF2 调用；微信 PushPlus + 桌面 Toast
  - **WF4 工作流错误告警**：Error Trigger，仅桌面通道
  - **WF5 学业截止提醒**：Schedule 08:05 + 手动触发；读 `data/deadlines.json` 做多级提醒
  - **WF6 竞赛通知监控**：Schedule 08:10 + 手动触发；抓取 `data/sources.json` 中的竞赛官网新公告
  - **WF0 通知测试（手动）**：用于单独测试通知链路
- **云端**：GitHub 私有仓库 `Zcaren/n8n-automation`，Actions 工作流 `deadline-push`（每天 08:05 微信推送）
- **开机摘要**：启动文件夹 `n8n-boot-summary.vbs`（登录后执行 `scripts/boot-summary.mjs`）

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

### 维护学业截止清单

编辑 `data/deadlines.json`：

```json
{
  "version": 1,
  "deadlines": [
    {
      "id": "exam-ds",
      "title": "数据结构期末考试",
      "category": "考试",
      "due": "2027-01-10T09:00:00+08:00",
      "remindDays": [7, 3, 1, 0],
      "detail": "地点：第四教学楼",
      "link": "",
      "channels": ["desktop"],
      "enabled": true
    }
  ]
}
```

- `category`：作业 / 考试 / 竞赛 / 保研 / 其他
- `remindDays`：提前提醒天数，默认 `[7, 3, 1, 0]`；同一截止的同一阶段只提醒一次
- `channels`：本地只发桌面（`["desktop"]`）；微信由 GitHub Actions 云端发送，避免重复
- 看板：http://127.0.0.1:8787/deadlines
- **修改后记得 commit + push** 到 GitHub（`git add data/deadlines.json && git commit -m "update deadlines" && git push`），云端才会读到最新清单

### AI-Agent 学习计划

- 路线文档：`C:\Users\Mikasa\Desktop\Legend\AI-Agent学习路线.md`（v3.0）
- 阶段 A–H 的 13 个里程碑已作为 `category: "学习"` 录入 `data/deadlines.json`，提前 30/14/7/3/1/0 天提醒
- 每周日 20:00 由 WF2 发「每周复盘（30 分钟）」提醒（`data/todos.json` 的 `weekly-review`）
- 修改里程碑同样编辑 `data/deadlines.json` 并 commit + push

### 维护通知源

编辑 `data/sources.json` 的 `sources`。v1 内置解析器：`id: "mcm"`（全国大学生数学建模竞赛）。

- 看板：http://127.0.0.1:8787/notices
- 首次运行只建立基线，不推送历史通知；之后只推新增公告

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
- **学业/通知看板打不开**：`curl http://127.0.0.1:8787/health`；不行则重新运行启动 VBS；Node 脚本在 `scripts/*-view.mjs`。
- **云端微信没发**：GitHub → Actions → `deadline-push` 查看运行记录；确认仓库 Secrets 里有 `PUSHPLUS_TOKEN`；仓库连续 60 天无活动时定时任务会被 GitHub 暂停，手动 Run 一次即可恢复。

## 已知限制

- 需要电脑开机且 Docker Desktop 运行；关机期间错过的简报会在恢复后补跑一次（可能晚点）。
- 牛客只取第 1 页（最新 20 条日程）。
- 南理工就业网 91job 接口未接入。
- PushPlus 免费额度 200 条/天。
- 教务处 / 学院官网有 WAF 反爬，无法自动抓取；考试、作业日期需手动维护在 `data/deadlines.json`。
- 通知监控 v1 仅数学建模官网；新增源需要补解析器。
- GitHub Actions 定时可能有几分钟延迟；云端只发微信，桌面提醒由本地负责。
