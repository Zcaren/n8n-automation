// 生成「学业日程」看板 HTML（供通知桥 /deadlines 使用）
// 用法: node deadlines-view.mjs <输出html路径>
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { shell, esc } from './view-common.mjs';

const require = createRequire(import.meta.url);
const { computeDaysLeft } = require('../lib/deadlines-core.js');

const outPath = process.argv[2];
if (!outPath) {
  console.error('用法: node deadlines-view.mjs <输出html路径>');
  process.exit(1);
}

let deadlines = [];
try {
  const doc = JSON.parse(readFileSync(new URL('../data/deadlines.json', import.meta.url), 'utf8'));
  deadlines = Array.isArray(doc.deadlines) ? doc.deadlines : [];
} catch {
  deadlines = [];
}

const nowMs = Date.now();
const OFFSET = 8 * 3600 * 1000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmt(ms) {
  const d = new Date(ms + OFFSET);
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getUTCDay()];
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(
    d.getUTCHours(),
  )}:${pad2(d.getUTCMinutes())} ${wd}`;
}

const items = deadlines
  .filter((d) => d && d.enabled !== false && d.title && d.due)
  .map((d) => {
    const dueMs = Date.parse(d.due);
    if (!Number.isFinite(dueMs)) return null;
    return { ...d, dueMs, daysLeft: computeDaysLeft(dueMs, nowMs) };
  })
  .filter(Boolean)
  .sort((a, b) => a.dueMs - b.dueMs);

function urgencyClass(daysLeft) {
  if (daysLeft < 0) return 'over';
  if (daysLeft <= 1) return 'u1';
  if (daysLeft <= 3) return 'u3';
  if (daysLeft <= 7) return 'u7';
  return '';
}

function daysLabel(daysLeft) {
  if (daysLeft < 0) return `已过期 ${-daysLeft} 天`;
  if (daysLeft === 0) return '今天截止';
  return `还剩 ${daysLeft} 天`;
}

const cards = items
  .map((it) => {
    const cls = urgencyClass(it.daysLeft);
    const chip = `<span class="chip">${esc(it.category || '其他')}</span>`;
    const detail = it.detail ? `<div class="dl-meta">备注：${esc(it.detail)}</div>` : '';
    const link = it.link
      ? `<div class="dl-meta">链接：<a href="${esc(it.link)}" target="_blank" rel="noreferrer">${esc(
          it.link,
        )}</a></div>`
      : '';
    return `<div class="deadline ${cls}">
  <span class="days">${esc(daysLabel(it.daysLeft))}</span>
  ${chip}<span class="dl-title">${esc(it.title)}</span>
  <div class="dl-meta">截止：${esc(fmt(it.dueMs))}</div>
  ${detail}${link}
</div>`;
  })
  .join('\n');

const inner = items.length
  ? `<h1>⏳ 学业日程</h1><p class="sub">按截止时间排序 · 共 ${items.length} 项</p>\n${cards}`
  : `<h1>⏳ 学业日程</h1><p class="sub">暂无截止事项</p>
<div class="empty">编辑 <code>data/deadlines.json</code> 添加作业、考试、竞赛报名或保研节点<br>也可以直接让 Claude 帮你录入</div>`;

writeFileSync(outPath, shell('学业日程', inner), 'utf8');
