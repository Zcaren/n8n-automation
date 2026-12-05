// 开机摘要：登录后读取 deadlines.json，向桌面通知桥发送一条「即将到期」提醒。
// 不依赖 n8n/Docker，只依赖本地通知桥（127.0.0.1:8787）。
import { readFileSync, appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { computeDaysLeft } = require('../lib/deadlines-core.js');

const NOTIFY_URL = 'http://127.0.0.1:8787/notify';
const MAX_ITEMS = 5;

function log(line) {
  const text = `[${new Date().toISOString()}] ${line}\n`;
  try {
    appendFileSync(new URL('../data/boot-summary.log', import.meta.url), text);
  } catch {
    /* 日志失败不影响提醒 */
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readEnv() {
  const env = {};
  const text = readFileSync(new URL('../.env', import.meta.url), 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].trim().replace(/^"|"$/g, '').replace(/^'|'$/g, '');
  }
  return env;
}

async function main() {
  const doc = JSON.parse(readFileSync(new URL('../data/deadlines.json', import.meta.url), 'utf8'));
  const deadlines = Array.isArray(doc.deadlines) ? doc.deadlines : [];
  const nowMs = Date.now();

  const items = deadlines
    .filter((d) => d && d.enabled !== false && d.title && d.due)
    .map((d) => {
      const dueMs = Date.parse(d.due);
      if (!Number.isFinite(dueMs)) return null;
      return { title: d.title, daysLeft: computeDaysLeft(dueMs, nowMs) };
    })
    .filter(Boolean)
    .filter((it) => it.daysLeft >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  if (!items.length) {
    log('开机提醒：暂无未到期事项');
    return;
  }

  const shown = items.slice(0, MAX_ITEMS);
  const more = items.length > MAX_ITEMS ? `；等 ${items.length} 项` : '';
  const title =
    items.length === 1
      ? `⏳ 学业日程：${items[0].title}`
      : `⏳ 学业日程：${items[0].title} 等 ${items.length} 项`;
  const message =
    shown
      .map((it) => `${it.title}（${it.daysLeft === 0 ? '今天截止' : '还剩 ' + it.daysLeft + ' 天'}）`)
      .join('；') + more;

  const secret = readEnv().TOAST_BRIDGE_SECRET || '';

  // 通知桥随登录启动，可能还没就绪：最多重试约 20 秒
  let lastErr = '';
  for (let i = 0; i < 20; i++) {
    try {
      const res = await fetch(NOTIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Auth': secret },
        body: JSON.stringify({ title, message }),
      });
      if (res.ok) {
        log(`开机提醒已发送：${title}`);
        return;
      }
      lastErr = `HTTP ${res.status}`;
    } catch (err) {
      lastErr = err && err.message ? err.message : String(err);
    }
    await sleep(1000);
  }
  throw new Error('通知桥不可用：' + lastErr);
}

main().catch((err) => {
  log('开机提醒失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});
