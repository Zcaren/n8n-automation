# 学业截止提醒与竞赛通知监控 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增 WF5（学业截止多级提醒）与 WF6（竞赛官网新通知监控），复用 WF3 推送，并提供 `/deadlines`、`/notices` 桌面看板。

**Architecture:** 沿用现有模式：纯逻辑放 `lib/`（CommonJS + module.exports，构建时拼进 Code 节点），工作流源文件在 `workflows/src/*.json`（`__CODE:*__` 占位符由 `scripts/build-workflows.mjs` 注入），状态文件放 `data/`，通知统一走 WF3。新工作流通过 n8n CLI `import:workflow --activeState=fromJson` + `publish:workflow` 部署。

**Tech Stack:** n8n 3.4.4（Docker）、Node 24（脚本/内置 `node:sqlite`）、PowerShell 5.1（通知桥）、Node 内置 `node:test`。

**Design:** `docs/superpowers/specs/2026-12-05-academic-deadline-monitor-design.md`

---

## 文件结构

**新建**
- `lib/deadlines-core.js` — 截止日期多级提醒纯函数
- `lib/notices-core.js` — 通知列表解析、去重、文案纯函数
- `workflows/code/wf5-deadlines.js` — WF5 Code 节点胶水
- `workflows/code/wf6-notices.js` — WF6 Code 节点胶水
- `workflows/src/wf5-deadlines.json` — WF5 定义
- `workflows/src/wf6-notices.json` — WF6 定义
- `tests/lib/deadlines-core.test.js`
- `tests/lib/notices-core.test.js`
- `scripts/view-common.mjs` — 看板共用 HTML shell
- `scripts/deadlines-view.mjs` — `/deadlines` 页面生成
- `scripts/notices-view.mjs` — `/notices` 页面生成
- `data/deadlines.json` — 截止日期清单（初始为空）
- `data/sources.json` — 通知源配置（数学建模官网）

**修改**
- `scripts/build-workflows.mjs` — libFiles 增加两个新库
- `scripts/toast-server.ps1` — 新增 `/deadlines`、`/notices` 路由；Toast 按钮按标题映射
- `README.md` — 记录新工作流与运维方式

---

### Task 1: deadlines-core 纯函数 + 单测

**Files:**
- Create: `lib/deadlines-core.js`
- Test: `tests/lib/deadlines-core.test.js`

- [ ] **Step 1: 写失败测试**

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { computeDaysLeft, computeDeadlineReminders } = require('../../lib/deadlines-core.js');
const T = (s) => Date.parse(s);

test('computeDaysLeft 按本地日期计算', () => {
  assert.equal(computeDaysLeft(T('2026-12-12T09:00:00+08:00'), T('2026-12-05T23:59:00+08:00')), 7);
  assert.equal(computeDaysLeft(T('2026-12-06T00:01:00+08:00'), T('2026-12-05T23:59:00+08:00')), 1);
  assert.equal(computeDaysLeft(T('2026-12-05T23:59:00+08:00'), T('2026-12-05T08:00:00+08:00')), 0);
});

test('T-7 触发', () => {
  const r = computeDeadlineReminders({
    deadlines: [{ id: 'e', title: '考试', category: '考试', due: '2026-12-12T09:00:00+08:00' }],
    sent: {},
    nowMs: T('2026-12-05T08:05:00+08:00'),
  });
  assert.equal(r.due.length, 1);
  assert.equal(r.due[0].daysLeft, 7);
  assert.equal(r.nextSent['e@7d'] !== undefined, true);
});

test('非提醒日（T-5）不触发', () => {
  const r = computeDeadlineReminders({
    deadlines: [{ id: 'e', title: '考试', due: '2026-12-10T09:00:00+08:00' }],
    sent: {},
    nowMs: T('2026-12-05T08:05:00+08:00'),
  });
  assert.equal(r.due.length, 0);
});

test('同一阶段去重', () => {
  const r = computeDeadlineReminders({
    deadlines: [{ id: 'e', title: '考试', due: '2026-12-12T09:00:00+08:00' }],
    sent: { 'e@7d': '2026-12-05T08:05:00.000Z' },
    nowMs: T('2026-12-05T08:05:00+08:00'),
  });
  assert.equal(r.due.length, 0);
});

