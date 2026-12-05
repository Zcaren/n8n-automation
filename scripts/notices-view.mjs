// 生成「竞赛通知」看板 HTML（供通知桥 /notices 使用）
// 用法: node notices-view.mjs <输出html路径>
import { readFileSync, writeFileSync } from 'node:fs';
import { shell, esc } from './view-common.mjs';

const outPath = process.argv[2];
if (!outPath) {
  console.error('用法: node notices-view.mjs <输出html路径>');
  process.exit(1);
}

let items = [];
let updatedAt = '';
try {
  const doc = JSON.parse(readFileSync(new URL('../data/notices-latest.json', import.meta.url), 'utf8'));
  items = Array.isArray(doc.items) ? doc.items : [];
  updatedAt = doc.updatedAt || '';
} catch {
  items = [];
}

items = items.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

function fmtUpdated(iso) {
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
  } catch {
    return iso;
  }
}

const rows = items
  .map((it) => {
    const title = it.url
      ? `<a href="${esc(it.url)}" target="_blank" rel="noreferrer">${esc(it.title)}</a>`
      : esc(it.title);
    const meta = [it.sourceName || it.sourceId || '', it.date || ''].filter(Boolean).join('｜');
    return `<div class="notice">${title}<div class="meta">${esc(meta)}</div></div>`;
  })
  .join('\n');

const inner = items.length
  ? `<h1>📢 竞赛通知</h1><p class="sub">最近 ${items.length} 条${
      updatedAt ? ' · 更新于 ' + esc(fmtUpdated(updatedAt)) : ''
    }</p>\n${rows}`
  : `<h1>📢 竞赛通知</h1><p class="sub">暂无数据</p>
<div class="empty">WF6 首次执行后会建立通知基线<br>之后的新通知会出现在这里</div>`;

writeFileSync(outPath, shell('竞赛通知', inner), 'utf8');
