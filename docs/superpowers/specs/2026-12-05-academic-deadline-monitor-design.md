# 学业截止提醒与竞赛通知监控 — 设计

日期：2026-12-05
状态：已与用户确认（用户明确：不需要研究生院通知；其余按本设计执行）

## 1. 背景与目标

现有 n8n 系统已覆盖求职简报（WF1）与通用提醒（WF2），通知统一由 WF3 发送（微信 PushPlus + 桌面 Toast），错误由 WF4 告警。

本次新增「学业 deadline 监控」：

- **手动清单 + 多级提醒**：作业 / 考试 / 竞赛报名 / 保研等重要截止日期，按 T-7 / T-3 / T-1 / 当天自动提醒。
- **竞赛通知监控**：抓取竞赛官网新通知，发现新公告即推送标题 + 链接。

用户已确认：
- 不需要研究生院通知。
- 教务处 / 学院官网有 WAF 反爬，实测无法稳定抓取 → 作业/考试日期由手动清单覆盖。

## 2. 范围

### 做（v1）

1. **WF5 学业截止提醒**：每天 08:05 + 手动触发。
2. **WF6 竞赛通知监控**：每天 08:10 + 手动触发；v1 接入全国大学生数学建模竞赛官网「通知与公告」。
3. **桌面看板页**：`/deadlines` 倒计时看板、`/notices` 最近通知列表（由通知桥提供）。
4. **桌面 Toast 按钮**：按标题关键词跳转对应页面。
5. **数据文件与状态去重**、单元测试、CLI 导入 + 发布部署。

### 不做（v1）

- 研究生院通知（用户不需要）。
- 教务处 / 学院官网抓取（WAF）。
- LLM 自动解析通知正文中的截止日期。
- 修改现有 WF1 / WF2 / WF3。

## 3. 数据模型