test('过期跳过，通知文案含分类与剩余天数', () => {
  const r = computeDeadlineReminders({
    deadlines: [
      { id: 'old', title: '过期', due: '2026-12-04T09:00:00+08:00' },
      { id: 'hw', title: '交大作业', category: '作业', due: '2026-12-05T23:00:00+08:00' },
    ],
    sent: {},
    nowMs: T('2026-12-05T08:05:00+08:00'),
  });
  assert.deepEqual(r.due.map((d) => d.id), ['hw']);
  assert.match(r.notification.markdown, /作业/);
  assert.match(r.notification.markdown, /今天截止/);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd C:/Users/Mikasa/n8n && node --test tests/lib/deadlines-core.test.js`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现 `lib/deadlines-core.js`**

实现要点（完整函数名与导出）：
- `DL_OFFSET_MS`（+08:00）、`DL_SENT_TTL_MS`（180 天）、`DL_DEFAULT_REMIND_DAYS = [7,3,1,0]`
- `computeDaysLeft(dueMs, nowMs)`：本地日序号差
- `computeDeadlineReminders({ deadlines, sent, nowMs })`：跳过 `disabled`/非法 `due`/已过期；`daysLeft ∈ remindDays` 且未发送 → 产出；`fireKey = id@Nd`
- `buildDeadlineNotification(items, nowMs)`：标题 `⏳ 学业截止提醒...`；markdown 含分类/标题/截止时间/剩余天数/备注/链接；shortText 摘要
- `pruneDeadlineSent(sent, nowMs, ttlMs)`：清理旧状态
- `module.exports = { DL_DEFAULT_REMIND_DAYS, computeDaysLeft, computeDeadlineReminders, buildDeadlineNotification, pruneDeadlineSent }`

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/lib/deadlines-core.test.js`
Expected: PASS（全部）

- [ ] **Step 5: 提交**

```bash
git add lib/deadlines-core.js tests/lib/deadlines-core.test.js
git commit -m "feat: 学业截止多级提醒纯函数与测试"
```

---

### Task 2: notices-core 纯函数 + 单测

**Files:**
- Create: `lib/notices-core.js`
- Test: `tests/lib/notices-core.test.js`

- [ ] **Step 1: 写失败测试**

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMcmNotices, diffNotices, buildNoticeNotification } = require('../../lib/notices-core.js');

const HTML = `
<a href="/html_cn/node/aaa.html">关于2026年竞赛第一次通知</a> (26-03-24) &nbsp;&nbsp;
<a href="/html_cn/node/bbb.html">2026年竞赛第二次通知</a> (26-09-15) &nbsp;&nbsp;
<a href="/html_cn/node/aaa.html">重复链接</a> (26-03-24) &nbsp;&nbsp;
`;

test('parseMcmNotices 解析标题/链接/日期并去重', () => {
  const items = parseMcmNotices(HTML, 'https://www.mcm.edu.cn/html_cn/block/x.html');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '关于2026年竞赛第一次通知');
  assert.equal(items[0].url, 'https://www.mcm.edu.cn/html_cn/node/aaa.html');
  assert.equal(items[0].date, '2026-03-24');
});

test('首次运行只建基线不推送；第二次出现新链接才推送', () => {
  const first = diffNotices({
    sourceResults: [{ sourceId: 'mcm', sourceName: '数学建模', ok: true, items: parseMcmNotices(HTML, 'https://www.mcm.edu.cn/') }],
    seen: {},
    previousLatest: [],
    nowMs: Date.parse('2026-12-05T08:10:00+08:00'),
  });
  assert.equal(first.newItems.length, 0);
  assert.equal(first.latestItems.length, 2);

  const second = diffNotices({
    sourceResults: [{ sourceId: 'mcm', sourceName: '数学建模', ok: true,
      items: parseMcmNotices(HTML + '<a href="/html_cn/node/ccc.html">新通知</a> (26-12-04) &nbsp;', 'https://www.mcm.edu.cn/') }],
    seen: first.nextSeen,
    previousLatest: first.latestItems,
    nowMs: Date.parse('2026-12-05T08:10:00+08:00'),
  });
  assert.equal(second.newItems.length, 1);
  assert.equal(second.newItems[0].title, '新通知');
});

