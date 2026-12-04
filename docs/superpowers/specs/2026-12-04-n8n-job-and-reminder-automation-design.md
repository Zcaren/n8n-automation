# n8n 求职简报与定时提醒自动化 — 设计文档

- 日期：2026-12-04
- 状态：已获用户口头批准（方案 A）
- 项目根目录：`C:\Users\Mikasa\n8n\`
- 运行时数据目录：`C:\Users\Mikasa\n8n\data\`

## 1. 背景与目标

用户是南京理工大学智能科学专业大二学生，目标 2028 年暑期进入腾讯实习，日常需要：

1. 及时获知腾讯校招/实习岗位、其他一线大厂校招日程、本地/校内就业机会；
2. 每天两次（8:00、12:30）收到汇总简报（微信 + Windows 桌面通知）；
3. 按自定义时间收到定时提醒（一次性/每天/每周），同样双通道通知。

用户已具备：n8n-mcp 插件与 MCP server（v2.104.2，stdio）已配置。本地尚无 n8n 实例，Docker 未安装。

**本设计只做**：n8n 工作流 + 部署 + 数据源接入 + 通知桥。不做求职自动投递、简历生成等。

## 2. 需求清单

| 编号 | 需求 | 验收方式 |
|---|---|---|
| R1 | 每天 8:00、12:30 推送求职简报到微信 + Windows 桌面 | 到点收到双通道消息 |
| R2 | 简报含：腾讯校招新岗位、关注大厂新开网申日程、今日待办提醒 | 消息内容分节呈现 |
| R3 | 定时提醒支持 once / daily / weekly，到点推送 | 设 5 分钟后提醒能收到 |
| R4 | 去重：同一岗位/提醒不重复推送 | 连续两次运行无重复 |
| R5 | 单数据源故障不中断整体推送 | 模拟源不可用时简报标注降级 |
| R6 | 首次运行只建立基线，不轰炸历史数据 | 首跑无大量消息 |

## 3. 总体架构（方案 A）

```
Windows 主机
├─ Docker Desktop (WSL2 后端)
│   └─ container: n8n (端口 5678, TZ=Asia/Shanghai)
│       ├─ WF1 每日简报     Schedule: 08:00 / 12:30
│       ├─ WF2 定时提醒     Schedule: 每 10 分钟
│       ├─ WF3 通知子流程   Execute Workflow (被 WF1/WF2 调用)
│       └─ WF4 错误告警     Error Trigger（兜底）
├─ PowerShell 通知桥  http://0.0.0.0:8787/notify  （开机自启，任务计划）
└─ C:\Users\Mikasa\n8n\
    ├─ compose.yaml
    ├─ .env                     # PushPlus token、通知桥密钥等（不提交）
    ├─ data\                    # 挂载进容器 /data
    │   ├─ todos.json           # 用户维护的提醒清单
    │   ├─ config.json          # 关注公司、推送时间等
    │   ├─ state-jobs.json      # WF1 岗位去重状态（自动创建）
    │   ├─ state-reminders.json # WF2 提醒去重状态（自动创建）
    │   └─ logs\                # 每次发送的记录
    ├─ scripts\toast-server.ps1 # 桌面通知桥
    └─ docs\superpowers\specs\  # 本设计文档
```

**外部数据源**（只读，无登录）：
- 腾讯校招 API（已验证）
- 牛客校招日程页（已验证，SSR 内嵌 JSON）
- 南理工就业网 91job（待挖掘接口，失败时降级）

**推送出口**：
- 微信：PushPlus HTTP API（用户扫码获取 token，免费额度 200 条/天）
- 桌面：n8n 容器 → `host.docker.internal:8787` → PowerShell Toast

## 4. 数据源适配器（已验证细节）

### 4.1 腾讯校招（已验证 ✅）

- 岗位搜索：`POST https://join.qq.com/api/v1/position/searchPosition`
  - Body：`{"pageIndex":1,"pageSize":1000,"keyword":""}`（2026-12-04 实测一次返回全部 879 个岗位）
  - 实测 `projectId` 参数不生效（2 / 1 / 12 返回结果相同），v1 采用单次全量请求，按 postId 去重
  - 返回 `data.positionList[]`：`id, positionTitle, projectId, projectName, bgs, workCities, postId`
  - `data.count` 为总数
- 请求头：`User-Agent`（浏览器 UA）、`Referer: https://join.qq.com/post.html`、`Content-Type: application/json`
- 去重键：`postId`
- 未来岗位超过 1000 条时需加分页（`pageIndex` 递增）

### 4.2 牛客校招日程（已验证 ✅）

