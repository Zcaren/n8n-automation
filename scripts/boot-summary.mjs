// 开机摘要：登录后读取 deadlines.json，向桌面通知桥发送一条「即将到期」提醒。
// 不依赖 n8n/Docker，只依赖本地通知桥（127.0.0.1:8787）。
// 2026-12-07 增加云端早报兜底：开机时若已过 08:07、云端 schedule 今天没有成功发送，
// 且今天还没有补发过早报，则调用 scripts/cloud-push.mjs 本地补发到微信；每成功补发一次会写
// data/state-cloud-fallback.json，避免同一天多次登录重复发送。
import { readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { computeDaysLeft } = require('../lib/deadlines-core.js');

const NOTIFY_URL = 'http://127.0.0.1:8787/notify';
const MAX_ITEMS = 5;
const CLOUD_RUNS_URL =
  'https://api.github.com/repos/Zcaren/n8n-automation/actions/runs?event=schedule&per_page=20';
const CLOUD_PUSH_SCRIPT = fileURLToPath(new URL('./cloud-push.mjs', import.meta.url));
const FALLBACK_STATE = fileURLToPath(new URL('../data/state-cloud-fallback.json', import.meta.url));
const DRY = process.env.BOOT_DRY_RUN === '1';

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

function localDateKey(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 今天是否已经由开机兜底成功补发过（避免同一天多次登录重复发）。
function fallbackSentToday(nowMs) {
  try {
    const doc = JSON.parse(readFileSync(FALLBACK_STATE, 'utf8'));
    return doc && doc.date === localDateKey(nowMs);
  } catch {
    return false;
  }
}

// 今天是否已有成功的云端定时运行；若云端任务正在跑也视为「会发」，避免重复补发。
async function cloudScheduleSentToday(nowMs) {
  const utcDay = new Date(nowMs).toISOString().slice(0, 10);
  let lastErr = '';
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(CLOUD_RUNS_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'n8n-boot-fallback' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
      const todays = runs.filter(
        (r) =>
          r &&
          r.name === 'deadline-push' &&
          typeof r.created_at === 'string' &&
          r.created_at.slice(0, 10) === utcDay,
      );
      if (todays.some((r) => r.status === 'completed' && r.conclusion === 'success')) return true;
      if (todays.some((r) => r.status !== 'completed')) {
        log('早报兜底：云端任务正在运行，跳过');
        return true;
      }
      return false;
    } catch (err) {
      lastErr = err && err.message ? err.message : String(err);
      await sleep(2000);
    }
  }
  log('云端状态检查失败（按未发送处理）：' + lastErr);
  return false;
}

function runCloudPush(token) {
  if (DRY) {
    log('DRY-RUN 早报兜底：将调用 cloud-push.mjs');
    return Promise.resolve({ ok: true, dry: true });
  }
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLOUD_PUSH_SCRIPT], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, PUSHPLUS_TOKEN: token },
      windowsHide: true,
    });
    let out = '';
    let errText = '';
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    }, 120000);
    child.stdout.on('data', (d) => (out += d.toString()));
    child.stderr.on('data', (d) => (errText += d.toString()));
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, err: String(e) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, out, err: errText });
    });
  });
}

async function maybeMorningFallback(nowMs) {
  const d = new Date(nowMs);
  if (d.getHours() * 60 + d.getMinutes() < 8 * 60 + 7) return;
  if (fallbackSentToday(nowMs)) {
    log('早报兜底：今天已经补发过早报，跳过');
    return;
  }
  if (await cloudScheduleSentToday(nowMs)) {
    log('早报兜底：云端今天已发送（或正在运行），跳过');
    return;
  }
  const token = readEnv().PUSHPLUS_TOKEN || '';
  if (!token) {
    log('早报兜底：缺少 PUSHPLUS_TOKEN，无法补发');
    return;
  }
  log('早报兜底：云端未发送，开始本地补发');
  const ret = await runCloudPush(token);
  if (ret.ok) {
    if (!DRY) {
      try {
        writeFileSync(
          FALLBACK_STATE,
          JSON.stringify({ date: localDateKey(nowMs), at: new Date().toISOString() }, null, 2) + '\n',
          'utf8',
        );
      } catch {
        /* 标记写入失败不影响发送 */
      }
    }
    log('早报兜底：本地补发成功');
  } else {
    log('早报兜底：本地补发失败：' + String(ret.err || ret.out || 'exit ' + ret.code).trim());
  }
}

async function sendBootToast(items) {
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

  if (DRY) {
    log('DRY-RUN 开机提醒：' + title);
    return;
  }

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
  } else {
    try {
      await sendBootToast(items);
    } catch (err) {
      log('开机提醒失败：' + (err && err.message ? err.message : err));
    }
  }

  try {
    await maybeMorningFallback(Date.now());
  } catch (err) {
    log('早报兜底失败：' + (err && err.message ? err.message : err));
  }
}

main().catch((err) => {
  log('开机提醒失败：' + (err && err.message ? err.message : err));
  process.exit(1);
});