### 3.1 `data/deadlines.json`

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
      "channels": ["wechat", "desktop"],
      "enabled": true
    }
  ]
}
```

- `category`：作业 / 考试 / 竞赛 / 保研 / 其他（自由文本，用于看板标签）。
- `due`：本地时间 ISO 字符串（+08:00）。
- `remindDays`：提前提醒天数，缺省 `[7, 3, 1, 0]`；同一截止同一天数只提醒一次。
- `channels`：可选，缺省微信 + 桌面。

### 3.2 `data/sources.json`

```json
{
  "version": 1,
  "sources": [
    {
      "id": "mcm",
      "name": "全国大学生数学建模竞赛",
      "url": "https://www.mcm.edu.cn/html_cn/block/20ead73cbcf5a1c24b91947f98d7aac2.html",
      "enabled": true
    }
  ]
}
```

- v1 解析器按 `source.id` 内置（`mcm`：`<a href="/html_cn/node/...">标题</a> (YY-MM-DD)`）。
- 新增源时先验证可达性与页面结构，再补解析器。

### 3.3 状态文件

`data/state-deadlines.json`

```json
{
  "version": 1,
  "sent": { "exam-ds@7d": "2026-12-05T08:05:00+08:00" }
}
```

`data/state-notices.json`

```json
{
  "version": 1,
  "seen": { "mcm:/html_cn/node/xxx.html": "2026-12-05T08:10:00+08:00" }
}
```

`data/notices-latest.json`（看板数据，最近 50 条）

```json
{
  "version": 1,
  "updatedAt": "2026-12-05T08:10:00+08:00",
  "items": [
    { "sourceId": "mcm", "sourceName": "全国大学生数学建模竞赛", "title": "...", "url": "https://www.mcm.edu.cn/html_cn/node/xxx.html", "date": "2026-11-08" }
  ]
}
```

状态清理：deadline 的 sent 键保留 180 天；notices 的 seen 键保留 180 天，避免无限增长。

## 4. 核心逻辑（纯函数，放 `lib/`）

### 4.1 `lib/deadlines-core.js`

- `computeDeadlineReminders({ deadlines, sent, nowMs })`
  - 仅处理 `enabled !== false` 且 `due` 可解析、`due > now` 的条目。
  - 按 **Asia/Shanghai 本地日期**计算 `daysLeft`（日期粒度，非 24 小时取整）。
  - 当 `daysLeft ∈ remindDays` 且 `sent[key]` 不存在时产生提醒，`key = "${id}@${daysLeft}d"`。
  - 返回 `{ due, nextSent, notification }`。
- `buildDeadlineNotification(dueItems, nowMs)`
  - 标题：`⏳ 学业截止提醒`（多条时 `⏳ N 项学业截止`）。
  - Markdown：每条含分类、标题、截止日期（星期）、剩余天数、备注/链接。
  - shortText：前若干条摘要。
- `computeDaysLeft(dueMs, nowMs)`：按本地日期差计算，截止当天为 0。
- `pruneSent(sent, nowMs, ttlMs)`：清理 180 天前状态。

### 4.2 `lib/notices-core.js`

- `parseMcmNotices(html, baseUrl)`：解析数学建模通知列表，返回 `{title, url, date}` 数组。
- `parseNoticesForSource(source, html)`：按 `source.id` 分派解析器。
- `diffNotices({ parsedBySource, seen, nowMs })`：
  - 去重键 `${sourceId}:${url}`；未见过的为新通知。
  - 返回 `{ newItems, nextSeen, latestItems }`。
- `buildNoticeNotification(newItems, nowMs)`：标题 `📢 竞赛通知`；Markdown 列出来源、标题、日期、链接。

### 4.3 通知文案

- WF5 标题固定含「学业」/「截止」→ 桌面按钮跳 `/deadlines`。
- WF6 标题含「通知」→ 桌面按钮跳 `/notices`。

## 5. 工作流

### 5.1 WF5 学业截止提醒

节点：

1. `每天0805`：scheduleTrigger，cron `5 8 * * *`，misfirePolicy=coalesce
2. `手动执行`：manualTrigger
3. `读取数据`：executeCommand
   `printf '{"deadlines":'; cat /data/deadlines.json; printf ',"state":'; cat /data/state-deadlines.json 2>/dev/null || printf 'null'; printf '}'`
4. `计算截止提醒`：Code（lib/deadlines-core.js + glue）
5. `有到期截止`：IF `dueCount > 0`
6. `发送通知`：executeWorkflow → WF3（`__WF3_ID__`，构建时注入）
7. `生成截止状态`：convertToFile（toText, nextStateJson）
8. `写入截止状态`：readWriteFile `/data/state-deadlines.json`

连接参照 WF2：读取→计算→（IF→发送）与（生成状态→写入状态）并行。

### 5.2 WF6 竞赛通知监控

节点：

1. `每天0810`：scheduleTrigger，cron `10 8 * * *`，misfirePolicy=coalesce
2. `手动执行`：manualTrigger
3. `读取配置`：executeCommand
   `printf '{"sources":'; cat /data/sources.json; printf ',"state":'; cat /data/state-notices.json 2>/dev/null || printf 'null'; printf '}'`
4. `拆分源`：Split Out `sources.sources`
5. `抓取页面`：HTTP Request，URL `={{ $json.url }}`，超时 20s，失败继续（错误分支记录状态）
6. `解析通知`：Code（lib/notices-core.js + glue，按 source 分派）
7. `汇总去重`：Code（合并各源结果、对比 seen、生成 notification 与 nextState、latestItems）
8. `有新通知`：IF `newCount > 0`
9. `发送通知`：executeWorkflow → WF3
10. `写入通知状态`：convertToFile + readWriteFile `/data/state-notices.json`
11. `写入看板数据`：convertToFile + readWriteFile `/data/notices-latest.json`

（v1 单源时可简化为线性流程；保留 Split/汇总结构以便加源。）

## 6. 桌面通知桥与看板

修改 `scripts/toast-server.ps1`：

- 新增 `GET /deadlines` → 调用 `scripts/deadlines-view.mjs <tmp>` 生成 HTML。
- 新增 `GET /notices` → 调用 `scripts/notices-view.mjs <tmp>` 生成 HTML。
- Toast action 映射：
  - 标题含 `简报` → `http://127.0.0.1:8787/briefing`
  - 标题含 `学业` 或 `截止` → `/deadlines`
  - 标题含 `通知` → `/notices`