- 页面：`GET https://www.nowcoder.com/jobs/school/schedule`（第 1 页 SSR，无需登录）
- 数据结构：HTML 中 `window.__INITIAL_STATE__` → `scheduleData`：
  - `totalCount`（约 22897）、`totalPage`（约 1145）、`currentPage`、`datas[]`（20 条/页）
  - 每条：`name, companyId, wangshenBeginDate(ms), wangshenEndDate(ms), cityList[]`
  - 按网申开始时间倒序，新日程会出现在第 1 页
- 处理：HTTP 拉页面 → Code 节点正则提取 `window.__INITIAL_STATE__` JSON → 取 `scheduleData.datas`
- 过滤：`config.json.watchCompanies` 公司名单（模糊匹配 company name）
- 去重键：`companyId + "_" + wangshenBeginDate`
- 后续可扩展翻页（v1 只看第 1 页，必要时加第 2 页）

### 4.3 南理工就业网 91job（待定 ⚠️）

- 站点：`https://njust.91job.org.cn/sub-station/home/10288`
- 现状：Vue SPA；公共接口前缀疑似 `/pub/`（另有 `/stu/`、`/mgr/` 需登录接口），岗位列表/宣讲会/公告的具体路径待从懒加载 chunk 中挖掘
- 策略：实现阶段优先挖 `/pub/` 接口（岗位、招聘会、公告）；若 2 小时内无法稳定拿到，降级方案依次为：江苏省高校就业平台、学校就业公众号 RSS 化、暂缺省并在简报标注
- 本适配器在 v1 中按「失败不阻断」处理

## 5. 工作流设计

### 5.1 WF1 每日简报

触发：Schedule Trigger，cron `0 8 * * *` 与 `30 12 * * *`（时区 Asia/Shanghai）

流程：
1. Read File `config.json` + `todos.json` + `state.json`（state 不存在则用默认空状态）
2. **腾讯分支**：HTTP POST searchPosition（pageSize=1000 一次取全量）→ Code 标准化并按 postId 去重
3. **牛客分支**：HTTP GET 日程页 → Code 解析 `window.__INITIAL_STATE__.scheduleData.datas` → 过滤 watchCompanies
4. **待办分支**：Code 计算 todos 中今天到期的提醒（once 的 due 日期为今天；daily/weekly 按 time 列在今日）
5. Merge 各分支 → Code 组装 Markdown 简报（分节：今日提醒 / 腾讯新岗位 / 大厂新日程 / 数据源状态）与桌面短摘要
6. 与 `state.json` 对比：新岗位标记为新；**首跑（`initialized=false`）只写状态不发岗位**，简报注明「已建立基线」
7. Execute Workflow → WF3（channels: wechat + desktop）
8. Write File 更新 `state-jobs.json`（jobs 部分）

简报内容上限：微信 markdown 长文；桌面 Toast 只放标题 + 前 6 行摘要。

### 5.2 WF2 定时提醒

触发：Schedule Trigger，每 10 分钟（`*/10 * * * *`，Asia/Shanghai）

流程：
1. Read `config.json` + `todos.json` + `state.json`
2. Code 计算到期提醒：
   - 窗口 = (`state.lastReminderCheck`, now]，首次运行窗口 = [now-10min, now]
   - once：`due` 落入窗口；补发规则：若从未发送且过期 ≤ `config.catchUpHours`（默认 24h），补发并标注「补发」
   - daily：今日 `time` 落入窗口（错过的按补发规则）
   - weekly：今日为 `weekday` 且 `time` 落入窗口（ISO：周一=1，周日=7）
   - `enabled=false` 跳过
3. 去重键：`reminderId + "@" + 本次应触发时间(ISO)`
4. 组装短消息 → Execute WF3（channels 按 reminders[].channels，默认双通道）
5. Write File 更新 `state-reminders.json`：`lastReminderCheck`、`sentReminders`

### 5.3 WF3 通知子流程

触发：Execute Workflow Trigger（Define Below 输入）
输入：`title`(string)、`markdown`(string)、`shortText`(string)、`channels`(string[]，默认 `["wechat","desktop"]`)

流程（并行两支，互不阻塞）：
1. **微信**：HTTP POST `https://www.pushplus.plus/send`
   - Body：`{"token": <env PUSHPLUS_TOKEN>, "title": title, "content": markdown, "template": "markdown"}`
   - `retryOnFail: true`（3 次）、`continueOnFail: true`
2. **桌面**：HTTP POST `http://host.docker.internal:8787/notify`
   - Body：`{"title": title, "message": shortText}`
   - Header：`X-Auth: <env TOAST_BRIDGE_SECRET>`
   - `retryOnFail: true`（3 次）、`continueOnFail: true`