test('源失败时保留旧看板数据并记录告警', () => {
  const prev = [{ sourceId: 'mcm', sourceName: '数学建模', title: '旧通知', url: 'https://x', date: '2026-11-01' }];
  const r = diffNotices({
    sourceResults: [{ sourceId: 'mcm', sourceName: '数学建模', ok: false, error: 'timeout', items: [] }],
    seen: { 'mcm:https://x': '2026-11-02T00:00:00.000Z' },
    previousLatest: prev,
    nowMs: Date.parse('2026-12-05T08:10:00+08:00'),
  });
  assert.equal(r.latestItems.length, 1);
  assert.match(r.warnings[0], /timeout/);
});

test('通知文案包含标题与链接', () => {
  const n = buildNoticeNotification([{ sourceName: '数学建模', title: '新通知', url: 'https://x', date: '2026-12-04' }], Date.parse('2026-12-05T08:10:00+08:00'));
  assert.match(n.title, /通知/);
  assert.match(n.markdown, /https:\/\/x/);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/lib/notices-core.test.js`
Expected: FAIL

- [ ] **Step 3: 实现 `lib/notices-core.js`**

- `parseMcmNotices(html, baseUrl)`：正则匹配 `<a href="/html_cn/node/…">标题</a> (YY-MM-DD)`；解码实体、去标签、按 URL 去重；日期转 `20YY-MM-DD`
- `parseNoticesForSource(source, html)`：按 `source.id === 'mcm'` 分派；返回 `{sourceId, sourceName, ok, error, items}`
- `diffNotices({ sourceResults, seen, previousLatest, nowMs, maxLatest = 50 })`：清理 180 天旧 seen；首次运行（seen 为空）只建基线；新键 = 未见过；失败源保留 `previousLatest` 中同源条目；`latestItems` 按日期倒序截断
- `buildNoticeNotification(items, nowMs, warnings)`：标题 `📢 竞赛通知…`；markdown 列出来源/日期/链接；有 warnings 时附加 `⚠️`
- 导出上述函数

- [ ] **Step 4: 运行确认通过**

Run: `node --test tests/lib/notices-core.test.js`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add lib/notices-core.js tests/lib/notices-core.test.js
git commit -m "feat: 竞赛通知解析与去重纯函数及测试"
```

---

### Task 3: 构建脚本接入新库 + 胶水代码

**Files:**
- Modify: `scripts/build-workflows.mjs`（libFiles 增加 `deadlines-core.js`、`notices-core.js`）
- Create: `workflows/code/wf5-deadlines.js`
- Create: `workflows/code/wf6-notices.js`

- [ ] **Step 1: 修改 build-workflows.mjs**

`libFiles` 改为 `['sources-core.js', 'reminders-core.js', 'digest-core.js', 'deadlines-core.js', 'notices-core.js']`。

- [ ] **Step 2: 写 `workflows/code/wf5-deadlines.js`**

```js
const raw = ($input.first().json.stdout || '').replace(/\uFEFF/g, '');
let data;
try {
  data = JSON.parse(raw);
} catch (e) {
  throw new Error('读取截止数据失败：' + e.message);
}
const file = data.deadlines || {};
const deadlines = Array.isArray(file.deadlines) ? file.deadlines : Array.isArray(file) ? file : [];
const state = data.state || {};
const nowMs = Date.now();
const res = computeDeadlineReminders({ deadlines, sent: state.sent || {}, nowMs });
const nextState = { version: 1, sent: res.nextSent };
return [{
  json: {
    dueCount: res.due.length,
    notification: res.notification,
    nextStateJson: JSON.stringify(nextState),
  },
}];
```

- [ ] **Step 3: 写 `workflows/code/wf6-notices.js`**

```js
const cfg = $('读取配置').first().json || {};
const sourcesFile = cfg.sources || {};
const sources = Array.isArray(sourcesFile.sources) ? sourcesFile.sources : Array.isArray(sourcesFile) ? sourcesFile : [];
const state = cfg.state || {};
const previousLatest = (cfg.latest && Array.isArray(cfg.latest.items)) ? cfg.latest.items : [];
const inputs = $input.all();
const results = sources.map((s, i) => {
  if (!s || s.enabled === false) return null;
  let item = inputs[i] || {};
  if (item.pairedItem && typeof item.pairedItem.index === 'number') {
    const p = inputs[item.pairedItem.index];
    if (p) item = p;
  }
  const j = item.json || {};
  if (j.error) {
    return { sourceId: s.id, sourceName: s.name || s.id, ok: false, error: String(j.error.message || j.error), items: [] };
  }
  const html = typeof j.data === 'string' ? j.data : typeof j.body === 'string' ? j.body : '';
  return parseNoticesForSource(s, html);
}).filter(Boolean);

const nowMs = Date.now();
const diff = diffNotices({ sourceResults: results, seen: state.seen || {}, previousLatest, nowMs });
const nextState = { version: 1, seen: diff.nextSeen };
const latestDoc = { version: 1, updatedAt: new Date(nowMs).toISOString(), items: diff.latestItems };
const notification = diff.newItems.length ? buildNoticeNotification(diff.newItems, nowMs, diff.warnings) : null;
return [{
  json: {
    newCount: diff.newItems.length,
    notification,
    warnings: diff.warnings,
    nextStateJson: JSON.stringify(nextState),
    latestJson: JSON.stringify(latestDoc),
  },
}];
```

- [ ] **Step 4: 构建现有流程确认未破坏**

Run: `cd C:/Users/Mikasa/n8n && node scripts/build-workflows.mjs d46Ib3HrJNCUANFe`（WF3 ID 以实际为准）
Expected: 输出 built 行，现有 `.final.json` 重新生成

- [ ] **Step 5: 提交**

```bash
git add scripts/build-workflows.mjs workflows/code/wf5-deadlines.js workflows/code/wf6-notices.js workflows/*.final.json
git commit -m "feat: 接入学业截止与竞赛通知逻辑库"
```

---

### Task 4: WF5 工作流定义

**Files:**
- Create: `workflows/src/wf5-deadlines.json`

节点（名称/类型/关键参数）：
1. `每天0805` scheduleTrigger v1.4 — cron `5 8 * * *`，`misfirePolicy: "coalesce"`
2. `手动执行` manualTrigger
3. `读取数据` executeCommand — `printf '{"deadlines":'; cat /data/deadlines.json 2>/dev/null || printf 'null'; printf ',"state":'; cat /data/state-deadlines.json 2>/dev/null || printf 'null'; printf '}'`
4. `计算截止提醒` code v2 — `jsCode: "__CODE:WF5_DEADLINES__"`，mode `runOnceForAllItems`
5. `有到期截止` if v2.2 — `{{ $json.dueCount > 0 }}` 布尔真
6. `发送通知` executeWorkflow v1.4 — `workflowId: {__rl:true, mode:"id", value:"__WF3_ID__"}`；输入映射 title/markdown/shortText/channels（同 WF2）
7. `生成截止状态` convertToFile v1.1 — toText，sourceProperty `nextStateJson`
8. `写入截止状态` readWriteFile v1.1 — write，fileName `/data/state-deadlines.json`

连接：同 WF2（读取→计算；计算→[IF, 生成状态]；IF true→发送；生成状态→写入）。

- [ ] **Step 1: 创建 JSON（参照 `workflows/src/wf2-reminders.json` 的结构与节点 id 命名 `a5000000-…`）**
- [ ] **Step 2: 构建** `node scripts/build-workflows.mjs <WF3_ID>`
- [ ] **Step 3: 校验 JSON** `node -e "JSON.parse(require('fs').readFileSync('workflows/wf5-deadlines.final.json','utf8')); console.log('json ok')"`
- [ ] **Step 4: 提交** `git add workflows/src/wf5-deadlines.json workflows/wf5-deadlines.final.json && git commit -m "feat: WF5 学业截止提醒工作流"`

---

### Task 5: WF6 工作流定义

**Files:**
- Create: `workflows/src/wf6-notices.json`

节点：
1. `每天0810` scheduleTrigger v1.4 — cron `10 8 * * *`，coalesce
2. `手动执行` manualTrigger
3. `读取配置` executeCommand — 输出 `{"sources":<sources.json>,"state":<state-notices.json|null>,"latest":<notices-latest.json|null>}`
4. `拆分源` splitOut v1.1 — `fieldToSplitOut: "sources.sources"`, `options.include: "allOtherFields"`
5. `抓取页面` httpRequest v4.5 — `url: "={{ $json.url }}"`，`options: { timeout: 20000 }`，`retryOnFail: true, maxTries: 2, waitBetweenTries: 3000`，`onError: "continueRegularOutput"`
6. `解析并汇总` code v2 — `jsCode: "__CODE:WF6_NOTICES__"`，`runOnceForAllItems`，`notes: "Why Code: 按源解析 HTML 并跨运行去重，无原生节点可组合"`
7. `有新通知` if v2.2 — `{{ $json.newCount > 0 }}`
8. `发送通知` executeWorkflow v1.4 → WF3（同 WF2 映射）
9. `生成通知状态` convertToFile v1.1 — toText，sourceProperty `nextStateJson`
10. `写入通知状态` readWriteFile v1.1 — `/data/state-notices.json`
11. `生成看板数据` convertToFile v1.1 — toText，sourceProperty `latestJson`
12. `写入看板数据` readWriteFile v1.1 — `/data/notices-latest.json`

连接：读取→拆分→抓取→解析并汇总→[IF, 生成通知状态, 生成看板数据]；IF true→发送通知；生成状态→写状态；生成看板→写看板。

- [ ] **Step 1: 创建 JSON（节点 id `a6000000-…`）**
- [ ] **Step 2: 构建 + JSON 校验**
- [ ] **Step 3: 提交** `git add workflows/src/wf6-notices.json workflows/wf6-notices.final.json && git commit -m "feat: WF6 竞赛通知监控工作流"`

---

### Task 6: 数据文件

**Files:**
- Create: `data/deadlines.json` — `{"version":1,"deadlines":[]}`
- Create: `data/sources.json` — 数学建模通知与公告：
  `https://www.mcm.edu.cn/html_cn/block/20ead73cbcf5a1c24b91947f98d7aac2.html`

- [ ] **Step 1: 写文件**
- [ ] **Step 2: 提交** `git add data/deadlines.json data/sources.json && git commit -m "chore: 学业截止与通知源配置"`

---

### Task 7: 看板页面

**Files:**
- Create: `scripts/view-common.mjs` — `esc`, `inline`, `shell(title, inner)`（复刻 briefing-view 的 CSS）
- Create: `scripts/deadlines-view.mjs`
- Create: `scripts/notices-view.mjs`

- [ ] **Step 1: view-common.mjs**（导出 `esc`、`inline`、`shell`）
- [ ] **Step 2: deadlines-view.mjs**
  - 输出路径 `process.argv[2]`
  - 读取 `new URL('../data/deadlines.json', import.meta.url)`
  - `createRequire` 引入 `../lib/deadlines-core.js` 的 `computeDaysLeft`
  - 排序：临近优先；卡片含分类标签、标题、截止时间（星期）、剩余天数、备注/链接；配色 ≤1 红 / ≤3 橙 / ≤7 黄 / 其余灰 / 过期置灰
  - 空态：「暂无截止事项，编辑 data/deadlines.json 添加」
- [ ] **Step 3: notices-view.mjs**
  - 读取 `new URL('../data/notices-latest.json', import.meta.url)`
  - 列表：来源、标题（链接）、日期；倒序；空态提示
- [ ] **Step 4: 手动生成验证**

Run:
```bash
node scripts/deadlines-view.mjs "$TEMP/deadlines-test.html"
node scripts/notices-view.mjs "$TEMP/notices-test.html"
```
Expected: 两个文件生成，中文正常

- [ ] **Step 5: 提交** `git add scripts/view-common.mjs scripts/deadlines-view.mjs scripts/notices-view.mjs && git commit -m "feat: 学业日程与通知看板页面"`

---

### Task 8: 通知桥路由与 Toast 按钮

**Files:**
- Modify: `scripts/toast-server.ps1`

- [ ] **Step 1: 抽 `Render-View` 函数**（node 调用 → 临时文件 → UTF-8 读取 → fallback HTML）
- [ ] **Step 2: 路由**：`GET /briefing`、`GET /deadlines`、`GET /notices` 分别调用三个 view 脚本
- [ ] **Step 3: Toast 按钮映射**
  - 标题含 `简报` → `/briefing`，按钮「查看完整简报」
  - 标题含 `学业` 或 `截止` → `/deadlines`，按钮「查看学业日程」
  - 标题含 `通知` → `/notices`，按钮「查看通知」
- [ ] **Step 4: 语法检查 + 重启 + 验证**

Run:
```powershell
[System.Management.Automation.PSParser]::Tokenize((Get-Content -Raw 'C:\Users\Mikasa\n8n\scripts\toast-server.ps1'), [ref]$errs)
```
Expected: 无错误；重启 VBS 后 `curl 127.0.0.1:8787/health` 返回 ok，`/deadlines`、`/notices` 返回 200。

- [ ] **Step 5: 提交** `git add scripts/toast-server.ps1 && git commit -m "feat: 通知桥新增学业/通知看板与按钮"`

---

### Task 9: 部署到 n8n 并发布

- [ ] **Step 1: 构建** `node scripts/build-workflows.mjs <WF3_ID>`（WF3 id：`QeeY02mcJNJiANpx`）
- [ ] **Step 2: 复制到 data/** `cp workflows/wf5-deadlines.final.json workflows/wf6-notices.final.json data/`
- [ ] **Step 3: 导入并激活**
```bash
docker exec n8n n8n import:workflow --input=/data/wf5-deadlines.final.json --activeState=fromJson
docker exec n8n n8n import:workflow --input=/data/wf6-notices.final.json --activeState=fromJson
```
- [ ] **Step 4: 查 ID 并发布**
```bash
docker exec n8n n8n list:workflow
docker exec n8n n8n publish:workflow --id=<WF5_ID>
docker exec n8n n8n publish:workflow --id=<WF6_ID>
```
- [ ] **Step 5: 验证**：DB `workflow_entity.active=1`、`scheduled_job` 出现 `5 8 * * *` / `10 8 * * *`
- [ ] **Step 6: 提交**：`git add data/*.final.json && git commit -m "chore: 部署 WF5/WF6"`（或按 .gitignore 规则处理）

---

### Task 10: 端到端验证

- [ ] **Step 1: WF5 测试**：临时在 `data/deadlines.json` 加一条 3 天后到期的测试项 → 用短周期 cron（临时发布 `*/2 * * * *`）或手动 UI 执行 → 收到微信/桌面通知，`state-deadlines.json` 写入 `id@3d`
- [ ] **Step 2: WF6 测试**：首次执行建基线（不推送），检查 `notices-latest.json` 有 mcm 通知；手动插入一条假 seen 缺失 → 再执行应推送
- [ ] **Step 3: 页面验证**：`/deadlines`、`/notices` 打开正常；Toast 按钮跳转正确
- [ ] **Step 4: 恢复正式 cron 与测试数据**，提交记录

---

### Task 11: 文档

- [ ] **Step 1: 更新 README**（工作流表、数据文件、看板地址、运维命令）
- [ ] **Step 2: 提交** `git add README.md && git commit -m "docs: 学业截止与竞赛通知使用说明"`

---

## 自检

- Spec 覆盖：WF5（Task 1/4）、WF6（Task 2/5）、数据文件（Task 6）、看板（Task 7）、通知桥（Task 8）、部署（Task 9）、测试（Task 1/2/10）、文档（Task 11）。
- 类型一致：`computeDeadlineReminders` / `diffNotices` / `buildNoticeNotification` 命名在 lib、glue、测试中一致。
- 无占位符：逻辑与参数均已给出；工作流 JSON 按 WF2/WF3 现有模式实现。