新增页面脚本（Node，输出到临时文件，UTF-8）：

- `scripts/deadlines-view.mjs`
  - 读取 `data/deadlines.json`，计算剩余天数并排序。
  - 卡片式：分类标签、标题、截止日期 + 星期、剩余天数、备注/链接。
  - 紧急配色：≤1 天红、≤3 天橙、≤7 天黄、其余灰；已过期置灰。
  - 空态提示。
- `scripts/notices-view.mjs`
  - 读取 `data/notices-latest.json`，按日期倒序列出：来源、标题（链接）、日期。
  - 空态提示。

样式与 `/briefing` 保持一致（卡片、系统字体、深色模式）。可抽公共 shell 到 `scripts/view-common.mjs`，但不强制重构已有 `briefing-view.mjs`。

## 7. 部署

1. `node scripts/build-workflows.mjs <WF3_ID>` 生成 `workflows/*.final.json`（wf3 id 由 `WF3_ID` 环境变量或参数传入）。
2. 把 `wf5-*.final.json` / `wf6-*.final.json` 复制到 `data/`（容器内可见为 `/data`）。
3. 导入：
   `docker exec n8n n8n import:workflow --input=/data/<file> --activeState=fromJson`
4. 发布（n8n 3.x）：
   `docker exec n8n n8n publish:workflow --id=<workflowId>`
5. 校验：
   - `workflow_entity.active = 1`
   - `scheduled_job` 出现 `5 8 * * *` / `10 8 * * *`
   - 手动/定时执行记录成功，微信 + 桌面通知到达，看板页面可打开。

> 备注：`docker exec n8n n8n execute` 在服务运行时会因 Task Broker 端口 5679 冲突失败；端到端验证优先用临时短周期 cron（如 `*/2 * * * *`）触发后再改回正式 cron，或停服执行后恢复。

## 8. 错误处理

- 读取/解析失败：Code 节点抛出明确错误，由 n8n 执行失败触发 WF4 桌面告警。
- HTTP 抓取失败：单源失败不阻断其他源；通知中标注「⚠️ 源暂不可用」，并在状态里保留旧数据。
- 通知发送失败：WF3 已有重试（3 次、5s 间隔）与错误输出。

## 9. 测试

单元测试（`node --test tests/lib`）：

- `tests/lib/deadlines-core.test.js`
  - T-7/T-3/T-1/T-0 阶段触发；同日去重；过期跳过；本地日期边界（23:59 / 00:01）。
- `tests/lib/notices-core.test.js`
  - mcm 解析 fixture（标题/链接/日期）；去重键；新通知判定；通知文案。

端到端：

- 手动/短周期触发 WF5：`deadlines.json` 放一条 3 天后到期的测试项 → 收到提醒，状态写入。
- 触发 WF6：抓取 mcm → 首次建立基线（不推送或按设计推送最新？见下）→ 新增条目可推送。
- 打开 `/deadlines`、`/notices` 验证渲染与链接。
- 点击桌面 Toast 按钮验证跳转。

> 首次运行 WF6 的语义：`state-notices.json` 不存在时，只建立基线、不推送历史通知（避免一次性轰炸）；从第二次起推送新增。实现时在 Code 中处理 `state === null` 分支。

## 10. 风险与后续

- n8n 3.x 的 publish/version 机制与 import 行为需实测；必要时用 UI 兜底发布。
- 数学建模官网页面结构变更会导致解析失败 → 失败告警 + 可快速修解析器。
- 后续可扩展：更多竞赛源、保研政策源、LLM 解析通知正文截止日期、把「今日学业截止」并入 WF1 早报。