3. 合并结果 → Write File `data/logs/YYYY-MM-DDTHH-mm-ss.json`（记录成功/失败与原因）

### 5.4 WF4 错误告警（兜底）

触发：Error Trigger（被指定为 WF1/WF2 的错误工作流）

流程：Error Trigger → HTTP 桌面通知（标题含工作流名与错误信息；仅桌面通道，避免与推送通道同源导致递归失败）。若桌面通知也失败，执行记录本身留在 n8n 执行历史中。

## 6. 数据结构

### 6.1 `data/todos.json`（用户维护）

```json
{
  "reminders": [
    { "id": "novel-wed", "title": "写小说更新", "repeat": "weekly", "weekday": 3, "time": "20:00", "enabled": true },
    { "id": "hw-1205", "title": "交课程作业", "detail": "智能科学导论", "repeat": "once", "due": "2026-12-05T23:59:00+08:00", "enabled": true },
    { "id": "water", "title": "起来喝水活动一下", "repeat": "daily", "time": "15:00", "channels": ["desktop"], "enabled": true }
  ]
}
```

字段规则：
- `id`：唯一字符串，必填
- `repeat`：`once` | `daily` | `weekly`，必填
- `once` 需 `due`（ISO8601 带 +08:00）；`daily` 需 `time`；`weekly` 需 `weekday` + `time`
- `channels` 可选，默认 `["wechat","desktop"]`
- `enabled` 默认 true

### 6.2 `data/config.json`（用户可调）

```json
{
  "watchCompanies": ["腾讯", "字节跳动", "阿里巴巴", "美团", "网易", "百度", "华为", "小米", "京东", "快手", "拼多多", "滴滴", "小红书", "哔哩哔哩", "大疆", "米哈游"],
  "catchUpHours": 24,
  "timezone": "Asia/Shanghai"
}
```

说明：
- `watchCompanies` 为模糊匹配：牛客公司名包含该字符串即命中（如「腾讯」可命中「腾讯科技」）
- 简报推送时间（08:00 / 12:30）在 WF1 的 Schedule Trigger 中设置，修改需在 n8n 界面调整，不在此文件

### 6.3 状态文件（工作流维护，勿手改）

拆分为两个文件，避免 WF1 与 WF2 同时运行互相覆盖。

`data/state-jobs.json`（WF1 使用）：

```json
{
  "version": 1,
  "initialized": true,
  "sentJobs": {
    "tencent": { "1282707398326592512": "2026-12-04T08:00:00+08:00" },
    "nowcoder": { "898_1786464000000": "2026-12-04T08:00:00+08:00" }
  }
}
```

`data/state-reminders.json`（WF2 使用）：

```json
{
  "version": 1,
  "lastReminderCheck": "2026-12-04T12:30:00+08:00",
  "sentReminders": { "hw-1205@2026-12-05T23:59:00+08:00": "2026-12-05T23:59:10+08:00" }
}
```

清理规则：超过 60 天的岗位记录在每次简报运行时清除；超过 60 天的提醒记录在每次提醒检查时清除。

## 7. 通知桥设计（PowerShell）

- 脚本：`scripts\toast-server.ps1`
- 监听 `http://0.0.0.0:8787/notify`（Docker 容器需经 `host.docker.internal` 访问主机，故不能只绑 127.0.0.1）
- 鉴权：`X-Auth` 请求头必须等于 `TOAST_BRIDGE_SECRET`（与 `.env` 一致），否则 401
- 弹窗：优先使用 Windows Runtime Toast API（PowerShell 5.1 原生，含 AppID 注册）；若失败回退到 `BurntToast` 模块；再失败回退 `msg.exe`
- 开机自启：VBS 启动脚本放入用户「启动」文件夹（无需管理员权限），隐藏窗口启动 PowerShell 脚本
- 健康检查：`GET /health` 返回 200

## 8. 部署与配置

1. **Docker Desktop**：安装（WSL2 后端），开启开机启动；国内网络下配置镜像加速
2. **n8n 容器**：`compose.yaml`
   - image：`n8nio/n8n`（拉不动则用镜像站）
   - ports：`127.0.0.1:5678:5678`（仅本机）
   - env：`TZ=Asia/Shanghai`、`GENERIC_TIMEZONE=Asia/Shanghai`、`N8N_ENCRYPTION_KEY`（必需）、`N8N_SECURE_COOKIE=false`（本地 HTTP）、`PUSHPLUS_TOKEN`（来自 .env）、`TOAST_BRIDGE_SECRET`（来自 .env）、`N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS=false`（Windows 挂载）、`N8N_RESTRICT_FILE_ACCESS_TO=/data`（允许读写数据目录）、`NODES_EXCLUDE=["n8n-nodes-base.localFileTrigger"]`（启用 Execute Command，保留 LocalFileTrigger 禁用）
   - volumes：`./data:/data`、`./n8n_data:/home/node/.n8n`
   - `restart: unless-stopped`
