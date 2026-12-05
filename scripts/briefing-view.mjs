// 生成最新一期 WF1 求职简报的 HTML 页面（供桌面通知「查看完整简报」按钮打开）
// 用法: node briefing-view.mjs <输出html路径>
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';

const DB_PATH = 'C:/Users/Mikasa/n8n/n8n_data/database.sqlite';
const WF1_ID = 'd46Ib3HrJNCUANFe';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inline(s) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function mdToHtml(md) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let inList = false;
  const closeList = () => {
    if (inList) { out.push('</ul>'); inList = false; }
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { closeList(); continue; }
    if (line.startsWith('## ')) {
      closeList();
      out.push(`<h2>${inline(line.slice(3))}</h2>`);
    } else if (line.startsWith('# ')) {
      closeList();
      out.push(`<h1>${inline(line.slice(2))}</h1>`);
    } else if (line.startsWith('- ')) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inline(line.slice(2))}</li>`);
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  return out.join('\n');
}

function shell(inner) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>求职简报</title>
<style>
  :root { color-scheme: light dark; }
  body { margin:0; background:#f5f3ef; color:#1f2328;
         font-family:-apple-system,"Segoe UI","Microsoft YaHei","PingFang SC",sans-serif; }
  main { max-width:780px; margin:32px auto; padding:0 20px 48px; }
  .card { background:#fff; border-radius:14px; box-shadow:0 2px 14px rgba(0,0,0,.07);
          padding:28px 32px; }
  h1 { font-size:26px; margin:0 0 6px; }
  h2 { font-size:18px; margin:26px 0 10px; padding-left:10px; border-left:4px solid #1677ff; }
  p { line-height:1.75; margin:8px 0; font-size:15px; }
  ul { margin:8px 0 8px 1.2em; padding:0; }
  li { line-height:1.75; margin:4px 0; font-size:15px; }
  strong { color:#0f172a; }
  .meta { color:#8a8f98; font-size:12px; margin-top:24px; }
  .err { color:#c62828; }
  @media (prefers-color-scheme: dark) {
    body { background:#141519; color:#e6e6e6; }
    .card { background:#1d1f24; box-shadow:none; }
    h2 { border-color:#4f8cff; }
    strong { color:#fff; }
    .meta { color:#888; }
  }
</style>
</head>
<body>
<main>
  <div class="card">
${inner}
  </div>
</main>
</body>
</html>`;
}

let title = '求职简报';
let markdown = '';
let execId = '';
let startedAt = '';
let error = '';

try {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const row = db.prepare(
    "SELECT e.id AS id, e.startedAt AS startedAt, ed.data AS data " +
    "FROM execution_entity e JOIN execution_data ed ON ed.executionId = e.id " +
    "WHERE e.workflowId = ? AND e.status = 'success' ORDER BY e.id DESC LIMIT 1"
  ).get(WF1_ID);
  db.close();
  if (!row) throw new Error('还没有成功的简报执行记录');

  execId = String(row.id);
  startedAt = String(row.startedAt || '');
  const d = JSON.parse(row.data);
  const resolve = (v) => {
    let n = 0;
    while (typeof v === 'string' && /^\d+$/.test(v) && Number(v) < d.length && n++ < 60) {
      v = d[Number(v)];
    }
    return v;
  };

  const meta = d[0];
  const result = resolve(meta.resultData);
  const run = resolve(result && result.runData);
  const nodeExec = run && resolve(run['组装简报']);
  if (!nodeExec) throw new Error('执行数据中找不到「组装简报」节点');
  const exec0 = resolve(Array.isArray(nodeExec) ? nodeExec[0] : nodeExec);
  const dataObj = resolve(exec0.data);
  const mainArr = resolve(dataObj.main);
  const firstOut = resolve(mainArr[0]);
  const item = resolve(firstOut[0]);
  const jsonObj = resolve(item.json);
  const notif = resolve(jsonObj.notification);
  title = resolve(notif.title) || title;
  markdown = resolve(notif.markdown) || '';
  if (!markdown) throw new Error('简报内容为空');
} catch (e) {
  error = e && e.message ? e.message : String(e);
}

let localTime = startedAt;
try {
  if (startedAt) {
    const dt = new Date(startedAt.replace(' ', 'T') + 'Z');
    if (!Number.isNaN(dt.getTime())) {
      localTime = dt.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
    }
  }
} catch { /* keep raw */ }

const inner = error
  ? `<h1>📋 求职简报</h1>\n<p class="err">加载失败：${esc(error)}</p>\n<p>请确认 n8n 已执行过 WF1 简报，或稍后重试。</p>`
  : `${mdToHtml(markdown)}\n<p class="meta">来自 n8n WF1 · 执行 #${esc(execId)} · ${esc(localTime)}</p>`;

const outPath = process.argv[2];
try {
  writeFileSync(outPath, shell(inner), 'utf8');
} catch (e) {
  process.stderr.write(String(e && e.message ? e.message : e) + '\n');
  process.exit(1);
}