3. **PushPlus**：用户微信扫码注册 → 复制 token → 写入 `.env`
4. **通知桥**：放置脚本 → 配置密钥 → 注册任务计划 → `curl` 测试弹窗
5. **n8n**：首次打开创建 owner 账号 → Settings 创建 API Key → 更新 n8n-mcp 配置（`N8N_API_URL=http://localhost:5678` + `N8N_API_KEY`）→ 重启会话
6. **工作流**：用 n8n-mcp 工具构建/导入 WF1/WF2/WF3，`validate_workflow` 通过后激活
7. **数据初始化**：创建 `todos.json`、`config.json` 示例

## 9. 错误处理

- 所有外部 HTTP：超时 10s、重试 3 次（指数退避）
- WF3 两通道互相独立（`continueOnFail`），任一失败不影响另一通道
- 数据源失败：对应分支产出「⚠️ XX 源暂不可用」占位，不阻断简报
- 数据文件缺失/损坏：Code 节点 try/catch，简报标注「todos.json 无法解析」
- n8n 容器：`restart: unless-stopped`
- 发送结果全部落盘 `data/logs/`
- 工作流级兜底：WF4（Error Trigger）绑定为 WF1/WF2 的错误工作流，仅走桌面通知通道，避免递归

## 10. 安全

- PushPlus token、通知桥密钥放 `.env`，`.gitignore` 排除；不写入工作流 JSON
- 通知桥校验共享密钥；监听 0.0.0.0 的暴露面仅为局域网，风险可接受（只弹通知）
- 不抓取需要登录的页面，不使用用户 Cookie
- n8n 端口仅绑定 127.0.0.1，不上公网

## 11. 测试与验收

1. `validate_workflow` 校验三个工作流无错误
2. WF3 手动执行：微信 + 桌面各收到测试消息
3. WF2：设置 5 分钟后一次性提醒 → 到点收到；同一提醒不重复
4. WF1：手动触发 → 简报含三节内容；连跑两次第二次无重复岗位
5. 首次运行基线：清空 state → 触发 → 无岗位轰炸
6. 故障演练：把牛客 URL 临时改成不可达域名 → 简报仍发出且标注降级
7. 时区校验：确保 8:00/12:30 为北京时间

## 12. 已知限制

- 需要电脑开机且 Docker Desktop 运行；关机期间错过的简报不补发（提醒可补发 ≤ catchUpHours）
- 数据源为第三方公开页面/API，接口变更需维护适配器
- 腾讯岗位一次请求 `pageSize=1000`（当前 879 条），未来超过 1000 条需加分页
- 牛客仅取第 1 页（最新 20 条日程），如需更全可加翻页
- 南理工就业网接口未验证，可能替换为替代源
- PushPlus 免费额度 200 条/天，当前用量远低于上限

## 13. 不在本期范围

- 手机端独立推送（ntfy 方案 B）
- 实习僧/Boss 直聘等强反爬平台
- 双向交互（微信内标记完成）
- 自动投递简历
- 多用户支持

## 14. 里程碑

1. M1 环境：Docker + n8n 跑起来，MCP 可管理
2. M2 通知链：PushPlus + 桌面桥全通
3. M3 WF3 + WF2：提醒可用
4. M4 WF1：简报可用
5. M5 验收与基线初始化

## 15. 实现备注（2026-12-04）

- n8n 实际版本 3.4.4；3.x 使用 publish 生命周期，子工作流先发布。
- 状态文件写入使用 Convert to File → Read/Write Files from Disk（base64 命令行会截断大 JSON）。
- WF1 增加 Merge(append) 合并腾讯/牛客两路数据，确保组装只执行一次。
- Docker Hub 直连不可用，镜像通过 crane + DaoCloud 导出后 docker load。
- 简报按用户追加需求改为「岗位精选」：WF1 增加筛选代表/岗位详情/整理详情分支，默认 5 条，附带职责与要求（详情接口 `getJobDetailsByPostId`）。
- PushPlus 已打通，微信发送日志 `code 200`。
- 详细偏离记录见实现计划文档末尾「实施记录与计划偏离」。
